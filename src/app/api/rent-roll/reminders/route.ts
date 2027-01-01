import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { sql } from "drizzle-orm";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_READ_ROLES } from "@/lib/rent-roll/permissions";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { getTodayYmdIst } from "@/lib/rent-roll/billing/lease-financial-engine";

export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!hasAllowedRole(auth, RR_FINANCIAL_READ_ROLES)) {
      return NextResponse.json({ error: "Forbidden: Role cannot access rent reminders" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);

    const orgList = auth.isSuperAdmin
      ? null
      : scope.authorizedOrgIds.length > 0
        ? scope.authorizedOrgIds
        : [auth.orgId];

    const reminders = orgList
      ? await db.execute(sql`
          SELECT id, org_id, occupant_id, target_name, property_name, invoice_number, 
                 amount_inr, sender_name, sender_role, title, message, status, is_read, created_at
          FROM tenant_reminders
          WHERE org_id IN (${sql.join(orgList.map((id) => sql`${id}`), sql`, `)})
          ORDER BY created_at DESC
          LIMIT 50
        `)
      : await db.execute(sql`
          SELECT id, org_id, occupant_id, target_name, property_name, invoice_number, 
                 amount_inr, sender_name, sender_role, title, message, status, is_read, created_at
          FROM tenant_reminders
          ORDER BY created_at DESC
          LIMIT 50
        `);

    const filteredRows = auth.isSuperAdmin || !scope.hasDelegatedAccess
      ? reminders.rows
      : reminders.rows.filter((r: any) => {
          if (scope.ownOrgId && r.org_id === scope.ownOrgId) return true;
          const pName = String(r.property_name || "").trim().toLowerCase();
          return scope.delegatedProperties.some((dp) => dp.propertyName.trim().toLowerCase() === pName);
        });

    return NextResponse.json({
      success: true,
      reminders: filteredRows,
    });
  } catch (err: any) {
    console.error("GET /api/rent-roll/reminders error:", err);
    return NextResponse.json({ error: err.message || "Failed to fetch reminders" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_REMINDER_POST = new Set([
      "owner", "org_admin", "owner_principal", "property_manager", "finance_manager", "finance", "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_REMINDER_POST.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json();

    const targetName = body.target_name || body.occupant_space || "Occupant";
    const propName = body.property_name || scope.delegatedProperties[0]?.propertyName || "Commercial Centre";
    const matchedDelegated = scope.delegatedProperties.find(
      (dp) => dp.propertyName.trim().toLowerCase() === String(propName).trim().toLowerCase()
    );
    const targetOrgId = matchedDelegated?.ownerOrgId || auth.orgId;
    if (!targetOrgId || (!auth.isSuperAdmin && !scope.authorizedOrgIds.includes(targetOrgId))) {
      return NextResponse.json({ error: "Forbidden: Property outside authorized scope" }, { status: 403 });
    }

    const invNumber = body.invoice_number || "INV";
    const amountVal = Number(body.amount_inr || 0);
    const senderName = body.sender_name || "Property Management";
    const senderRole = body.sender_role || "Property Managing Company";
    const title = body.title || `Payment Reminder: ${invNumber}`;
    const recipientEmail = body.recipient_email || body.email || "";
    const message = body.message || `Official collection notice from ${senderName}: Invoice ${invNumber} for ${propName} is pending settlement. Please remit payment via your tenant portal.`;

    const inserted = await db.execute(sql`
      INSERT INTO tenant_reminders (
        org_id, target_name, property_name, invoice_number, amount_inr, sender_name, sender_role, title, message
      )
      VALUES (
        ${targetOrgId || null}, ${targetName}, ${propName}, ${invNumber}, ${amountVal}, ${senderName}, ${senderRole}, ${title}, ${message}
      )
      RETURNING *;
    `);

    // Dispatch real email via SMTP
    let emailStatus = null;
    try {
      const { sendPaymentReminderEmail } = await import("@/lib/email-service");
      emailStatus = await sendPaymentReminderEmail({
        to: recipientEmail,
        tenantName: targetName,
        invoiceNumber: invNumber,
        propertyName: propName,
        spaceName: body.space_name || "Commercial Demised Space",
        balanceDue: amountVal,
        dueDate: body.due_date || getTodayYmdIst(),
        senderName: senderName,
        message: message,
        portalUrl: `${process.env.NEXT_PUBLIC_APP_URL || "https://www.officex.pro"}/portal/invoices`,
      });
    } catch (e: any) {
      console.error("Failed to send reminder email:", e);
      emailStatus = { success: false, error: e.message };
    }

    return NextResponse.json({
      success: true,
      message: emailStatus?.success
        ? `Reminder successfully dispatched to Tenant Portal and emailed to ${recipientEmail}`
        : `Reminder dispatched to Tenant Portal (Email delivery: ${emailStatus?.error || "simulated"})`,
      email_dispatched: !!emailStatus?.success,
      recipient_email: recipientEmail,
      reminder: inserted.rows[0],
    });
  } catch (err: any) {
    console.error("POST /api/rent-roll/reminders error:", err);
    return NextResponse.json({ error: err.message || "Failed to dispatch reminder" }, { status: 500 });
  }
}
