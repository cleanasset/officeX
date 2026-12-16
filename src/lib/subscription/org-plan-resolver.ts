import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { organizationMemberships, users } from "@/db/schema";
import { getDeterministicOrgId } from "@/lib/rent-roll/ensure-org";
import { supabase } from "@/lib/supabase";
import { isAllInOneSuitePlan } from "./suite-plan-match";

export { isAllInOneSuitePlan };

export interface ResolvedOrgSuitePlan {
  source: "user_subscriptions" | "system_kv_store";
  email: string;
  planId: string;
  planName: string;
  endsAt: string | null;
  couponCode: string | null;
  subscribedSqft: number | null;
  isAllInOne: boolean;
}

/**
 * Resolves active, unexpired suite/module plans stored in `user_subscriptions` and
 * `system_kv_store` (`officex_user_subscriptions`) for the verified owner/members of `orgId`.
 * Keeps `/api/ops/ppm/*`, `/api/ops/helpdesk/*`, and `/api/vc/*` aligned with `/api/subscription/status`.
 */
export async function resolveOrgSuiteSubscriptions(
  orgId: string,
  callerEmail?: string | null
): Promise<ResolvedOrgSuitePlan[]> {
  if (!orgId) return [];

  const candidateEmails = new Set<string>();
  const cleanCaller = String(callerEmail || "").toLowerCase().trim();
  if (cleanCaller && getDeterministicOrgId(cleanCaller) === orgId) {
    candidateEmails.add(cleanCaller);
  }

  try {
    const memberRows = await db
      .select({ email: users.email })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(organizationMemberships.status, "active")
        )
      );
    for (const row of memberRows) {
      const e = String(row.email || "").toLowerCase().trim();
      if (e) candidateEmails.add(e);
    }
  } catch {
    // Non-blocking: fall back to deterministic org / KV lookup
  }

  const results: ResolvedOrgSuitePlan[] = [];
  const nowMs = Date.now();

  // 1. Check `system_kv_store` first — it also lets us match any email whose deterministic orgId === orgId
  try {
    const { data: kvData } = await supabase
      .from("system_kv_store")
      .select("data")
      .eq("key", "officex_user_subscriptions")
      .maybeSingle();

    const subsMap = (kvData?.data as Record<string, any>) || {};
    for (const [rawEmail, userSub] of Object.entries(subsMap)) {
      const email = String(rawEmail || "").toLowerCase().trim();
      if (!email) continue;
      if (!candidateEmails.has(email) && getDeterministicOrgId(email) !== orgId) {
        continue;
      }
      candidateEmails.add(email);
      if (!userSub || userSub.status !== "active") continue;

      const endsAtStr = userSub.endsAt || userSub.ends_at || null;
      const endsAtMs = endsAtStr ? new Date(endsAtStr).getTime() : nowMs + 30 * 86400000;
      if (Number.isFinite(endsAtMs) && endsAtMs <= nowMs) continue;

      const planId = String(userSub.plan || "commercial-suite");
      const planName = String(userSub.plan_name || "OfficeX Commercial Suite");
      results.push({
        source: "system_kv_store",
        email,
        planId,
        planName,
        endsAt: endsAtStr ? new Date(endsAtMs).toISOString() : null,
        couponCode: userSub.coupon ? String(userSub.coupon) : null,
        subscribedSqft: Number(userSub.subscribed_sqft || 0) || null,
        isAllInOne: isAllInOneSuitePlan(planId) || isAllInOneSuitePlan(planName),
      });
    }
  } catch {
    // Non-blocking
  }

  // 2. Check PostgreSQL/Supabase `user_subscriptions` table for candidate emails (or deterministic org match)
  const emailList = Array.from(candidateEmails);
  try {
    const nowIso = new Date(nowMs).toISOString();
    const query = supabase
      .from("user_subscriptions")
      .select("email, plan_id, plan_name, ends_at, coupon_code, metadata, status")
      .eq("status", "active")
      .gt("ends_at", nowIso);

    const { data: dbSubs, error } =
      emailList.length > 0 ? await query.in("email", emailList) : await query.limit(200);

    if (!error && Array.isArray(dbSubs)) {
      for (const sub of dbSubs) {
        const email = String(sub.email || "").toLowerCase().trim();
        if (!email) continue;
        if (emailList.length > 0 ? !candidateEmails.has(email) : getDeterministicOrgId(email) !== orgId) {
          continue;
        }
        const planId = String(sub.plan_id || "commercial-suite");
        const planName = String(sub.plan_name || "OfficeX Commercial Suite");
        results.push({
          source: "user_subscriptions",
          email,
          planId,
          planName,
          endsAt: sub.ends_at ? new Date(sub.ends_at).toISOString() : null,
          couponCode: sub.coupon_code ? String(sub.coupon_code) : null,
          subscribedSqft: Number(sub.metadata?.subscribed_sqft || 0) || null,
          isAllInOne: isAllInOneSuitePlan(planId) || isAllInOneSuitePlan(planName),
        });
      }
    }
  } catch {
    // Non-blocking
  }

  return results;
}
