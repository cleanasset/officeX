import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { entitlements } from "@/db/schema";
import { vcSubscriptions } from "@/db/visitor-compliance-schema";
import { ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";
import { incrementAdminCouponUsage } from "@/lib/subscription-billing";
import { getOrgVcSettings, upsertOrgVcSettings } from "@/lib/vc-visitor-helpers";
import { recordHelpdeskAuditLog } from "./helpdesk-engine";

export async function activateHelpdeskSubscription(params: {
  orgId: string;
  clientAccountId?: string;
  actorEmail?: string | null;
  orgName: string;
  billingCycle: "monthly" | "annual";
  propertyCount: number;
  amountInr: number;
  discountAmountInr: number;
  currency?: string;
  couponCode?: string;
  razorpayOrderId: string;
  razorpayPaymentId?: string;
  razorpaySignature?: string;
}) {
  await ensureTenantOrgRecord(
    params.orgId,
    params.clientAccountId,
    params.actorEmail || undefined
  );

  const startsAt = new Date();
  const endsAt = new Date();
  endsAt.setMonth(endsAt.getMonth() + (params.billingCycle === "annual" ? 12 : 1));
  const planLabel = `Tenant Helpdesk & Rooms (${params.propertyCount} ${
    params.propertyCount === 1 ? "Building" : "Buildings"
  })`;

  const [subscription] = await db
    .insert(vcSubscriptions)
    .values({
      orgId: params.orgId,
      orgName: params.orgName || "Commercial Enterprise",
      planName: planLabel,
      billingCycle: params.billingCycle,
      amount: params.amountInr.toFixed(2),
      currency: params.currency || "INR",
      couponCode: params.couponCode || null,
      discountAmount: params.discountAmountInr.toFixed(2),
      razorpayOrderId: params.razorpayOrderId,
      razorpayPaymentId: params.razorpayPaymentId || null,
      razorpaySignature: params.razorpaySignature || null,
      status: "active",
      startsAt,
      endsAt,
    })
    .returning();

  const existingEnt = await db
    .select({ id: entitlements.id })
    .from(entitlements)
    .where(and(eq(entitlements.orgId, params.orgId), eq(entitlements.productCode, "HELPDESK")))
    .limit(1);

  if (existingEnt.length > 0) {
    await db
      .update(entitlements)
      .set({
        edition: "standalone",
        status: "active",
        validUntil: endsAt,
        updatedAt: new Date(),
      })
      .where(eq(entitlements.id, existingEnt[0].id));
  } else {
    await db.insert(entitlements).values({
      orgId: params.orgId,
      productCode: "HELPDESK",
      edition: "standalone",
      status: "active",
      validUntil: endsAt,
      addons: [],
    });
  }

  const curSettings = await getOrgVcSettings(params.orgId);
  const prevLicensed = Number(
    (curSettings.approvalRules as any)?.helpdesk_licensed_building_count || 0
  );
  await upsertOrgVcSettings(params.orgId, {
    approvalRules: {
      ...curSettings.approvalRules,
      helpdesk_licensed_building_count: Math.max(prevLicensed, params.propertyCount),
    } as any,
  });

  if (params.couponCode) {
    await incrementAdminCouponUsage(params.couponCode);
  }

  await recordHelpdeskAuditLog({
    orgId: params.orgId,
    actorEmail: params.actorEmail,
    action: `Activated Tenant Helpdesk & Rooms (${params.propertyCount} building(s))`,
  });

  return { subscription, endsAt };
}
