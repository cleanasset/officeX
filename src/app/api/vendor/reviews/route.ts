import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { vendorReviews } from "@/db/marketplace-schema";
import { desc, eq, ilike, or } from "drizzle-orm";
import { validateCsrf } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { getWorkOrderById } from "@/lib/rfq-store";

export const dynamic = "force-dynamic";

function clampScore(v: unknown, fallback = 5): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(5, n);
}

export async function GET(request: NextRequest) {
  try {
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    const { searchParams } = new URL(request.url);
    const vendorName = searchParams.get("vendorName")?.trim() || "";
    const scope = searchParams.get("scope")?.trim() || "";

    let reviews: any[] = [];
    const isVendorRole = ["vendor", "vendor_admin", "contractor"].includes(auth.role);

    if (vendorName) {
      reviews = await db
        .select()
        .from(vendorReviews)
        .where(ilike(vendorReviews.vendorName, `%${vendorName}%`))
        .orderBy(desc(vendorReviews.createdAt))
        .limit(100);
    } else if (isVendorRole || scope === "vendor") {
      const conds: any[] = [];
      if (auth.userEmail) {
        conds.push(eq(vendorReviews.vendorEmail, auth.userEmail.trim().toLowerCase()));
        conds.push(ilike(vendorReviews.vendorName, `%${auth.userEmail.split("@")[0]}%`));
      }
      reviews = conds.length > 0
        ? await db
            .select()
            .from(vendorReviews)
            .where(or(...conds))
            .orderBy(desc(vendorReviews.createdAt))
            .limit(100)
        : [];
    } else if (auth.isSuperAdmin) {
      reviews = await db
        .select()
        .from(vendorReviews)
        .orderBy(desc(vendorReviews.createdAt))
        .limit(100);
    } else {
      reviews = await db
        .select()
        .from(vendorReviews)
        .where(eq(vendorReviews.reviewerOrgId, auth.orgId))
        .orderBy(desc(vendorReviews.createdAt))
        .limit(100);
    }

    const total = reviews.length;
    const avgOf = (fn: (r: any) => number) =>
      total > 0 ? Math.round((reviews.reduce((s, r) => s + fn(r), 0) / total) * 100) / 100 : 0;

    const summary = {
      totalReviews: total,
      overallAvg: avgOf((r) => Number(r.overallRating || 0)),
      qualityPct: total > 0 ? Math.round((avgOf((r) => r.qualityRating) / 5) * 100) : 0,
      timelinessPct: total > 0 ? Math.round((avgOf((r) => r.timelinessRating) / 5) * 100) : 0,
      slaPct: total > 0 ? Math.round((avgOf((r) => r.slaRating) / 5) * 100) : 0,
      responsivenessPct: total > 0 ? Math.round((avgOf((r) => r.responsivenessRating) / 5) * 100) : 0,
      professionalismPct: total > 0 ? Math.round((avgOf((r) => r.professionalismRating) / 5) * 100) : 0,
      recommendPct: total > 0 ? Math.round((reviews.filter((r) => r.recommend).length / total) * 100) : 0,
    };

    return NextResponse.json({ success: true, reviews, summary });
  } catch (error) {
    console.error("Vendor reviews GET error:", error);
    return NextResponse.json({ error: "Failed to load vendor reviews." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    if (["vendor", "vendor_admin", "contractor", "occupant", "tenant", "auditor"].includes(auth.role)) {
      return NextResponse.json(
        { error: "Forbidden: Only property owners or facility managers can submit vendor ratings." },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const workOrderId = body.workOrderId ? String(body.workOrderId).trim().replace(/^#/, "") : null;
    let vendorName = String(body.vendorName || "").trim();
    let vendorEmail = body.vendorEmail ? String(body.vendorEmail).trim().toLowerCase() : null;
    let propertyName = body.propertyName ? String(body.propertyName).trim() : null;
    let rfqId = body.rfqId ? String(body.rfqId).trim() : null;

    if (workOrderId) {
      const wo = await getWorkOrderById(workOrderId, {
        orgId: auth.orgId,
        isSuperAdmin: auth.isSuperAdmin,
        role: auth.role,
      });
      if (!wo) {
        return NextResponse.json({ error: "Work order not found or access denied." }, { status: 404 });
      }
      if (!vendorName) vendorName = wo.vendor;
      if (!vendorEmail && wo.vendorEmail) vendorEmail = wo.vendorEmail;
      if (!propertyName) propertyName = wo.property;
      if (!rfqId && wo.rfqId) rfqId = wo.rfqId;
    }

    if (!vendorName) {
      return NextResponse.json({ error: "vendorName is required." }, { status: 400 });
    }

    const qualityRating = clampScore(body.qualityRating);
    const timelinessRating = clampScore(body.timelinessRating);
    const slaRating = clampScore(body.slaRating);
    const responsivenessRating = clampScore(body.responsivenessRating);
    const professionalismRating = clampScore(body.professionalismRating);
    const overall =
      (qualityRating + timelinessRating + slaRating + responsivenessRating + professionalismRating) / 5;

    const [created] = await db
      .insert(vendorReviews)
      .values({
        workOrderId,
        rfqId,
        vendorName,
        vendorEmail,
        reviewerEmail: auth.userEmail || "owner@officex.in",
        reviewerOrgId: auth.orgId,
        propertyName,
        overallRating: overall.toFixed(2),
        qualityRating,
        timelinessRating,
        slaRating,
        responsivenessRating,
        professionalismRating,
        comment: body.comment ? String(body.comment).trim() : null,
        recommend: body.recommend !== false,
        rehire: body.rehire !== false,
      })
      .returning();

    return NextResponse.json({ success: true, review: created }, { status: 201 });
  } catch (error) {
    console.error("Vendor reviews POST error:", error);
    return NextResponse.json({ error: "Failed to submit vendor rating." }, { status: 500 });
  }
}
