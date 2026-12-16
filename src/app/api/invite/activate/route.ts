import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { occupant, contract, space, building, property } from "@/db/rent-roll-schema";
import { validateCsrf } from "@/lib/csrf";
import { checkRateLimit } from "@/lib/rate-limiter";
import {
  hashPassword,
  isSentinelPasswordHash,
  validatePasswordStrength,
  verifyPassword,
} from "@/lib/password-utils";
import {
  applyAuthenticatedSessionCookies,
  buildWorkspaceMemberships,
  findSupabaseAuthUserByEmail,
  formatRoleLabel,
  mapInvitedRoleToPgEnum,
  roleKeyForPgRole,
  verifyConfiguredMasterAdminPassword,
} from "@/lib/auth-server";
import {
  parseDelegationInviteToken,
  parseTenantInviteToken,
  isOwnerSubscriptionActiveServer,
} from "@/lib/rent-roll/invite-token";
import {
  markDelegatedManagerActiveByEmail,
  resolveWorkspaceDelegationScopeByEmail,
} from "@/lib/rent-roll/delegation-access";
import { createEphemeralSupabaseClient, supabaseAdmin } from "@/lib/supabase";
import { and, desc, eq, ne, sql } from "drizzle-orm";

export const revalidate = 0;

/**
 * Option B Account Activation endpoint for /invite.
 * Requires the invited user to either create a real password, authenticate their
 * existing OfficeX password, or authenticate via verified Google OAuth JWT.
 */
