import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { NextRequest } from "next/server";

const envPath = path.join(process.cwd(), ".env.local");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const k = trimmed.slice(0, eqIdx).trim();
    let v = trimmed.slice(eqIdx + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

import { db } from "@/db";
import { users } from "@/db/schema";
import {
  organization,
  client_account,
  property,
  building,
  space,
  occupant,
  contract,
} from "@/db/rent-roll-schema";
import { eq, sql } from "drizzle-orm";
import {
  hashPassword,
  verifyPassword,
  isSentinelPasswordHash,
  validatePasswordStrength,
} from "@/lib/password-utils";
import {
  signSessionToken,
  verifyConfiguredMasterAdminPassword,
  findSupabaseAuthUserByEmail,
  buildWorkspaceMemberships,
  mapInvitedRoleToPgEnum,
  resolveTenantPortalAccess,
} from "@/lib/auth-server";
import { createTenantInviteToken } from "@/lib/rent-roll/invite-token";
import {
  ensureTenantOrgRecord,
  getDeterministicOrgId,
} from "@/lib/rent-roll/ensure-org";
import { supabaseAdmin } from "@/lib/supabase";
import { POST as discoverPost } from "@/app/api/auth/discover/route";
import { POST as passwordPost } from "@/app/api/auth/password/route";
import { POST as inviteActivatePost } from "@/app/api/invite/activate/route";
import { GET as inviteResolveGet } from "@/app/api/invite/resolve/route";
import { POST as v1VerifyOtpPost } from "@/app/api/v1/auth/verify-otp/route";
import { POST as changePasswordPost } from "@/app/api/auth/change-password/route";
import { POST as recoverConfirmPost } from "@/app/api/auth/recover/confirm/route";
import { GET as usersMeGet } from "@/app/api/users/me/route";
import { POST as sessionContextPost } from "@/app/api/session/context/route";
import { GET as portalSummaryGet } from "@/app/api/portal/summary/route";
import { PUT as adminSaasPut } from "@/app/api/admin/saas/route";
import { resolvePortalOccupant } from "@/lib/rent-roll/portal-occupant";
import { getAuthContext } from "@/lib/rent-roll/auth-context";
import { generateAndStoreOtp } from "@/lib/otp-store";
import { signSessionToken } from "@/lib/auth-server";
import { GET as couponValidateGet } from "@/app/api/subscription/coupons/validate/route";
import { POST as subStatusPost } from "@/app/api/subscription/status/route";
import { POST as portalNetbankingPost } from "@/app/api/portal/payments/netbanking/route";
import { POST as portalPayVerifyPost } from "@/app/api/portal/payments/verify/route";
import { invoice as rrInvoice, payment as rrPayment } from "@/db/rent-roll-schema";

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`FAIL: ${name} -> ${err?.message || err}`);
  }
}

