import { NextResponse } from "next/server";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { readOrgKv, writeOrgKv } from "@/lib/org-kv-store";
import { validateCsrf } from "@/lib/csrf";
import { sanitizeApiError } from "@/lib/rent-roll/sanitize-error";

export async function GET(req: Request) {
  if (!isAuthenticated(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const auth = getAuthContext(req);
  if (!auth.isSuperAdmin && ["occupant", "tenant", "facility_manager", "leasing_manager"].includes(auth.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    const rzp = await readOrgKv<Record<string, any> | null>("payment_gateway_config", auth.orgId, null);
    const cms = await readOrgKv<Record<string, any> | null>("bank_cms_config", auth.orgId, null);
    return NextResponse.json({
      success: true,
      razorpay: {
        configured: Boolean(rzp?.key_id),
        key_id: rzp?.key_id || "",
        linked_account_id: rzp?.linked_account_id || "",
        fee_mode: rzp?.fee_mode || "owner_absorbs",
        has_secret: Boolean(rzp?.key_secret),
        has_webhook_secret: Boolean(rzp?.webhook_secret),
      },
      bank_cms: {
        configured: Boolean(cms?.provider),
        provider: cms?.provider || "",
        vans: cms?.vans || {},
        has_webhook_secret: Boolean(cms?.webhook_secret),
      },
    });
  } catch (err) {
    return NextResponse.json({ error: sanitizeApiError(err, "Failed to load payment gateway config") }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const csrf = validateCsrf(req);
  if (!csrf.valid) return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
  if (!isAuthenticated(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const auth = getAuthContext(req);
  if (!auth.isSuperAdmin && !["owner", "owner_principal", "org_admin", "finance_manager", "finance_controller"].includes(auth.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    const body = await req.json().catch(() => ({}));
    if (body.razorpay) {
      const existing = (await readOrgKv<Record<string, any> | null>("payment_gateway_config", auth.orgId, null)) || {};
      await writeOrgKv("payment_gateway_config", auth.orgId, {
        key_id: String(body.razorpay.key_id ?? existing.key_id ?? "").trim(),
        key_secret: body.razorpay.key_secret ? String(body.razorpay.key_secret).trim() : existing.key_secret || "",
        webhook_secret: body.razorpay.webhook_secret ? String(body.razorpay.webhook_secret).trim() : existing.webhook_secret || "",
        linked_account_id: String(body.razorpay.linked_account_id ?? existing.linked_account_id ?? "").trim(),
        fee_mode: body.razorpay.fee_mode === "pass_to_tenant" ? "pass_to_tenant" : "owner_absorbs",
        updated_at: new Date().toISOString(),
        updated_by: auth.userId,
      });
    }
    if (body.bank_cms) {
      const existingCms = (await readOrgKv<Record<string, any> | null>("bank_cms_config", auth.orgId, null)) || {};
      await writeOrgKv("bank_cms_config", auth.orgId, {
        provider: String(body.bank_cms.provider ?? existingCms.provider ?? "").trim(),
        webhook_secret: body.bank_cms.webhook_secret ? String(body.bank_cms.webhook_secret).trim() : existingCms.webhook_secret || "",
        vans: body.bank_cms.vans && typeof body.bank_cms.vans === "object" ? body.bank_cms.vans : existingCms.vans || {},
        updated_at: new Date().toISOString(),
        updated_by: auth.userId,
      });
    }
    return NextResponse.json({ success: true, message: "Payment gateway settings saved for organization." });
  } catch (err) {
    return NextResponse.json({ error: sanitizeApiError(err, "Failed to save payment gateway config") }, { status: 500 });
  }
}