export async function POST(req: NextRequest) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }

    const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "127.0.0.1";
    const rl = checkRateLimit(`invite_activate_ip_${ip}`, 20, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many activation attempts. Please wait ${rl.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const token = String(body.token || "").trim();
    const roleInput = String(body.role || "tenant").trim().toLowerCase();
    const authMode = String(body.authMode || "create_password").trim();
    const password = String(body.password || "");
    const rawEmail = String(body.email || "").trim().toLowerCase();
    const rawName = String(body.name || "").trim();

    let isTenant = roleInput === "tenant" || roleInput === "occupant";
    let occRecord: typeof occupant.$inferSelect | null = null;
    let ownerSubscribed = false;
    let propertyName = String(body.propertyName || "").trim();

    if (token && !token.startsWith("inv_")) {
      const parsed = parseTenantInviteToken(token);
      if (!parsed) {
        return NextResponse.json(
          { error: "Invalid or expired invitation token." },
          { status: 400 }
        );
      }

      isTenant = true;
      const [occ] = await db
        .select()
        .from(occupant)
        .where(and(eq(occupant.id, parsed.occupantId), sql`${occupant.deleted_at} IS NULL`))
        .limit(1);

      if (!occ || occ.occupant_status === "inactive") {
        return NextResponse.json(
          { error: "This tenant invitation is no longer active." },
          { status: 404 }
        );
      }

      occRecord = occ;
      const liveSub = await isOwnerSubscriptionActiveServer(req, occ.org_id);
      ownerSubscribed = Boolean(parsed.ownerSubscribed || liveSub);
      if (!ownerSubscribed) {
        return NextResponse.json(
          { error: "Property owner subscription is inactive." },
          { status: 403 }
        );
      }

      if (!propertyName) {
        const [propRow] = await db
          .select({ property_name: property.property_name })
          .from(contract)
          .leftJoin(space, eq(contract.space_id, space.id))
          .leftJoin(building, eq(space.building_id, building.id))
          .leftJoin(property, eq(building.property_id, property.id))
          .where(
            and(
              eq(contract.occupant_id, occ.id),
              sql`${contract.deleted_at} IS NULL`,
              ne(contract.contract_status, "terminated")
            )
          )
          .orderBy(desc(contract.created_at))
          .limit(1);
        propertyName = propRow?.property_name || "";
      }
    } else if (body.occupant_id) {
      return NextResponse.json(
        { error: "A valid signed tenant invitation token is required to activate portal access." },
        { status: 403 }
      );
    }

    const invitedEmail = (occRecord?.email || "").trim().toLowerCase();
    const targetEmail =
      invitedEmail &&
      invitedEmail.includes("@") &&
      !invitedEmail.endsWith("@officex.pro") &&
      invitedEmail !== "tenant-portal@occupant.local"
        ? invitedEmail
        : rawEmail;

    if (
      !targetEmail ||
      !targetEmail.includes("@") ||
      targetEmail.endsWith("@officex.pro") ||
      targetEmail === "tenant-portal@occupant.local" ||
      targetEmail === "operations@management.com"
    ) {
      return NextResponse.json(
        { error: "A valid personal or work email address is required to activate your account." },
        { status: 400 }
      );
    }

    if (invitedEmail && rawEmail && invitedEmail !== rawEmail) {
      return NextResponse.json(
        { error: `This invitation is issued strictly for ${invitedEmail}.` },
        { status: 403 }
      );
    }

    const emailRl = checkRateLimit(`invite_activate_email_${targetEmail}`, 10, 60);
    if (!emailRl.allowed) {
      return NextResponse.json(
        { error: `Too many attempts for this email. Please wait ${emailRl.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }

    let verifiedRoleInput = roleInput;
    if (isTenant) {
      if (!occRecord) {
        return NextResponse.json(
          { error: "A valid signed tenant invitation token is required to activate portal access." },
          { status: 403 }
        );
      }
    } else {
      const parsedDelegToken = parseDelegationInviteToken(token);
      if (parsedDelegToken) {
        if (parsedDelegToken.email !== targetEmail) {
          return NextResponse.json(
            { error: `This invitation is issued strictly for ${parsedDelegToken.email}.` },
            { status: 403 }
          );
        }
        verifiedRoleInput = parsedDelegToken.role;
      } else {
        const preScope = await resolveWorkspaceDelegationScopeByEmail({
          email: targetEmail,
          isSuperAdmin: false,
          role: roleInput,
        });
        if (!preScope.hasDelegatedAccess) {
          return NextResponse.json(
            { error: "A valid property invitation token or assigned delegation is required to activate." },
            { status: 403 }
          );
        }
      }
    }

    const fullName = (
      rawName ||
      occRecord?.occupant_name ||
      targetEmail.split("@")[0] ||
      "Authorized Member"
    )
      .trim()
      .slice(0, 100);

    const [existingDbUser] = await db
      .select()
      .from(users)
      .where(eq(users.email, targetEmail))
      .limit(1);

    const supaExisting = await findSupabaseAuthUserByEmail(targetEmail);
    const supaProviders: string[] = supaExisting
      ? supaExisting.app_metadata?.providers ||
        (supaExisting.app_metadata?.provider ? [supaExisting.app_metadata.provider] : [])
      : [];
    const supaIdentities = supaExisting?.identities || [];
    const supaHasEmailPassword =
      supaProviders.includes("email") || supaIdentities.some((id: { provider?: string }) => id.provider === "email");
    const dbHasBcryptPassword = Boolean(
      existingDbUser?.passwordHash && !isSentinelPasswordHash(existingDbUser.passwordHash)
    );
    const alreadyHasPassword = dbHasBcryptPassword || supaHasEmailPassword;

    let effectiveUserId = existingDbUser?.id || supaExisting?.id || "";
    const invitedPgRole = mapInvitedRoleToPgEnum(verifiedRoleInput);
    const targetPgRole: NonNullable<(typeof users.$inferInsert)["role"]> =
      existingDbUser?.role && existingDbUser.role !== "tenant_admin" && isTenant
        ? existingDbUser.role
        : invitedPgRole;

    if (authMode === "google_oauth") {
      const authHeader = req.headers.get("authorization") || "";
      const accessToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : String(body.accessToken || "").trim();
      if (!accessToken) {
        return NextResponse.json(
          { error: "Verified Google OAuth session token is required." },
          { status: 401 }
        );
      }
      const { data: userRes, error: jwtErr } = await createEphemeralSupabaseClient().auth.getUser(accessToken);
      const verifiedEmail = userRes?.user?.email?.trim().toLowerCase() || "";
      if (jwtErr || !verifiedEmail) {
        return NextResponse.json(
          { error: "Google authentication could not be verified. Please retry." },
          { status: 401 }
        );
      }
      if (verifiedEmail !== targetEmail) {
        return NextResponse.json(
          { error: `Signed-in Google account (${verifiedEmail}) does not match invited email (${targetEmail}).` },
          { status: 403 }
        );
      }

      if (existingDbUser) {
        await db
          .update(users)
          .set({
            fullName: existingDbUser.fullName || fullName,
            role: existingDbUser.role || targetPgRole,
            passwordHash: isSentinelPasswordHash(existingDbUser.passwordHash)
              ? "GOOGLE_OAUTH_MANAGED"
              : existingDbUser.passwordHash,
            updatedAt: new Date(),
          })
          .where(eq(users.id, existingDbUser.id));
        effectiveUserId = existingDbUser.id;
      } else {
        const [inserted] = await db
          .insert(users)
          .values({
            id: userRes.user.id,
            email: targetEmail,
            fullName,
            passwordHash: "GOOGLE_OAUTH_MANAGED",
            role: targetPgRole,
          })
          .returning();
        effectiveUserId = inserted.id;
      }
    } else if (authMode === "verify_existing_password") {
      if (!password) {
        return NextResponse.json(
          { error: "Enter your existing OfficeX password to link this invitation." },
          { status: 400 }
        );
      }

      let verified = false;
      if (verifyConfiguredMasterAdminPassword(targetEmail, password)) {
        verified = true;
      }
      if (!verified && existingDbUser && dbHasBcryptPassword) {
        verified = await verifyPassword(password, existingDbUser.passwordHash);
      }
      if (!verified) {
        try {
          const { data: supaAuth, error: supaErr } = await createEphemeralSupabaseClient().auth.signInWithPassword({
            email: targetEmail,
            password,
          });
          if (supaAuth?.user && !supaErr) {
            verified = true;
            effectiveUserId = supaAuth.user.id;
          }
        } catch {}
      }

      if (!verified) {
        return NextResponse.json(
          { error: "Incorrect password for this account. Please retry or use Forgot Password on Sign In." },
          { status: 401 }
        );
      }
    } else {
      // authMode === "create_password"
      if (alreadyHasPassword) {
        return NextResponse.json(
          {
            error: "An OfficeX password already exists for this email. Please enter your existing password to link this portal.",
            requires_existing_password: true,
          },
          { status: 409 }
        );
      }

      const strength = validatePasswordStrength(password);
      if (!strength.valid) {
        return NextResponse.json({ error: strength.message }, { status: 400 });
      }

      const hashed = await hashPassword(password);

      // Provision/update Supabase Auth credential if admin client is available
      if (supabaseAdmin) {
        try {
          if (supaExisting) {
            await supabaseAdmin.auth.admin.updateUserById(supaExisting.id, {
              password,
              email_confirm: true,
              user_metadata: {
                ...(supaExisting.user_metadata || {}),
                full_name: fullName,
                role: targetPgRole,
              },
            });
            effectiveUserId = supaExisting.id;
          } else {
            const { data: created } = await supabaseAdmin.auth.admin.createUser({
              email: targetEmail,
              password,
              email_confirm: true,
              user_metadata: {
                full_name: fullName,
                role: targetPgRole,
              },
            });
            if (created?.user?.id) effectiveUserId = created.user.id;
          }
        } catch (supaErr) {
          console.warn("[INVITE_ACTIVATE] Supabase sync notice:", supaErr);
        }
      }

      if (existingDbUser) {
        await db
          .update(users)
          .set({
            fullName: existingDbUser.fullName && existingDbUser.passwordHash !== "INVITED_DELEGATION"
              ? existingDbUser.fullName
              : fullName,
            passwordHash: hashed,
            role: targetPgRole,
            updatedAt: new Date(),
          })
          .where(eq(users.id, existingDbUser.id));
        effectiveUserId = existingDbUser.id;
      } else {
        const [inserted] = await db
          .insert(users)
          .values({
            ...(effectiveUserId ? { id: effectiveUserId } : {}),
            email: targetEmail,
            fullName,
            passwordHash: hashed,
            role: targetPgRole,
          })
          .returning();
        effectiveUserId = inserted.id;
      }
    }

    // Bind email onto occupant if occupant email was blank and record activation timestamp
    if (occRecord) {
      let existingMeta: Record<string, unknown> = {};
      if (occRecord.source_row_id && occRecord.source_row_id.startsWith("{")) {
        try {
          existingMeta = JSON.parse(occRecord.source_row_id);
        } catch {}
      }
      const nextMeta = {
        ...existingMeta,
        invite_activated_at: existingMeta.invite_activated_at || new Date().toISOString(),
        invite_activated_email: targetEmail,
      };
      await db
        .update(occupant)
        .set({
          ...(!occRecord.email ? { email: targetEmail } : {}),
          source_row_id: JSON.stringify(nextMeta),
          updated_at: new Date(),
        })
        .where(eq(occupant.id, occRecord.id))
        .catch(() => {});
    }

    // Mark delegated property manager status as active upon manager activation
    if (!isTenant && targetEmail) {
      await markDelegatedManagerActiveByEmail(targetEmail);
    }

    const userRoleLabel = isTenant ? "Tenant Occupant" : formatRoleLabel(targetPgRole);
    const resolvedWorkspaces = await buildWorkspaceMemberships({
      email: targetEmail,
      userId: effectiveUserId || targetEmail,
      userRole: userRoleLabel,
      isSuperAdmin: false,
    });
    const delegationScope = !isTenant
      ? await resolveWorkspaceDelegationScopeByEmail({
          email: targetEmail,
          isSuperAdmin: false,
          role: roleKeyForPgRole(targetPgRole),
        })
      : null;
    const primaryDelegation = delegationScope?.delegatedProperties[0] || null;

    const nonTenantRedirectMap: Record<string, string> = {
      facility_manager: "/dashboard/fm",
      broker: "/dashboard/leasing",
      vendor_admin: "/fm-marketplace",
      auditor: "/reporting/mis",
      owner: "/dashboard/owner",
      property_manager: "/dashboard/pm",
    };
    const redirectUrl = isTenant
      ? `/portal${occRecord?.id ? `?occupant_id=${encodeURIComponent(occRecord.id)}${propertyName ? `&prop=${encodeURIComponent(propertyName)}` : ""}` : ""}`
      : nonTenantRedirectMap[targetPgRole] || "/dashboard/pm";

    const resolvedRoleKey = isTenant ? "tenant" : roleKeyForPgRole(targetPgRole);

    const response = NextResponse.json({
      success: true,
      user: {
        id: effectiveUserId,
        email: targetEmail,
        name: fullName,
        role: isTenant ? "Tenant Occupant" : userRoleLabel,
        role_key: resolvedRoleKey,
      },
      role_key: resolvedRoleKey,
      occupant_id: occRecord?.id || null,
      primary_org_id: primaryDelegation?.ownerOrgId || null,
      delegated_property_name: primaryDelegation?.propertyName || null,
      delegated_properties: delegationScope?.delegatedProperties || [],
      redirect_url: redirectUrl,
      memberships: resolvedWorkspaces.memberships,
      tenant_access: resolvedWorkspaces.tenantAccess,
    });

    applyAuthenticatedSessionCookies(response, {
      email: targetEmail,
      userRole: isTenant ? "Tenant Occupant" : userRoleLabel,
      roleKey: isTenant ? "tenant" : roleKeyForPgRole(targetPgRole),
      isSuperAdmin: false,
      occupantId: occRecord?.id || null,
    });

    return response;
  } catch (err: unknown) {
    console.error("POST /api/invite/activate error:", err);
    const message = err instanceof Error ? err.message : "Failed to activate workspace invitation.";
    return NextResponse.json(
      { error: message },
      { status: 500 }
    );
  }
}