function makeJsonReq(url: string, body: any, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost:3000",
      "x-forwarded-for": `10.99.${Math.floor(Math.random() * 200) + 1}.${Math.floor(Math.random() * 200) + 1}`,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

async function main() {
  const ts = Date.now();
  const landlordOrgId = crypto.randomUUID();
  const dualEmail = `dual-owner-tenant-${ts}@example.com`;
  const dualOwnedOrgId = getDeterministicOrgId(dualEmail);
  const pureTenantEmail = `pure-tenant-${ts}@example.com`;
  const invitedPlaceholderEmail = `invited-unactivated-${ts}@example.com`;
  const normalUserEmail = `normal-owner-${ts}@example.com`;
  const ownerDefaultRoleEmail = `owner-default-role-${ts}@example.com`;

  const createdUserEmails = [dualEmail, pureTenantEmail, invitedPlaceholderEmail, normalUserEmail, ownerDefaultRoleEmail];
  const createdOccIds: string[] = [];
  const createdOrgIds = [landlordOrgId, dualOwnedOrgId];

  try {
    const landlordCtx = await ensureTenantOrgRecord(landlordOrgId);

    const [prop] = await db
      .insert(property)
      .values({
        org_id: landlordOrgId,
        client_account_id: landlordCtx.clientAccountId,
        property_code: `PROP-${ts}`,
        property_name: `Apex Tower ${ts}`,
        property_type: "office",
        total_leasable_area_sqft: "25000",
      })
      .returning();

    const [bld] = await db
      .insert(building)
      .values({
        org_id: landlordOrgId,
        client_account_id: landlordCtx.clientAccountId,
        property_id: prop.id,
        building_code: `BLD-${ts}`,
        building_name: "Tower A",
      })
      .returning();

    const [sp] = await db
      .insert(space)
      .values({
        org_id: landlordOrgId,
        client_account_id: landlordCtx.clientAccountId,
        building_id: bld.id,
        space_code: `SP-${ts}`,
        space_name: "Suite 901",
        space_type: "suite",
        chargeable_area_sqft: "10000",
      })
      .returning();

    const [pureOcc] = await db
      .insert(occupant)
      .values({
        org_id: landlordOrgId,
        client_account_id: landlordCtx.clientAccountId,
        occupant_code: `OCC-P-${ts}`,
        occupant_name: "Pure Tenant Corp",
        email: pureTenantEmail,
        occupant_status: "active",
      })
      .returning();
    createdOccIds.push(pureOcc.id);

    const [dualOcc] = await db
      .insert(occupant)
      .values({
        org_id: landlordOrgId,
        client_account_id: landlordCtx.clientAccountId,
        occupant_code: `OCC-D-${ts}`,
        occupant_name: "Dual Role Tenant Co",
        email: dualEmail,
        occupant_status: "active",
      })
      .returning();
    createdOccIds.push(dualOcc.id);

    await db.insert(contract).values({
      org_id: landlordOrgId,
      client_account_id: landlordCtx.clientAccountId,
      occupant_id: pureOcc.id,
      space_id: sp.id,
      contract_code: `CTR-P-${ts}`,
      contract_type: "lease",
      billing_model: "area",
      contract_status: "active",
      approval_status: "approved",
      start_date: "2026-01-01",
      end_date: "2028-12-31",
    });

    const dualCtx = await ensureTenantOrgRecord(dualOwnedOrgId, undefined, dualEmail);
    await db.insert(property).values({
      org_id: dualOwnedOrgId,
      client_account_id: dualCtx.clientAccountId,
      property_code: `OWN-PROP-${ts}`,
      property_name: `Owned Building ${ts}`,
      property_type: "office",
      total_leasable_area_sqft: "15000",
    });

    const dualHash = await hashPassword("DualPass123");
    await db.insert(users).values({
      email: dualEmail,
      fullName: "Dual Role User",
      passwordHash: dualHash,
      role: "owner",
    });

    const normalHash = await hashPassword("NormalPass123");
    await db.insert(users).values({
      email: normalUserEmail,
      fullName: "Normal NonTenant Owner",
      passwordHash: normalHash,
      role: "owner",
    });

    await db.insert(users).values({
      email: invitedPlaceholderEmail,
      fullName: "Unactivated Invite",
      passwordHash: "INVITED_DELEGATION",
      role: "tenant_admin",
    });

    await db.insert(users).values({
      email: ownerDefaultRoleEmail,
      fullName: "Owner Default Column Role",
      passwordHash: await hashPassword("OwnerDefault123"),
      role: "tenant_admin",
    });

    await test("1. password-utils blocks sentinel and plaintext strings", async () => {
      assert.equal(isSentinelPasswordHash("INVITED_DELEGATION"), true);
      assert.equal(isSentinelPasswordHash("SUPABASE_AUTH_MANAGED"), true);
      assert.equal(isSentinelPasswordHash("plain123"), true);
      assert.equal(await verifyPassword("INVITED_DELEGATION", "INVITED_DELEGATION"), false);
      assert.equal(await verifyPassword("plain123", "plain123"), false);
      const validHash = await hashPassword("Secret1234");
      assert.equal(isSentinelPasswordHash(validHash), false);
      assert.equal(await verifyPassword("Secret1234", validHash), true);
      assert.equal(validatePasswordStrength("weak").valid, false);
      assert.equal(validatePasswordStrength("StrongPass1").valid, true);
    });

    await test("2. INVITED_DELEGATION user cannot bypass /api/auth/password & /discover routes them to code", async () => {
      const discRes = await discoverPost(
        makeJsonReq("http://localhost:3000/api/auth/discover", { identifier: invitedPlaceholderEmail })
      );
      const discJson = await discRes.json();
      assert.equal(discRes.status, 200);
      assert.equal(discJson.has_password, false);
      assert.equal(discJson.next, "code");

      const pwdRes = await passwordPost(
        makeJsonReq("http://localhost:3000/api/auth/password", {
          identifier: invitedPlaceholderEmail,
          password: "any-random-password",
        })
      );
      assert.equal(pwdRes.status, 401);
    });

    await test("3. Master admin hardcoded backdoors admin123 / admin001 are blocked without matching env secret", async () => {
      const origAdmin = process.env.ADMIN_PASSWORD;
      const origSuper = process.env.SUPER_ADMIN_PASSWORD;
      delete process.env.ADMIN_PASSWORD;
      delete process.env.SUPER_ADMIN_PASSWORD;
      try {
        assert.equal(verifyConfiguredMasterAdminPassword("admin@gmail.com", "admin123"), false);
        assert.equal(verifyConfiguredMasterAdminPassword("admin@gmail.com", "admin001"), false);
        const res1 = await passwordPost(
          makeJsonReq("http://localhost:3000/api/auth/password", {
            identifier: "admin@gmail.com",
            password: "admin001",
          })
        );
        assert.equal(res1.status, 401);
      } finally {
        if (origAdmin !== undefined) process.env.ADMIN_PASSWORD = origAdmin;
        if (origSuper !== undefined) process.env.SUPER_ADMIN_PASSWORD = origSuper;
      }
    });

    await test("4. v1/auth/verify-otp rejects hardcoded 123456 and 181224", async () => {
      const res1 = await v1VerifyOtpPost(
        makeJsonReq("http://localhost:3000/api/v1/auth/verify-otp", {
          email: normalUserEmail,
          otp: "123456",
        })
      );
      const res2 = await v1VerifyOtpPost(
        makeJsonReq("http://localhost:3000/api/v1/auth/verify-otp", {
          email: normalUserEmail,
          otp: "181224",
        })
      );
      assert.equal(res1.status, 400);
      assert.equal(res2.status, 400);
    });

    const inviteToken = createTenantInviteToken(pureOcc.id, true);

    await test("5. Option B /api/invite/resolve & /api/invite/activate creates bcrypt password and blocks hijacking/overwrite", async () => {
      const resBefore = await inviteResolveGet(
        new NextRequest(`http://localhost:3000/api/invite/resolve?token=${encodeURIComponent(inviteToken)}`)
      );
      const beforeJson = await resBefore.json();
      assert.equal(resBefore.status, 200);
      assert.equal(beforeJson.invite.has_password, false);

      const mismatchRes = await inviteActivatePost(
        makeJsonReq("http://localhost:3000/api/invite/activate", {
          token: inviteToken,
          role: "tenant",
          authMode: "create_password",
          password: "ValidPass123",
          email: "attacker@example.com",
          name: "Attacker",
        })
      );
      assert.equal(mismatchRes.status, 403);

      const weakRes = await inviteActivatePost(
        makeJsonReq("http://localhost:3000/api/invite/activate", {
          token: inviteToken,
          role: "tenant",
          authMode: "create_password",
          password: "abc",
          email: pureTenantEmail,
          name: "Pure Tenant User",
        })
      );
      assert.equal(weakRes.status, 400);

      const actRes = await inviteActivatePost(
        makeJsonReq("http://localhost:3000/api/invite/activate", {
          token: inviteToken,
          role: "tenant",
          authMode: "create_password",
          password: "TenantPass123",
          email: pureTenantEmail,
          name: "Pure Tenant User",
        })
      );
      const actJson = await actRes.json();
      assert.equal(actRes.status, 200);
      assert.equal(actJson.success, true);
      assert.ok(actJson.redirect_url.startsWith(`/portal?occupant_id=${pureOcc.id}`));
      assert.equal(actJson.tenant_access.isPureTenant, true);

      const replayRes = await inviteActivatePost(
        makeJsonReq("http://localhost:3000/api/invite/activate", {
          token: inviteToken,
          role: "tenant",
          authMode: "create_password",
          password: "NewOverwrite123",
          email: pureTenantEmail,
        })
      );
      assert.equal(replayRes.status, 409);
    });

    await test("6. Invited tenant login shows Tenant Dashboard alongside standard OfficeX workspaces & preserves invited roles", async () => {
      const discRes = await discoverPost(
        makeJsonReq("http://localhost:3000/api/auth/discover", { identifier: pureTenantEmail })
      );
      const discJson = await discRes.json();
      assert.equal(discJson.next, "password");
      assert.equal(discJson.has_password, true);

      const loginRes = await passwordPost(
        makeJsonReq("http://localhost:3000/api/auth/password", {
          identifier: pureTenantEmail,
          password: "TenantPass123",
        })
      );
      const loginJson = await loginRes.json();
      assert.equal(loginRes.status, 200);
      assert.equal(loginJson.needs_context_choice, true);
      assert.equal(loginJson.tenant_access.isTenant, true);
      assert.equal(loginJson.tenant_access.isPureTenant, true);
      assert.equal(loginJson.memberships[0].roleCode, "TENANT");
      assert.ok(loginJson.memberships[0].workspaceUrl.startsWith(`/portal?occupant_id=${pureOcc.id}`));
      assert.ok(loginJson.memberships.some((m: any) => m.roleCode === "MARKETPLACE"));
      assert.ok(loginJson.memberships.some((m: any) => m.roleCode === "FM_MARKETPLACE"));
      assert.ok(loginJson.memberships.some((m: any) => m.roleCode === "OWNER"));

      // Verify exact non-tenant invited role mapping & workspace preservation without Tenant exposure
      assert.equal(mapInvitedRoleToPgEnum("facility_manager"), "facility_manager");
      assert.equal(mapInvitedRoleToPgEnum("pm_company"), "property_manager");
      assert.equal(mapInvitedRoleToPgEnum("leasing_manager"), "broker");
      assert.equal(mapInvitedRoleToPgEnum("tenant"), "tenant_admin");

      const nonTenantWorkspaces = await buildWorkspaceMemberships({
        email: normalUserEmail,
        userId: "norm-check",
        userRole: "Property Owner & Asset Manager",
        isSuperAdmin: false,
      });
      assert.equal(nonTenantWorkspaces.memberships.some((m) => m.roleCode === "TENANT"), false);
      assert.ok(nonTenantWorkspaces.memberships.some((m) => m.roleCode === "FM_MARKETPLACE"));
    });

    await test("7. Dual-role user gets BOTH Tenant Dashboard + Owner workspaces & Workspace Chooser", async () => {
      const dualRes = await passwordPost(
        makeJsonReq("http://localhost:3000/api/auth/password", {
          identifier: dualEmail,
          password: "DualPass123",
        })
      );
      const dualJson = await dualRes.json();
      assert.equal(dualRes.status, 200);
      assert.equal(dualJson.needs_context_choice, true);
      assert.equal(dualJson.tenant_access.isTenant, true);
      assert.equal(dualJson.tenant_access.isPureTenant, false);
      assert.ok(dualJson.memberships.some((m: any) => m.roleCode === "TENANT"));
      assert.ok(dualJson.memberships.some((m: any) => m.roleCode === "OWNER"));
    });

    await test("8. Normal user sees ZERO Tenant Dashboard options in login, /api/users/me, or /api/session/context", async () => {
      const normRes = await passwordPost(
        makeJsonReq("http://localhost:3000/api/auth/password", {
          identifier: normalUserEmail,
          password: "NormalPass123",
        })
      );
      const normJson = await normRes.json();
      assert.equal(normRes.status, 200);
      assert.equal(normJson.tenant_access.isTenant, false);
      assert.equal(normJson.memberships.some((m: any) => m.roleCode === "TENANT"), false);

      const signedToken = signSessionToken({
        email: normalUserEmail,
        roleKey: "owner",
        isSuperAdmin: false,
      });
      const meRes = await usersMeGet(
        new NextRequest("http://localhost:3000/api/users/me", {
          headers: {
            cookie: `officex_auth=1; officex_session_token=${encodeURIComponent(signedToken)}; officex_user_email=${encodeURIComponent(normalUserEmail)}`,
          },
        })
      );
      const meJson = await meRes.json();
      assert.equal(meJson.tenant_access.is_tenant, false);
      assert.equal(meJson.roles.some((r: any) => r.key === "occupant"), false);

      const ctxRes = await sessionContextPost(
        makeJsonReq(
          "http://localhost:3000/api/session/context",
          { workspace_url: "/portal", role: "Tenant Occupant" },
          {
            cookie: `officex_auth=1; officex_session_token=${encodeURIComponent(signedToken)}; officex_user_email=${encodeURIComponent(normalUserEmail)}`,
          }
        )
      );
      assert.equal(ctxRes.status, 403);
    });

    await test("9. change-password requires verified session & recover/confirm syncs Postgres bcrypt hash", async () => {
      const unauthChg = await changePasswordPost(
        makeJsonReq("http://localhost:3000/api/auth/change-password", {
          email: normalUserEmail,
          currentPassword: "NormalPass123",
          newPassword: "NewPass9876",
        })
      );
      assert.equal(unauthChg.status, 401);

      const signedToken = signSessionToken({
        email: normalUserEmail,
        roleKey: "owner",
        isSuperAdmin: false,
      });
      const authChg = await changePasswordPost(
        makeJsonReq(
          "http://localhost:3000/api/auth/change-password",
          {
            email: normalUserEmail,
            currentPassword: "NormalPass123",
            newPassword: "NewPass9876",
          },
          {
            cookie: `officex_auth=1; officex_session_token=${encodeURIComponent(signedToken)}`,
          }
        )
      );
      assert.equal(authChg.status, 200);

      const oldTry = await passwordPost(
        makeJsonReq("http://localhost:3000/api/auth/password", {
          identifier: normalUserEmail,
          password: "NormalPass123",
        })
      );
      assert.equal(oldTry.status, 401);

      // Login-purposed OTP must NOT be reused for recovery
      const { code: loginOtp } = generateAndStoreOtp(normalUserEmail, "login");
      const wrongPurposeRes = await recoverConfirmPost(
        makeJsonReq("http://localhost:3000/api/auth/recover/confirm", {
          identifier: normalUserEmail,
          code: loginOtp,
          new_password: "RecoveredPass1234",
        })
      );
      assert.equal(wrongPurposeRes.status, 400);

      const { code } = generateAndStoreOtp(normalUserEmail, "recover");
      const recRes = await recoverConfirmPost(
        makeJsonReq("http://localhost:3000/api/auth/recover/confirm", {
          identifier: normalUserEmail,
          code,
          new_password: "RecoveredPass1234",
        })
      );
      assert.equal(recRes.status, 200);

      const recLogin = await passwordPost(
        makeJsonReq("http://localhost:3000/api/auth/password", {
          identifier: normalUserEmail,
          password: "RecoveredPass1234",
        })
      );
      assert.equal(recLogin.status, 200);
    });

    await test("10. /api/portal/summary & resolvePortalOccupant require signed token, resolve invited tenant with owner/pm cookie & isolate non-tenants", async () => {
      // Unsigned cookie without signed session token must be rejected (401)
      const unsignedReq = new NextRequest("http://localhost:3000/api/portal/summary", {
        headers: {
          cookie: `officex_auth=1; officex_user_email=${encodeURIComponent(dualEmail)}; officex_role_key=owner`,
          "x-user-email": dualEmail,
        },
      });
      assert.equal((await portalSummaryGet(unsignedReq)).status, 401);

      const dualToken = signSessionToken({
        email: dualEmail,
        roleKey: "owner",
        isSuperAdmin: false,
      });
      const normToken = signSessionToken({
        email: normalUserEmail,
        roleKey: "owner",
        isSuperAdmin: false,
      });

      // Simulate dual-role or legacy property_manager cookie visiting /portal directly (without ?occupant_id=)
      const dualPmReq = new NextRequest("http://localhost:3000/api/portal/summary", {
        headers: {
          cookie: `officex_auth=1; officex_session_active=1; officex_session_token=${encodeURIComponent(dualToken)}; officex_user_email=${encodeURIComponent(dualEmail)}; officex_role_key=property_manager`,
        },
      });
      const dualSumRes = await portalSummaryGet(dualPmReq);
      const dualSumJson = await dualSumRes.json();
      assert.equal(dualSumRes.status, 200);
      assert.equal(dualSumJson.occupant?.id, dualOcc.id);

      // Simulate visiting with ?occupant_id= + owner role cookie
      const dualOccReq = new NextRequest(`http://localhost:3000/api/portal/summary?occupant_id=${dualOcc.id}`, {
        headers: {
          cookie: `officex_auth=1; officex_session_active=1; officex_session_token=${encodeURIComponent(dualToken)}; officex_user_email=${encodeURIComponent(dualEmail)}; officex_role_key=owner`,
        },
      });
      const dualOccJson = await (await portalSummaryGet(dualOccReq)).json();
      assert.equal(dualOccJson.occupant?.id, dualOcc.id);

      // resolvePortalOccupant with owner role resolves the invited tenant across landlord orgs
      const authCtx = getAuthContext(dualPmReq);
      const resolvedOcc = await resolvePortalOccupant(dualPmReq, authCtx);
      assert.equal(resolvedOcc.occupantId, dualOcc.id);
      assert.equal(resolvedOcc.forbidden, false);

      // Non-tenant owner cannot access /portal directly or peek at dualOcc across orgs
      const normPortalReq = new NextRequest("http://localhost:3000/api/portal/summary", {
        headers: {
          cookie: `officex_auth=1; officex_session_active=1; officex_session_token=${encodeURIComponent(normToken)}; officex_user_email=${encodeURIComponent(normalUserEmail)}; officex_role_key=owner`,
        },
      });
      const normPortalJson = await (await portalSummaryGet(normPortalReq)).json();
      assert.equal(normPortalJson.no_tenant_linked, true);
      assert.equal(normPortalJson.occupant, null);

      const normCrossOrgReq = new NextRequest(`http://localhost:3000/api/portal/summary?occupant_id=${dualOcc.id}`, {
        headers: {
          cookie: `officex_auth=1; officex_session_active=1; officex_session_token=${encodeURIComponent(normToken)}; officex_user_email=${encodeURIComponent(normalUserEmail)}; officex_role_key=owner`,
        },
      });
      const normCrossOrgJson = await (await portalSummaryGet(normCrossOrgReq)).json();
      assert.equal(normCrossOrgJson.occupant, null);
    });

    await test("11. Non-tenant user with default users.role=tenant_admin resolves as owner (never Tenant Occupant) and heals stale tenant cookie", async () => {
      const ws = await buildWorkspaceMemberships({
        email: ownerDefaultRoleEmail,
        userId: "usr-default-role",
        userRole: "Tenant Occupant",
        isSuperAdmin: false,
      });
      assert.equal(ws.tenantAccess.isTenant, false);
      assert.equal(ws.tenantAccess.isPureTenant, false);
      assert.equal(ws.effectiveRoleKey, "owner");
      assert.equal(ws.effectiveRole, "Property Owner & Asset Manager");

      const loginRes = await passwordPost(
        makeJsonReq("http://localhost:3000/api/auth/password", {
          identifier: ownerDefaultRoleEmail,
          password: "OwnerDefault123",
        })
      );
      assert.equal(loginRes.status, 200);
      const loginJson = await loginRes.json();
      assert.equal(loginJson.effective_role_key, "owner");
      assert.equal(loginJson.user?.role, "Property Owner & Asset Manager");
      assert.equal(loginJson.user?.role_key, "owner");

      const staleToken = signSessionToken({
        email: ownerDefaultRoleEmail,
        roleKey: "tenant",
        isSuperAdmin: false,
      });
      const meRes = await usersMeGet(
        new NextRequest("http://localhost:3000/api/users/me", {
          headers: {
            cookie: `officex_auth=1; officex_session_active=1; officex_session_token=${encodeURIComponent(staleToken)}; officex_user_email=${encodeURIComponent(ownerDefaultRoleEmail)}; officex_role_key=tenant; officex_user_role=Tenant%20Occupant`,
          },
        })
      );
      assert.equal(meRes.status, 200);
      const meJson = await meRes.json();
      assert.equal(meJson.tenant_access?.is_tenant, false);
      assert.equal(meJson.tenant_access?.is_pure_tenant, false);
      assert.equal(meJson.user?.roleKey, "owner");
      assert.equal(meJson.user?.currentRole, "Property Owner & Asset Manager");
      const setCookies = meRes.headers.getSetCookie?.() || [];
      assert.ok(
        setCookies.some((c) => c.includes("officex_role_key=owner")),
        "Expected /api/users/me to self-heal stale officex_role_key=tenant cookie to owner"
      );
    });

    await test("12. Hardcoded free coupons & forged payment IDs rejected; Net Banking UTR stays pending until owner approval; CSRF enforces Origin", async () => {
      const normToken = signSessionToken({
        email: normalUserEmail,
        roleKey: "owner",
        isSuperAdmin: false,
      });
      const normCookie = `officex_auth=1; officex_session_active=1; officex_session_token=${encodeURIComponent(normToken)}; officex_user_email=${encodeURIComponent(normalUserEmail)}; officex_role_key=owner`;

      // A. Hardcoded coupons must be rejected
      for (const badCode of ["OFFICEX100", "FREE100", "PROMO100", "FREETRIAL", "DISCOUNT100"]) {
        const valRes = await couponValidateGet(
          new NextRequest(`http://localhost:3000/api/subscription/coupons/validate?code=${badCode}`, {
            headers: { cookie: normCookie },
          })
        );
        const valJson = await valRes.json();
        assert.equal(valJson.valid, false, `Legacy coupon ${badCode} must be rejected`);

        const subRes = await subStatusPost(
          new NextRequest("http://localhost:3000/api/subscription/status", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: "http://localhost:3000",
              cookie: normCookie,
            },
            body: JSON.stringify({
              email: normalUserEmail,
              coupon: badCode,
              plan: "starter",
            }),
          })
        );
        assert.equal(subRes.status, 400, `Subscription activation with ${badCode} must fail`);
      }

      // B. Portal DEMO_PAY_ bypass & unverified Razorpay IDs must be rejected
      const tenantToken = signSessionToken({
        email: pureTenantEmail,
        roleKey: "tenant",
        isSuperAdmin: false,
      });
      const tenantCookie = `officex_auth=1; officex_session_active=1; officex_session_token=${encodeURIComponent(tenantToken)}; officex_user_email=${encodeURIComponent(pureTenantEmail)}; officex_role_key=tenant; officex_tenant_occupant_id=${pureOcc.id}`;

      const [seededCtr] = await db
        .select({ id: contract.id })
        .from(contract)
        .where(eq(contract.occupant_id, pureOcc.id))
        .limit(1);

      const [seededInv] = await db
        .insert(rrInvoice)
        .values({
          org_id: landlordOrgId,
          client_account_id: landlordCtx.clientAccountId,
          contract_id: seededCtr.id,
          occupant_id: pureOcc.id,
          invoice_number: `INV-SEC-${ts}`,
          invoice_date: "2026-11-01",
          due_date: "2026-11-10",
          period_start: "2026-11-01",
          period_end: "2026-11-30",
          invoice_group: "rent",
          base_rent: "100000.00",
          subtotal: "100000.00",
          gst_amount: "18000.00",
          tds_deducted: "10000.00",
          gross_total: "118000.00",
          net_payable: "108000.00",
          amount_paid: "0.00",
          balance_due: "108000.00",
          status: "issued",
        })
        .returning();

      const fakeDemoPayRes = await portalPayVerifyPost(
        new NextRequest("http://localhost:3000/api/portal/payments/verify", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: tenantCookie,
          },
          body: JSON.stringify({
            razorpay_payment_id: "DEMO_PAY_999999",
            razorpay_order_id: "order_fake_123",
            razorpay_signature: "sig_fake_123",
            invoice_ids: [seededInv.id],
          }),
        })
      );
      assert.equal(fakeDemoPayRes.status, 400, "Fake DEMO_PAY_* must be blocked");

      // C. Net Banking UTR submission MUST stay pending_owner_verification and NOT settle invoice balance
      const utrRes = await portalNetbankingPost(
        new NextRequest("http://localhost:3000/api/portal/payments/netbanking", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: tenantCookie,
          },
          body: JSON.stringify({
            occupant_id: pureOcc.id,
            invoice_ids: [seededInv.id],
            amount: 108000,
            reference_id: `HDFC${ts}`,
            bank_name: "HDFC Corporate",
          }),
        })
      );
      assert.equal(utrRes.status, 200);
      const utrJson = await utrRes.json();
      assert.equal(utrJson.status, "pending");
      assert.equal(utrJson.approval_status, "pending_owner_verification");

      const [invAfterUtr] = await db
        .select({ status: rrInvoice.status, balance_due: rrInvoice.balance_due, amount_paid: rrInvoice.amount_paid })
        .from(rrInvoice)
        .where(eq(rrInvoice.id, seededInv.id));
      assert.equal(invAfterUtr.status, "issued", "Invoice must remain issued until owner verifies UTR");
      assert.equal(Number(invAfterUtr.balance_due), 108000, "Invoice balance_due must remain unsettled on UTR upload");
      assert.equal(Number(invAfterUtr.amount_paid), 0, "amount_paid must stay 0 until owner verification");

      // D. Mismatched Origin header must fail CSRF (403)
      const csrfFailRes = await sessionContextPost(
        new NextRequest("http://localhost:3000/api/session/context", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "https://attacker.invalid",
            cookie: normCookie,
          },
          body: JSON.stringify({ workspace_url: "/dashboard/owner", role: "Property Owner" }),
        })
      );
      assert.equal(csrfFailRes.status, 403, "Cross-origin POST with valid session must fail CSRF check");

      await db.delete(rrPayment).where(eq(rrPayment.org_id, landlordOrgId)).catch(() => {});
      await db.delete(rrInvoice).where(eq(rrInvoice.id, seededInv.id)).catch(() => {});
    });

    await test("13. Admin property deletion approval requires Super Admin session, deactivates occupant, removes Tenant Dashboard, and allows reusing tenant email", async () => {
      const beforeAccess = await resolveTenantPortalAccess(pureTenantEmail);
      assert.equal(beforeAccess.isTenant, true);
      assert.equal(beforeAccess.isPureTenant, true);
      assert.equal(beforeAccess.occupants.length, 1);

      // Unauthenticated PUT /api/admin/saas must return 401
      const unauthAdmin = await adminSaasPut(
        new NextRequest("http://localhost:3000/api/admin/saas", {
          method: "PUT",
          headers: { "content-type": "application/json", origin: "http://localhost:3000" },
          body: JSON.stringify({ action: "approve_deletion", id: prop.id }),
        })
      );
      assert.equal(unauthAdmin.status, 401);

      const adminToken = signSessionToken({
        email: "admin@gmail.com",
        roleKey: "super_admin",
        isSuperAdmin: true,
      });
      const delRes = await adminSaasPut(
        new NextRequest("http://localhost:3000/api/admin/saas", {
          method: "PUT",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: `officex_auth=1; officex_session_active=1; officex_admin=1; officex_session_token=${encodeURIComponent(adminToken)}; officex_user_email=${encodeURIComponent("admin@gmail.com")}; officex_role_key=super_admin`,
          },
          body: JSON.stringify({ action: "approve_deletion", id: prop.id }),
        })
      );
      assert.equal(delRes.status, 200);
      const delJson = await delRes.json();
      assert.equal(delJson.success, true);

      const afterDeleteAccess = await resolveTenantPortalAccess(pureTenantEmail);
      assert.equal(afterDeleteAccess.isTenant, false, "Deleted property occupant must lose tenant dashboard access");
      assert.equal(afterDeleteAccess.isPureTenant, false);
      assert.equal(afterDeleteAccess.occupants.length, 0);

      // Re-use the same tenant email on a brand-new property
      const newOwnerOrgId = crypto.randomUUID();
      createdOrgIds.push(newOwnerOrgId);
      const newCtx = await ensureTenantOrgRecord(newOwnerOrgId);
      const [reusedProp] = await db
        .insert(property)
        .values({
          org_id: newOwnerOrgId,
          client_account_id: newCtx.clientAccountId,
          property_code: `PROP-REUSE-${ts}`,
          property_name: `Reuse Tower ${ts}`,
          property_type: "office",
          total_leasable_area_sqft: "12000",
        })
        .returning();
      const [reusedBld] = await db
        .insert(building)
        .values({
          org_id: newOwnerOrgId,
          client_account_id: newCtx.clientAccountId,
          property_id: reusedProp.id,
          building_code: `BLD-REUSE-${ts}`,
          building_name: "Tower B",
        })
        .returning();
      const [reusedSp] = await db
        .insert(space)
        .values({
          org_id: newOwnerOrgId,
          client_account_id: newCtx.clientAccountId,
          building_id: reusedBld.id,
          space_code: `UNIT-REUSE-${ts}`,
          space_name: "Suite 202",
          chargeable_area_sqft: "6000",
          occupancy_status: "occupied",
        })
        .returning();
      const [reusedOcc] = await db
        .insert(occupant)
        .values({
          org_id: newOwnerOrgId,
          client_account_id: newCtx.clientAccountId,
          occupant_code: `OCC-REUSE-${ts}`,
          occupant_name: "Reused Tenant Co",
          email: pureTenantEmail,
          occupant_status: "active",
        })
        .returning();
      createdOccIds.push(reusedOcc.id);

      await db.insert(contract).values({
        org_id: newOwnerOrgId,
        client_account_id: newCtx.clientAccountId,
        occupant_id: reusedOcc.id,
        space_id: reusedSp.id,
        contract_code: `CTR-REUSE-${ts}`,
        contract_type: "lease",
        billing_model: "area",
        contract_status: "active",
        approval_status: "approved",
        start_date: "2026-01-01",
        end_date: "2028-12-31",
      });

      const afterReuseAccess = await resolveTenantPortalAccess(pureTenantEmail);
      assert.equal(afterReuseAccess.isTenant, true);
      assert.equal(afterReuseAccess.isPureTenant, true);
      assert.equal(afterReuseAccess.occupants.length, 1);
      assert.equal(afterReuseAccess.occupants[0].id, reusedOcc.id);
      assert.equal(afterReuseAccess.occupants[0].property_name, `Reuse Tower ${ts}`);
    });

    console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    for (const email of createdUserEmails) {
      await db.delete(users).where(eq(users.email, email)).catch(() => {});
      if (supabaseAdmin) {
        const supa = await findSupabaseAuthUserByEmail(email);
        if (supa) await supabaseAdmin.auth.admin.deleteUser(supa.id).catch(() => {});
      }
    }
    for (const occId of createdOccIds) {
      await db.delete(contract).where(eq(contract.occupant_id, occId)).catch(() => {});
      await db.delete(occupant).where(eq(occupant.id, occId)).catch(() => {});
    }
    for (const orgId of createdOrgIds) {
      await db.delete(space).where(eq(space.org_id, orgId)).catch(() => {});
      await db.delete(building).where(eq(building.org_id, orgId)).catch(() => {});
      await db.delete(property).where(eq(property.org_id, orgId)).catch(() => {});
      await db.delete(client_account).where(eq(client_account.org_id, orgId)).catch(() => {});
      await db.delete(organization).where(eq(organization.id, orgId)).catch(() => {});
      await db.execute(sql`DELETE FROM organizations WHERE id = ${orgId}`).catch(() => {});
    }
  }
}

main().catch((err) => {
  console.error("Fatal test error:", err);
  process.exit(1);
});
