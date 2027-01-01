import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { entitlements, organizationMemberships, users } from "@/db/schema";
import { supabase } from "@/lib/supabase";
import type { RentRollAuthContext } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";

const NON_BLOCKING_ADMIN_ROLES = new Set(["super_admin"]);

/**
 * Server-side subscription gate for Rent Roll billing & financial report APIs.
 * Supports:
 * - Super Admin bypass
 * - Active unexpired `entitlements` row on the caller's org OR delegated owner org
 * - Active unexpired `user_subscriptions` row (including perpetual 2099-12-31 capacity plans)
 *   for the caller OR any owner of the caller's authorized org(s)
 */
export async function checkActiveRentRollSubscription(
  auth: RentRollAuthContext
): Promise<{ active: boolean; reason?: string }> {
  if (auth.isSuperAdmin || (auth.role && NON_BLOCKING_ADMIN_ROLES.has(auth.role))) {
    return { active: true };
  }

  const scope = await resolveWorkspaceDelegationScope(auth);
  const orgIds = Array.from(new Set([auth.orgId, ...scope.authorizedOrgIds].filter(Boolean)));
  const now = new Date();
  const nowIso = now.toISOString();

  // 1. Check Drizzle `entitlements` table across authorized orgs
  if (orgIds.length > 0) {
    try {
      const ents = await db
        .select({
          status: entitlements.status,
          validUntil: entitlements.validUntil,
        })
        .from(entitlements)
        .where(and(inArray(entitlements.orgId, orgIds), eq(entitlements.status, "active")));
      if (ents.some((e) => !e.validUntil || new Date(e.validUntil).getTime() > now.getTime())) {
        return { active: true };
      }
    } catch (err) {
      console.warn("[subscription-guard] entitlements lookup warning:", err);
    }
  }

  // 2. Gather caller email + owner emails of authorized orgs (so invited PM/Auditor/Finance inherit owner subscription)
  const emailsToCheck = new Set<string>();
  if (auth.userEmail) emailsToCheck.add(auth.userEmail.toLowerCase().trim());

  if (orgIds.length > 0) {
    try {
      const ownerRows = await db
        .select({ email: users.email })
        .from(organizationMemberships)
        .innerJoin(users, eq(organizationMemberships.userId, users.id))
        .where(
          and(
            inArray(organizationMemberships.organizationId, orgIds),
            inArray(organizationMemberships.role, ["owner", "org_admin", "owner_principal"]),
            eq(organizationMemberships.status, "active")
          )
        );
      for (const r of ownerRows) {
        if (r.email) emailsToCheck.add(r.email.toLowerCase().trim());
      }
    } catch (err) {
      console.warn("[subscription-guard] owner email lookup warning:", err);
    }
  }

  if (emailsToCheck.size > 0) {
    try {
      const { data, error } = await supabase
        .from("user_subscriptions")
        .select("id")
        .eq("status", "active")
        .gt("ends_at", nowIso)
        .in("email", Array.from(emailsToCheck))
        .limit(1);
      if (!error && Array.isArray(data) && data.length > 0) {
        return { active: true };
      }
    } catch (err) {
      console.warn("[subscription-guard] user_subscriptions lookup warning:", err);
    }
  }

  return {
    active: false,
    reason: "Active OfficeX Rent Roll subscription required. Please unlock your plan at /operate/subscription.",
  };
}

export async function requireActiveRentRollSubscription(
  auth: RentRollAuthContext
): Promise<NextResponse | null> {
  const res = await checkActiveRentRollSubscription(auth);
  if (res.active) return null;
  return NextResponse.json(
    {
      error: "SUBSCRIPTION_REQUIRED",
      message: res.reason || "Active OfficeX Rent Roll subscription required.",
    },
    { status: 402 }
  );
}
