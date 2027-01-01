import { NextResponse } from "next/server";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { readOrgKv, writeOrgKv } from "@/lib/org-kv-store";
import {
  CommissionTransaction,
  calculateBrokerageCommission,
  calculateMarketplaceTakeRate
} from "@/lib/commission-engine";

export async function GET(request: Request) {
  if (!isAuthenticated(request)) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const auth = getAuthContext(request);
  if (auth.role === "occupant" || auth.role === "tenant") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const type = searchParams.get("type");
  const reqOrgId = searchParams.get("org_id");
  const targetOrgId = auth.isSuperAdmin && reqOrgId ? reqOrgId : auth.orgId;

  let list = await readOrgKv<CommissionTransaction[]>("commissions", targetOrgId, []);
  if (type && type !== "all") {
    list = list.filter((t) => t.type === type);
  }

  // Sort newest first
  list.sort((a, b) => b.timestamp - a.timestamp);

  const totalGTV = list.reduce((acc, cur) => acc + cur.dealValue, 0);
  const totalOfficeXFee = list.reduce((acc, cur) => acc + cur.officeXFee, 0);
  const totalDisbursed = list.reduce((acc, cur) => acc + cur.payoutToVendorOrBroker, 0);
  const totalHoldback = list.filter((t) => t.status === "ESCROW_HOLD").reduce((acc, cur) => acc + cur.officeXFee, 0);

  return NextResponse.json({
    success: true,
    summary: {
      totalGTV,
      totalOfficeXFee,
      totalDisbursed,
      totalHoldback,
      transactionsCount: list.length
    },
    transactions: list
  });
}

export async function POST(request: Request) {
  try {
    const csrfError = validateCsrfOrResponse(request);
    if (csrfError) return csrfError;

    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    const ALLOWED_COMMISSIONS_WRITE = new Set([
      "owner",
      "org_admin",
      "owner_principal",
      "client_principal",
      "finance_manager",
      "finance_checker",
      "finance_controller",
      "finance",
      "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_COMMISSIONS_WRITE.has(auth.role)) {
      return NextResponse.json(
        { error: "Forbidden: Insufficient permissions to record commissions" },
        { status: 403 }
      );
    }

    const data = await request.json();
    const { type, clientOrEntity, property, monthlyRent, contractValue, category } = data;
    const targetOrgId = auth.isSuperAdmin && data.org_id ? String(data.org_id) : auth.orgId;
    const list = await readOrgKv<CommissionTransaction[]>("commissions", targetOrgId, []);

    if (type === "brokerage") {
      const { brokerageFee, brokerShare, officeXPlatformShare } = calculateBrokerageCommission(
        monthlyRent || "₹0"
      );
      const newTxn: CommissionTransaction = {
        id: `TXN-BRK-${Math.floor(5000 + Math.random() * 5000)}`,
        type: "brokerage",
        clientOrEntity: clientOrEntity || "Corporate Tenant",
        property: property || "Commercial Tower",
        dealValue: brokerageFee * 8,
        commissionRate: 12.5,
        officeXFee: officeXPlatformShare,
        payoutToVendorOrBroker: brokerShare,
        status: "PENDING",
        date: new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }),
        invoiceRef: `BRK-2026-${Math.floor(100 + Math.random() * 900)}`,
        timestamp: Date.now()
      };

      list.unshift(newTxn);
      await writeOrgKv("commissions", targetOrgId, list);

      return NextResponse.json(
        {
          success: true,
          transaction: newTxn,
          message: `Brokerage commission of ₹${brokerageFee.toLocaleString()} (45 days' rent) triggered on lease execution!`
        },
        { status: 201 }
      );
    } else {
      // Marketplace escrow split
      const val = typeof contractValue === "number" ? contractValue : 0;
      const { takeRatePercent, officeXFee, vendorDisbursement } = calculateMarketplaceTakeRate(
        val,
        category || "HVAC"
      );

      const newTxn: CommissionTransaction = {
        id: `TXN-ESC-${Math.floor(8800 + Math.random() * 1000)}`,
        type: "marketplace_escrow",
        clientOrEntity: clientOrEntity || "Verified Vendor",
        property: property || "Commercial Asset",
        dealValue: val,
        commissionRate: takeRatePercent,
        officeXFee,
        payoutToVendorOrBroker: vendorDisbursement,
        status: "ESCROW_HOLD",
        date: new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }),
        invoiceRef: `INV-2026-${Math.floor(100 + Math.random() * 900)}`,
        timestamp: Date.now()
      };

      list.unshift(newTxn);
      await writeOrgKv("commissions", targetOrgId, list);

      return NextResponse.json(
        {
          success: true,
          transaction: newTxn,
          message: `Escrow take-rate of ₹${officeXFee.toLocaleString()} (${takeRatePercent}%) recorded!`
        },
        { status: 201 }
      );
    }
  } catch (error) {
    console.error("Error creating commission transaction:", error);
    return NextResponse.json({ error: "Failed to record commission" }, { status: 500 });
  }
}
