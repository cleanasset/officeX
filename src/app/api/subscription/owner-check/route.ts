import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { db } from "@/db";
import { entitlements } from "@/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    if (!isAuthenticated(request)) {
      return NextResponse.json(
        { owner_subscribed: false, error: "Authentication required" },
        { status: 401 }
      );
    }

    const auth = getAuthContext(request);
    if (auth.isSuperAdmin) {
      return NextResponse.json({ owner_subscribed: true, plan: "reit-mega" });
    }

    const scope = await resolveWorkspaceDelegationScope(auth);
    const orgIdsToCheck = Array.from(
      new Set([auth.orgId, ...scope.authorizedOrgIds].filter(Boolean))
    );

    if (orgIdsToCheck.length > 0) {
      try {
        const now = new Date();
        const activeEnts = await db
          .select({ productCode: entitlements.productCode, edition: entitlements.edition, validUntil: entitlements.validUntil })
          .from(entitlements)
          .where(and(inArray(entitlements.orgId, orgIdsToCheck), eq(entitlements.status, "active")));

        const live = activeEnts.find((e) => !e.validUntil || new Date(e.validUntil).getTime() > now.getTime());
        if (live) {
          return NextResponse.json({
            owner_subscribed: true,
            plan: live.edition || live.productCode || "active",
          });
        }
      } catch {}
    }

    // Strictly scoped to verified authenticated caller email (or delegated owner email)
    const emailsToCheck = new Set<string>();
    if (auth.userEmail) emailsToCheck.add(auth.userEmail.toLowerCase().trim());

    if (emailsToCheck.size > 0) {
      try {
        const nowIso = new Date().toISOString();
        const { data, error } = await supabase
          .from("user_subscriptions")
          .select("id, email, status, plan_id")
          .eq("status", "active")
          .gt("ends_at", nowIso)
          .in("email", Array.from(emailsToCheck))
          .limit(1);

        if (!error && data && data.length > 0) {
          return NextResponse.json({
            owner_subscribed: true,
            plan: data[0].plan_id || "active",
          });
        }
      } catch {}
    }

    return NextResponse.json({
      owner_subscribed: false,
      message: "Rent roll is not yet subscribed by the property owner",
    });
  } catch (error: any) {
    return NextResponse.json(
      { owner_subscribed: false, error: error.message },
      { status: 500 }
    );
  }
}
