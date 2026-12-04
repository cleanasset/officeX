import { NextResponse } from "next/server";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { validateCsrf } from "@/lib/csrf";
import { isRestrictedDelegatedRole } from "@/lib/rent-roll/permissions";
import { createDelegationInviteToken } from "@/lib/rent-roll/invite-token";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { mapInvitedRoleToPgEnum } from "@/lib/auth-server";
import { sendDelegationInviteEmail } from "@/lib/email-service";
import { getCanonicalAppUrl } from "@/lib/app-url";

// Canonical Production Domain — Always https://www.officex.pro
const DEPLOYED_BASE_URL = getCanonicalAppUrl();

export async function POST(req: Request) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (isRestrictedDelegatedRole(auth.role) && !auth.isSuperAdmin) {
      return NextResponse.json({ error: "Forbidden: Only property owners or Super Admin can issue delegation invitations" }, { status: 403 });
    }
    const body = await req.json();

    const {
      name,
      email,
      role = "property_manager",
      entityType = "pm_agency",
      rights = {},
      propertyName,
      scope = "whole_property",
      managedTenantIds = [],
      managedTenantNames = [],
      managedFloors = [],
    } = body;

    if (!email || !email.includes("@")) {
      return NextResponse.json(
        { error: "Valid email address is required" },
        { status: 400 }
      );
    }

    // Save unactivated invited placeholder in users table preserving real role (never downgrade tenant -> PM or allow empty password bypass)
    try {
      const cleanEmail = email.toLowerCase().trim();
      const targetRole = mapInvitedRoleToPgEnum(role);
      const existing = await db.select().from(users).where(eq(users.email, cleanEmail)).limit(1);
      if (existing.length === 0) {
        await db.insert(users).values({
          email: cleanEmail,
          fullName: (name || (targetRole === "tenant_admin" ? "Corporate Tenant" : "Property Manager")).slice(0, 100),
          passwordHash: "INVITED_DELEGATION",
          role: targetRole,
        });
      }
    } catch (dbErr) {
      console.error("Delegated user DB persistence note:", dbErr);
    }

    // Generate HMAC-signed delegation invitation token bound to email, role, and orgId
    const token = createDelegationInviteToken({
      email: email.trim().toLowerCase(),
      role: String(role || "property_manager"),
      orgId: auth.orgId,
    });

    // Build canonical production invitation URL (always https://www.officex.pro)
    const cleanBase = getCanonicalAppUrl();
    const ownerSubscribed = Boolean(body.ownerSubscribed);
    const targetProp = (propertyName || body.propertyName || "").trim();
    const targetMgr = (name || body.name || "").trim();
    const ownerName = (body.ownerName || body.owner || "Commercial Asset Owner").trim();

    const queryParts = [
      `token=${token}`,
      `role=${encodeURIComponent(role)}`,
      `email=${encodeURIComponent(email)}`,
      `owner_sub=${ownerSubscribed ? "1" : "0"}`,
    ];
    if (targetProp) queryParts.push(`prop=${encodeURIComponent(targetProp)}`);
    if (body.propertyId) queryParts.push(`prop_id=${encodeURIComponent(body.propertyId)}`);
    if (targetMgr) queryParts.push(`mgr=${encodeURIComponent(targetMgr)}`);
    if (ownerName) queryParts.push(`owner=${encodeURIComponent(ownerName)}`);

    const inviteLink = `${cleanBase}/invite?${queryParts.join("&")}`;

    // Dispatch branded email notification asynchronously
    let emailDispatched = false;
    try {
      const emailRes = await sendDelegationInviteEmail({
        to: email.trim().toLowerCase(),
        managerName: targetMgr || "Managing Partner",
        propertyName: targetProp || "Commercial Asset",
        inviteLink,
        ownerName,
        rights: Object.keys(rights || {}),
      });
      emailDispatched = emailRes.success;
    } catch (mailErr) {
      console.error("Failed to dispatch delegation invite email:", mailErr);
    }

    return NextResponse.json({
      success: true,
      data: {
        token,
        inviteLink,
        emailDispatched,
        recipient: {
          name: name || "Managing Partner",
          email,
          role,
          entityType,
        },
        rights,
        propertyName: propertyName || "Commercial Portfolio",
        scope,
        managedTenantIds,
        managedTenantNames,
        managedFloors,
        createdAt: new Date().toISOString(),
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to generate invitation", message: err.message },
      { status: 500 }
    );
  }
}
