import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  users,
  organizations,
  organizationMemberships,
  property,
} from "@/db/schema";
import { writeRentRollAuditLog } from "@/lib/rent-roll/audit-helper";
import { eq, and, sql, inArray, desc } from "drizzle-orm";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { isRestrictedDelegatedRole } from "@/lib/rent-roll/permissions";
import { validateCsrf } from "@/lib/csrf";
import { ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";
import { createDelegationInviteToken } from "@/lib/rent-roll/invite-token";
import { getCanonicalAppUrl } from "@/lib/app-url";

export const revalidate = 0;

const ALL_ROLES_LIST = [
  { code: "org_admin", name: "Organisation Admin", scope: "global", description: "Full ERP configuration, billing entities, users and global controls" },
  { code: "owner_principal", name: "Owner / Client Principal", scope: "client_assigned", description: "Portfolio approvals, owner statements, MIS investor packs" },
  { code: "asset_manager", name: "Asset Manager", scope: "portfolio", description: "Checker for leases, financial revisions, credit notes, and budget true-ups" },
  { code: "property_manager", name: "Property Manager", scope: "property_assigned", description: "Maker for lease amendments, move-in/exit inspections, meters" },
  { code: "leasing_manager", name: "Leasing Manager", scope: "property_assigned", description: "Space demising, pipeline CRM, LOI generator, deal terms" },
  { code: "finance_maker", name: "Finance Maker", scope: "portfolio", description: "Billing runs creation, offline receipt entries, credit notes drafting" },
  { code: "finance_checker", name: "Finance Checker", scope: "portfolio", description: "Approval & issuance of invoices, bank reconciliations, tax returns" },
  { code: "approver", name: "Financial Approver", scope: "portfolio", description: "Second-tier checker for contract activations and credit notes" },
  { code: "facility_manager", name: "Facility Operations Lead", scope: "property_assigned", description: "Sub-meter logs, DG power readings, PPM upkeep records" },
  { code: "security_manager", name: "Security & Gate Lead", scope: "property_assigned", description: "Visitor access logs, gate permits, emergency evacuation roll-call" },
  { code: "receptionist", name: "Front Desk Receptionist", scope: "property_assigned", description: "Visitor check-in/out & pass issuance" },
  { code: "auditor", name: "Statutory & RERA Auditor", scope: "read_only", description: "Read-only access to rent roll, GST invoices, audit trail timelines" },
  { code: "legal_counsel", name: "Legal & Compliance Counsel", scope: "portfolio", description: "Contract clause review, lock-in disputes, notice verification" },
  { code: "admin_ops", name: "Operations Coordinator", scope: "property_assigned", description: "CAM pool logs, reminders, renewal follow-ups" },
  { code: "client_principal", name: "Mandate Client Principal", scope: "client_assigned", description: "Client owner statement & variance sign-off" },
  { code: "tenant_admin", name: "Occupant Tenant Admin", scope: "occupant_assigned", description: "Tenant self-service portal, online checkout, TDS certificates" },
  { code: "vendor_admin", name: "Service Vendor Lead", scope: "contract_assigned", description: "CAM repair invoices, work orders, preventive upkeep" },
  { code: "platform_support", name: "Operations Support Specialist", scope: "time_limited", description: "Read-assisted diagnostics & onboarding support" },
  { code: "support_breakglass", name: "Platform Support (Break-glass)", scope: "time_limited", description: "Emergency audited diagnostics with auto-expiration" },
];

const APPROVAL_MATRIX = [
  {
    action_name: "New Lease Contract / Financial Amendment",
    maker_role: "Property Manager / Leasing / Finance Maker",
    checker_role: "Asset Manager / Org Admin",
    threshold_rule: "Always required (Maker cannot approve own submission)",
  },
  {
    action_name: "Billing Run Invoicing Issue",
    maker_role: "Finance Maker",
    checker_role: "Finance Checker",
    threshold_rule: "Mandatory two-person sign-off for billing > ₹10,00,000",
  },
  {
    action_name: "GST Credit Note Issuance",
    maker_role: "Finance Maker",
    checker_role: "Asset Manager",
    threshold_rule: "Requires Checker approval if credit note amount > ₹1,00,000",
  },
  {
    action_name: "Security Deposit Forfeiture / Exit Settlement",
    maker_role: "Finance Maker",
    checker_role: "Owner Principal / Org Admin",
    threshold_rule: "Always requires Owner Principal approval",
  },
];

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_USER_ADMIN_GET = new Set(["owner", "org_admin", "owner_principal", "super_admin"]);
    if (!auth.isSuperAdmin && !ALLOWED_USER_ADMIN_GET.has(auth.role)) {
      return NextResponse.json(
        { error: "Forbidden: Only owners or administrators can view user & role settings." },
        { status: 403 }
      );
    }

    const [memberships, orgProps] = await Promise.all([
      db
        .select({
          membershipId: organizationMemberships.id,
          userId: organizationMemberships.userId,
          role: organizationMemberships.role,
          designation: organizationMemberships.designation,
          status: organizationMemberships.status,
          createdAt: organizationMemberships.createdAt,
          fullName: users.fullName,
          email: users.email,
          passwordHash: users.passwordHash,
          updatedAt: users.updatedAt,
        })
        .from(organizationMemberships)
        .innerJoin(users, eq(organizationMemberships.userId, users.id))
        .where(eq(organizationMemberships.organizationId, auth.orgId))
        .orderBy(desc(organizationMemberships.createdAt)),
      db
        .select({
          id: property.id,
          property_name: property.property_name,
        })
        .from(property)
        .where(and(eq(property.org_id, auth.orgId), sql`${property.deleted_at} IS NULL`)),
    ]);

    const origin = getCanonicalAppUrl();
    const usersRoster = memberships.map((m) => {
      let meta: any = {};
      if (m.designation && m.designation.startsWith("{")) {
        try {
          meta = JSON.parse(m.designation);
        } catch {}
      }
      const isPending = m.status === "pending" || m.passwordHash === "INVITED_DELEGATION";
      const assignedProps = Array.isArray(meta.assigned_properties) && meta.assigned_properties.length > 0
        ? meta.assigned_properties
        : ["All Portfolio Properties"];
      const inviteToken = createDelegationInviteToken({
        email: m.email,
        orgId: auth.orgId,
        role: m.role,
      });
      const inviteUrl = `${origin}/invite?role=${encodeURIComponent(m.role)}&email=${encodeURIComponent(m.email)}&mgr=${encodeURIComponent(m.fullName)}&token=${encodeURIComponent(inviteToken)}`;

      return {
        id: m.membershipId,
        user_id: m.userId,
        full_name: m.fullName,
        email: m.email,
        role: m.role,
        assigned_properties: assignedProps,
        assigned_property_ids: Array.isArray(meta.assigned_property_ids) ? meta.assigned_property_ids : [],
        scope_mode: meta.scope_mode || "all",
        last_login: isPending
          ? "Invited (Pending activation)"
          : m.updatedAt
            ? new Date(m.updatedAt).toLocaleString("en-IN")
            : "Active",
        status: isPending ? "pending" : m.status || "active",
        has_pending_invite: isPending,
        invite_url: inviteUrl,
      };
    });

    return NextResponse.json({
      success: true,
      data: {
        roles: ALL_ROLES_LIST,
        users: usersRoster,
        properties: orgProps,
        approval_matrix: APPROVAL_MATRIX,
      },
    });
  } catch (err: any) {
    console.error("GET /api/settings/users error:", err);
    return NextResponse.json({ error: "Failed to fetch users and approval matrix" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_USER_ADMIN_ROLES = new Set(["owner", "org_admin", "owner_principal", "super_admin"]);
    if (!auth.isSuperAdmin && (isRestrictedDelegatedRole(auth.role) || !ALLOWED_USER_ADMIN_ROLES.has(auth.role))) {
      return NextResponse.json({ error: "Forbidden: Only owners or administrators can invite users." }, { status: 403 });
    }

    const body = await req.json();
    const fullName = String(body.full_name || body.fullName || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const role = String(body.role || "property_manager").trim().toLowerCase();
    const requestedPropIds: string[] = Array.isArray(body.assigned_property_ids)
      ? body.assigned_property_ids.map((id: any) => String(id).trim()).filter(Boolean)
      : [];

    if (!fullName || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Valid full name and email address are required." }, { status: 400 });
    }
    if (auth.userEmail && email === auth.userEmail.toLowerCase()) {
      return NextResponse.json({ error: "Cannot invite yourself to your own organization." }, { status: 400 });
    }

    const validRoleCodes = new Set(ALL_ROLES_LIST.map((r) => r.code));
    if (!validRoleCodes.has(role)) {
      return NextResponse.json({ error: `Invalid operational role '${role}'.` }, { status: 400 });
    }
    const PRIVILEGED_PLATFORM_ROLES = new Set([
      "super_admin",
      "platform_support",
      "support_breakglass",
      "org_admin",
      "owner_principal",
    ]);
    if (!auth.isSuperAdmin && PRIVILEGED_PLATFORM_ROLES.has(role)) {
      return NextResponse.json(
        { error: `Forbidden: Cannot assign privileged role '${role}'.` },
        { status: 403 }
      );
    }

    await ensureTenantOrgRecord(auth.orgId, auth.clientAccountId, auth.userEmail);

    // Guarantee `organizations` table row exists for FK
    await db
      .insert(organizations)
      .values({
        id: auth.orgId,
        name: "Commercial Portfolio",
        org_id: auth.orgId,
      })
      .onConflictDoNothing();

    // Verify requested property IDs strictly belong to this organization
    let assignedPropertyNames: string[] = ["All Portfolio Properties"];
    let validPropIds: string[] = [];
    if (requestedPropIds.length > 0 && !requestedPropIds.includes("all")) {
      const matchedProps = await db
        .select({ id: property.id, property_name: property.property_name })
        .from(property)
        .where(
          and(
            eq(property.org_id, auth.orgId),
            inArray(property.id, requestedPropIds),
            sql`${property.deleted_at} IS NULL`
          )
        );
      if (matchedProps.length === 0) {
        return NextResponse.json({ error: "Selected property scope does not belong to your organization." }, { status: 403 });
      }
      validPropIds = matchedProps.map((p) => p.id);
      assignedPropertyNames = matchedProps.map((p) => p.property_name);
    }

    // 1. Upsert user in PostgreSQL (no plaintext password)
    const [existingUser] = await db
      .select({ id: users.id, passwordHash: users.passwordHash, fullName: users.fullName })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    let targetUserId = existingUser?.id;
    const isActivatedUser = Boolean(
      existingUser?.passwordHash && existingUser.passwordHash !== "INVITED_DELEGATION"
    );

    if (!targetUserId) {
      const allowedPgUserRoles = new Set([
        "owner",
        "property_manager",
        "tenant_admin",
        "super_admin",
        "facility_manager",
        "vendor_admin",
        "broker",
        "auditor",
      ]);
      const pgUserRole = (allowedPgUserRoles.has(role) ? role : "property_manager") as
        | "owner"
        | "property_manager"
        | "tenant_admin"
        | "super_admin"
        | "facility_manager"
        | "vendor_admin"
        | "broker"
        | "auditor";
      const [insertedUser] = await db
        .insert(users)
        .values({
          email,
          fullName,
          passwordHash: "INVITED_DELEGATION",
          role: pgUserRole,
        })
        .returning({ id: users.id });
      targetUserId = insertedUser.id;
    }

    const scopeMeta = JSON.stringify({
      scope_mode: validPropIds.length > 0 ? "property_specific" : "all",
      assigned_property_ids: validPropIds,
      assigned_properties: assignedPropertyNames,
      invited_by: auth.userEmail || auth.userId,
      invited_at: new Date().toISOString(),
    });

    const [existingMembership] = await db
      .select({ id: organizationMemberships.id })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, auth.orgId),
          eq(organizationMemberships.userId, targetUserId)
        )
      )
      .limit(1);

    let membershipId = existingMembership?.id;
    // Always require invite acceptance for newly invited users rather than attaching existing global accounts as active without consent
    const statusVal = existingMembership && isActivatedUser ? "active" : "pending";

    if (existingMembership) {
      await db
        .update(organizationMemberships)
        .set({
          role,
          designation: scopeMeta,
          status: statusVal,
          updatedAt: new Date(),
        })
        .where(eq(organizationMemberships.id, existingMembership.id));
    } else {
      const [insertedM] = await db
        .insert(organizationMemberships)
        .values({
          userId: targetUserId,
          organizationId: auth.orgId,
          role,
          designation: scopeMeta,
          status: statusVal,
        })
        .returning({ id: organizationMemberships.id });
      membershipId = insertedM.id;
    }

    const inviteToken = createDelegationInviteToken({
      email,
      orgId: auth.orgId,
      role,
    });
    const inviteUrl = `${getCanonicalAppUrl()}/invite?role=${encodeURIComponent(role)}&email=${encodeURIComponent(email)}&mgr=${encodeURIComponent(fullName)}&token=${encodeURIComponent(inviteToken)}`;

    // Audit trail (RR-50)
    try {
      await writeRentRollAuditLog({
        orgId: auth.orgId,
        actorEmail: auth.userEmail,
        actorRole: auth.role,
        entityName: `Team Member: ${email}`,
        action: "TEAM_MEMBER_INVITED",
        newValues: {
          invitedEmail: email,
          fullName,
          role,
          assignedProperties: assignedPropertyNames,
          source: "Settings > Team & Roles",
        },
      });
    } catch {}

    return NextResponse.json({
      success: true,
      message: `Team member '${fullName}' saved and invitation generated.`,
      data: {
        id: membershipId,
        user_id: targetUserId,
        full_name: existingUser?.fullName || fullName,
        email,
        role,
        assigned_properties: assignedPropertyNames,
        assigned_property_ids: validPropIds,
        scope_mode: validPropIds.length > 0 ? "property_specific" : "all",
        last_login: isActivatedUser ? "Active" : "Invited (Pending activation)",
        status: statusVal,
        invite_url: inviteUrl,
      },
    });
  } catch (err: any) {
    console.error("POST /api/settings/users error:", err);
    return NextResponse.json({ error: "Failed to save team invitation" }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_USER_ADMIN_DEL = new Set(["owner", "org_admin", "owner_principal", "super_admin"]);
    if (!auth.isSuperAdmin && !ALLOWED_USER_ADMIN_DEL.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const membershipId = searchParams.get("id");
    if (!membershipId) {
      return NextResponse.json({ error: "Membership id is required." }, { status: 400 });
    }

    const [deleted] = await db
      .delete(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.id, membershipId),
          eq(organizationMemberships.organizationId, auth.orgId)
        )
      )
      .returning();

    if (!deleted) {
      return NextResponse.json({ error: "Team member not found." }, { status: 404 });
    }

    return NextResponse.json({ success: true, message: "Team member access revoked." });
  } catch (err: any) {
    console.error("DELETE /api/settings/users error:", err);
    return NextResponse.json({ error: "Failed to revoke team access" }, { status: 500 });
  }
}
