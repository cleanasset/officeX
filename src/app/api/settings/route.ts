import { NextResponse } from "next/server";
import { db } from "@/db";
import { organizations } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { readOrgKv, writeOrgKv } from "@/lib/org-kv-store";
import { eq } from "drizzle-orm";

export const revalidate = 0;

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_SETTINGS_READ_ROLES = new Set([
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
    if (!auth.isSuperAdmin && !ALLOWED_SETTINGS_READ_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Fetch org details and persisted org settings KV
    let orgData: any = null;
    try {
      const [res] = await db.select().from(organizations).where(eq(organizations.id, auth.orgId)).limit(1);
      orgData = res;
    } catch (e) {}
    const savedKv = auth.orgId
      ? await readOrgKv<Record<string, any> | null>("org_settings", auth.orgId, null)
      : null;

    const settings = {
      organisation: {
        id: orgData?.id || auth.orgId,
        name: orgData?.name || savedKv?.organisation?.name || "",
        legal_name: savedKv?.organisation?.legal_name || orgData?.name || "",
        pan: orgData?.pan || savedKv?.organisation?.pan || "",
        gstin: orgData?.gstin || savedKv?.organisation?.gstin || "",
        tan: savedKv?.organisation?.tan || "",
        registered_address: orgData?.address || savedKv?.organisation?.registered_address || "",
        city: orgData?.city || savedKv?.organisation?.city || "",
        state: orgData?.state || savedKv?.organisation?.state || "",
        pincode: orgData?.pincode || savedKv?.organisation?.pincode || "",
        website: savedKv?.organisation?.website || "",
        support_email: savedKv?.organisation?.support_email || "",
      },
      branding: {
        logo_url: savedKv?.branding?.logo_url || "",
        primary_color: savedKv?.branding?.primary_color || "#0D7B6C",
        accent_color: savedKv?.branding?.accent_color || "#0F8B7D",
        font_family: savedKv?.branding?.font_family || "Inter, sans-serif",
        header_tagline: savedKv?.branding?.header_tagline || orgData?.workspace_name || "",
        footer_disclaimer:
          savedKv?.branding?.footer_disclaimer ||
          "Computer generated GST Tax Invoice. Requires no physical signature.",
      },
      financial_controls: {
        operating_currency: orgData?.currency || savedKv?.financial_controls?.operating_currency || "INR (₹)",
        financial_year_start: savedKv?.financial_controls?.financial_year_start || "April (1-Apr to 31-Mar)",
        current_financial_year: savedKv?.financial_controls?.current_financial_year || "2026-27",
        global_financial_lock_date: savedKv?.financial_controls?.global_financial_lock_date || "",
        round_off_rule: savedKv?.financial_controls?.round_off_rule || "round_nearest_rupee",
        gstin_mandatory: savedKv?.financial_controls?.gstin_mandatory ?? true,
        pan_mandatory: savedKv?.financial_controls?.pan_mandatory ?? true,
        maker_checker_enabled: savedKv?.financial_controls?.maker_checker_enabled ?? false,
      },
      subscription: {
        plan: "Commercial Rent Roll",
        tier: "Standard",
        status: orgData?.subscription_status || "inactive",
        license_units: "Standard Tier",
        next_renewal: "—",
      },
    };

    return NextResponse.json({ success: true, data: settings });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to fetch organisation settings", message: err.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (
      !auth.isSuperAdmin &&
      !["owner", "org_admin", "owner_principal", "client_principal", "finance_manager", "finance_controller", "finance"].includes(auth.role)
    ) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to modify organization settings" }, { status: 403 });
    }
    const body = await req.json();
    const org = body.organisation || body;

    if (!auth.orgId) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const [existing] = await db.select().from(organizations).where(eq(organizations.id, auth.orgId)).limit(1);
    if (existing) {
      await db.update(organizations).set({
        name: org.name ?? existing.name,
        pan: org.pan ?? existing.pan,
        gstin: org.gstin ?? existing.gstin,
        address: org.registered_address ?? org.address ?? existing.address,
        city: org.city ?? existing.city,
        state: org.state ?? existing.state,
        pincode: org.pincode ?? existing.pincode,
        currency: body.financial_controls?.operating_currency?.includes("USD") ? "USD" : "INR",
        updatedAt: new Date(),
      }).where(eq(organizations.id, auth.orgId));
    } else {
      await db.insert(organizations).values({
        id: auth.orgId,
        name: org.name || "Commercial Portfolio",
        pan: org.pan || null,
        gstin: org.gstin || null,
        address: org.registered_address || org.address || null,
        city: org.city || null,
        state: org.state || null,
        pincode: org.pincode || null,
        currency: "INR",
      });
    }

    await writeOrgKv("org_settings", auth.orgId, {
      organisation: body.organisation || {},
      branding: body.branding || {},
      financial_controls: body.financial_controls || {},
      updatedAt: new Date().toISOString(),
    });

    return NextResponse.json({
      success: true,
      message: "Company profile and preferences updated successfully.",
      data: body,
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to update settings", message: err.message }, { status: 500 });
  }
}
