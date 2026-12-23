import { NextResponse } from "next/server";
import { db } from "@/db";
import { ownerStatements, clientAccounts, expenses, invoice, occupant, organizations, contract } from "@/db/schema";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { getCurrentBillingPeriodLabelIst, getTodayYmdIst } from "@/lib/rent-roll/billing/lease-financial-engine";

function escHtml(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function resolvePeriodYm(p: string): string {
  if (/^\d{4}-\d{2}/.test(p.trim())) return p.trim().slice(0, 7);
  const mNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const tokens = p.toLowerCase().replace(/[^a-z0-9]/g, " ").trim().split(/\s+/);
  const nowYm = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 7);
  let y = nowYm.slice(0, 4);
  let m = nowYm.slice(5, 7);
  for (const t of tokens) {
    if (/^\d{4}$/.test(t)) y = t;
    const idx = mNames.indexOf(t.slice(0, 3));
    if (idx >= 0) m = String(idx + 1).padStart(2, "0");
  }
  return `${y}-${m}`;
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!isAuthenticated(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const auth = getAuthContext(req);
  const ALLOWED_STMT_ROLES = new Set([
    "owner",
    "org_admin",
    "owner_principal",
    "client_principal",
    "asset_manager",
    "property_manager",
    "finance_manager",
    "finance_checker",
    "finance_controller",
    "finance",
    "auditor",
    "super_admin",
  ]);
  if (!auth.isSuperAdmin && !ALLOWED_STMT_ROLES.has(auth.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const scope = await resolveWorkspaceDelegationScope(auth);
  const allowedOrgIds = scope.authorizedOrgIds.length ? scope.authorizedOrgIds : [auth.orgId];

  const { id } = await params;
  const { searchParams } = new URL(req.url);
  const period = searchParams.get("period") || getCurrentBillingPeriodLabelIst();
  const periodYm = resolvePeriodYm(period);
  const reqClientId = searchParams.get("client_account_id");

  // Fetch statement from DB if available, enforcing strict org isolation
  let statementRecord: any = null;
  let clientRecord: any = null;
  try {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || "");
    if (isUuid) {
      const stmts = await db.select().from(ownerStatements).where(eq(ownerStatements.id, id)).limit(1);
      if (stmts.length > 0) {
        statementRecord = stmts[0];
        if (!auth.isSuperAdmin && statementRecord.orgId && !allowedOrgIds.includes(statementRecord.orgId)) {
          return NextResponse.json({ error: "Forbidden: Cross-organization statement access denied." }, { status: 403 });
        }
      }
    } else if (id === "default" && allowedOrgIds.length > 0) {
      const stmts = await db
        .select()
        .from(ownerStatements)
        .where(
          and(
            inArray(ownerStatements.orgId, allowedOrgIds),
            or(eq(ownerStatements.periodMonth, periodYm), eq(ownerStatements.periodMonth, period))
          )
        )
        .limit(1);
      if (stmts.length > 0) statementRecord = stmts[0];
    }

    const effectiveClientId = statementRecord?.clientAccountId || reqClientId;
    if (effectiveClientId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(effectiveClientId)) {
      const cl = await db
        .select()
        .from(clientAccounts)
        .where(
          and(
            eq(clientAccounts.id, effectiveClientId),
            !auth.isSuperAdmin && allowedOrgIds.length > 0
              ? inArray(clientAccounts.orgId, allowedOrgIds)
              : sql`1=1`
          )
        )
        .limit(1);
      if (cl.length > 0) clientRecord = cl[0];
    }
  } catch (e) {}

  // Fetch real invoices strictly scoped to caller org(s) and selected period
  let realInvoices: any[] = [];
  try {
    const targetOrgIds = statementRecord?.orgId ? [statementRecord.orgId] : allowedOrgIds;
    realInvoices = await db
      .select({
        number: invoice.invoice_number,
        date: invoice.invoice_date,
        occupant: occupant.occupant_name,
        gross: invoice.gross_total,
        collected: invoice.amount_paid,
        balance: invoice.balance_due,
        status: invoice.status,
      })
      .from(invoice)
      .leftJoin(occupant, eq(invoice.occupant_id, occupant.id))
      .leftJoin(contract, eq(invoice.contract_id, contract.id))
      .where(
        and(
          sql`${invoice.status} IS NOT NULL AND ${invoice.status} NOT IN ('cancelled', 'draft')`,
          sql`(${contract.id} IS NULL OR COALESCE(${contract.direction}::text, 'receivable') != 'payable')`,
          sql`to_char(COALESCE(${invoice.period_start}, ${invoice.invoice_date}), 'YYYY-MM') = ${periodYm}`,
          targetOrgIds.length > 0 ? inArray(invoice.org_id, targetOrgIds) : sql`FALSE`,
          clientRecord?.id ? eq(invoice.client_account_id, clientRecord.id) : undefined
        )
      )
      .limit(100);
  } catch (e) {}

  let totalGross = 0;
  let totalCollected = 0;
  let totalArrears = 0;

  realInvoices.forEach((inv) => {
    totalGross += parseFloat(String(inv.gross || 0));
    totalCollected += parseFloat(String(inv.collected || 0));
    totalArrears += parseFloat(String(inv.balance || 0));
  });

  let expensesPaid = 0;
  try {
    const targetOrgIds = statementRecord?.orgId ? [statementRecord.orgId] : allowedOrgIds;
    const expRows = await db
      .select({ amount: expenses.amount, totalAmount: expenses.totalAmount, expenseDate: expenses.expenseDate })
      .from(expenses)
      .where(
        and(
          targetOrgIds.length > 0 ? inArray(expenses.orgId, targetOrgIds) : sql`FALSE`,
          sql`(${expenses.expenseDate} IS NULL OR to_char(${expenses.expenseDate}::date, 'YYYY-MM') = ${periodYm})`
        )
      );
    expensesPaid = Math.round(
      expRows.reduce((s, e) => s + (parseFloat(String(e.amount || e.totalAmount || "0")) || 0), 0) * 100
    ) / 100;
  } catch {}

  let orgName = "OFFICEX Workspace Operator";
  try {
    const orgTarget = statementRecord?.orgId || auth.orgId;
    if (orgTarget) {
      const [orgRow] = await db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, orgTarget)).limit(1);
      if (orgRow?.name) orgName = orgRow.name;
    }
  } catch {}

  const delegatedRates = scope.delegatedProperties
    .map((d) => d.feeRatePct)
    .filter((r): r is number => typeof r === "number" && Number.isFinite(r) && r >= 0);
  const feeRatePct = clientRecord?.mgmtFeePercent
    ? parseFloat(String(clientRecord.mgmtFeePercent))
    : delegatedRates.length > 0
      ? Number((delegatedRates.reduce((a, b) => a + b, 0) / delegatedRates.length).toFixed(2))
      : 4.0;

  const mgmtFee = statementRecord?.operatorManagementFee
    ? parseFloat(String(statementRecord.operatorManagementFee))
    : Math.round(totalCollected * (feeRatePct / 100));
  const gstOnFee = Math.round(mgmtFee * 0.18);
  const netRemittance = statementRecord?.netRemittanceAmount
    ? parseFloat(String(statementRecord.netRemittanceAmount))
    : Math.max(0, Math.round((totalCollected - mgmtFee - gstOnFee - expensesPaid) * 100) / 100);

  const clientName = clientRecord?.name || statementRecord?.clientName || "Managed Portfolio Account";
  const stmtNumber = statementRecord?.statementNumber || `STMT-${period}-001`;
  const stmtDate = getTodayYmdIst();

  const invoiceRowsHtml = realInvoices.length > 0
    ? realInvoices
        .map(
          (inv) => `<tr>
        <td>${escHtml(inv.number || "—")}</td>
        <td>${escHtml(inv.date || "—")}</td>
        <td>${escHtml(inv.occupant || "—")}</td>
        <td>Demised Premises</td>
        <td style="text-align: right;">₹${Number(inv.gross || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
        <td style="text-align: right; font-weight: 600;">₹${Number(inv.collected || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
        <td><span style="color: ${inv.status === "paid" ? "#047857" : "#b45309"}; font-weight: 700;">${escHtml(inv.status || "draft")}</span></td>
      </tr>`
        )
        .join("\n")
    : `<tr><td colspan="7" style="text-align: center; color: #64748b; padding: 24px;">No invoices billed in this statement period.</td></tr>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Owner Statement — ${escHtml(clientName)} — ${escHtml(period)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 40px; color: #1e293b; line-height: 1.5; font-size: 13px; }
    .header { border-bottom: 2px solid #0f172a; padding-bottom: 15px; margin-bottom: 25px; display: flex; justify-content: space-between; align-items: flex-start; }
    .title { font-size: 24px; font-weight: 800; color: #0f172a; margin: 0; }
    .subtitle { font-size: 13px; color: #64748b; margin-top: 4px; }
    .badge { display: inline-block; background: #ecfdf5; color: #047857; font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 4px; border: 1px solid #a7f3d0; }
    .section-title { font-size: 14px; font-weight: 700; color: #0f172a; text-transform: uppercase; letter-spacing: 0.5px; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; margin: 25px 0 12px 0; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
    .card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 12px 16px; }
    .table { width: 100%; border-collapse: collapse; margin-top: 10px; }
    .table th { background: #f1f5f9; text-align: left; padding: 8px 10px; font-size: 11px; text-transform: uppercase; color: #475569; border: 1px solid #cbd5e1; }
    .table td { padding: 8px 10px; border: 1px solid #e2e8f0; font-size: 12px; }
    .table tr.total-row { background: #f8fafc; font-weight: 700; border-top: 2px solid #0f172a; }
    .highlight-row { background: #f0fdf4; font-weight: 800; color: #065f46; }
    .highlight-cell { font-size: 15px; }
    .footer { margin-top: 40px; padding-top: 15px; border-top: 1px dashed #cbd5e1; display: flex; justify-content: space-between; font-size: 11px; color: #64748b; }
    .sign-box { margin-top: 40px; display: flex; justify-content: space-between; }
    .sign-line { width: 200px; border-top: 1px solid #94a3b8; text-align: center; padding-top: 6px; font-size: 11px; color: #475569; }
    @media print { body { margin: 0; } }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="title">MONTHLY OWNER STATEMENT</h1>
      <div class="subtitle">Multi-Client Property Management Account Settlement</div>
      <div style="margin-top: 8px;"><span class="badge">STATEMENT STATUS: ${statementRecord?.remittanceStatus ? "FROZEN & ISSUED" : "DRAFT"}</span></div>
    </div>
    <div style="text-align: right;">
      <div style="font-weight: 700; font-size: 15px;">${escHtml(stmtNumber)}</div>
      <div style="color: #64748b; margin-top: 3px;">Date: ${escHtml(stmtDate)}</div>
      <div style="color: #64748b;">Period: ${escHtml(period)}</div>
    </div>
  </div>

  <div class="grid">
    <div class="card">
      <div style="font-size: 11px; font-weight: 700; color: #64748b; text-transform: uppercase;">Owner Client Account</div>
      <div style="font-weight: 700; font-size: 15px; margin-top: 4px; color: #0f172a;">${escHtml(clientName)}</div>
      <div style="color: #475569; margin-top: 3px;">Entity: ${escHtml(clientRecord?.accountCode || "Primary Account")}</div>
    </div>
    <div class="card">
      <div style="font-size: 11px; font-weight: 700; color: #64748b; text-transform: uppercase;">Managing Operator</div>
      <div style="font-weight: 700; font-size: 15px; margin-top: 4px; color: #0f172a;">${escHtml(orgName)}</div>
      <div style="color: #475569; margin-top: 3px;">Fee Terms: ${feeRatePct.toFixed(1)}% of Gross Collections + 18% GST</div>
    </div>
  </div>

  <div class="section-title">1. Monthly Account Reconciliation</div>
  <table class="table">
    <thead>
      <tr>
        <th>Component</th>
        <th>Specification Reference</th>
        <th>Calculation Basis</th>
        <th style="text-align: right;">Amount (INR)</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>Gross Rent & CAM Billed</td>
        <td>Billing</td>
        <td>Total issued tax invoices in ${period}</td>
        <td style="text-align: right; font-weight: 600;">₹${totalGross.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
      </tr>
      <tr>
        <td>Total Collections Received</td>
        <td>Collections</td>
        <td>Bank cleared occupant payments in period</td>
        <td style="text-align: right; font-weight: 600;">₹${totalCollected.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
      </tr>
      <tr>
        <td>Arrears Carried Forward</td>
        <td>Receivables</td>
        <td>Uncollected billing carried forward</td>
        <td style="text-align: right; color: #dc2626;">(₹${totalArrears.toLocaleString("en-IN", { minimumFractionDigits: 2 })})</td>
      </tr>
      <tr>
        <td>Operator Management Fee</td>
        <td>Management Fee</td>
        <td>${feeRatePct.toFixed(2)}% × ₹${totalCollected.toLocaleString("en-IN")} (Collections)</td>
        <td style="text-align: right; color: #b91c1c;">(₹${mgmtFee.toLocaleString("en-IN", { minimumFractionDigits: 2 })})</td>
      </tr>
      <tr>
        <td>GST on Management Fee @ 18%</td>
        <td>GST @ 18%</td>
        <td>18.00% × ₹${mgmtFee.toLocaleString("en-IN")}</td>
        <td style="text-align: right; color: #b91c1c;">(₹${gstOnFee.toLocaleString("en-IN", { minimumFractionDigits: 2 })})</td>
      </tr>
      <tr>
        <td>Direct Expenses Paid on Owner's Behalf</td>
        <td>Operating Expenses</td>
        <td>Approved operating expenses</td>
        <td style="text-align: right; color: #b91c1c;">(₹${expensesPaid.toLocaleString("en-IN", { minimumFractionDigits: 2 })})</td>
      </tr>
      <tr class="highlight-row">
        <td class="highlight-cell" colspan="3">NET REMITTANCE PAYABLE TO OWNER</td>
        <td class="highlight-cell" style="text-align: right;">₹${netRemittance.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
      </tr>
    </tbody>
  </table>

  <div class="section-title">2. Invoices & Occupant Collections Detail</div>
  <table class="table">
    <thead>
      <tr>
        <th>Invoice #</th>
        <th>Date</th>
        <th>Occupant Entity</th>
        <th>Space Demised</th>
        <th style="text-align: right;">Gross Billed</th>
        <th style="text-align: right;">Collected</th>
        <th>Status</th>
      </tr>
    </thead>
    <tbody>
      ${invoiceRowsHtml}
    </tbody>
  </table>

  <div class="sign-box">
    <div class="sign-line">
      Prepared by: Operator Finance Maker<br>
      OFFICEX Operations
    </div>
    <div class="sign-line">
      Approved & Frozen by: Finance Checker<br>
      Date: ${stmtDate}
    </div>
    <div class="sign-line">
      Remittance Acknowledged by:<br>
      ${escHtml(clientName)} Principal
    </div>
  </div>

  <div class="footer">
    <div>OFFICEX Asset Management — Official Owner Statement</div>
    <div>Page 1 of 1 • System Generated on ${stmtDate}</div>
  </div>
</body>
</html>`;

  return new NextResponse(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Disposition": `inline; filename="Owner_Statement_${period}.html"`,
    },
  });
}
