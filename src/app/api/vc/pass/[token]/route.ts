import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { vcAccessPasses, vcVisitors, vcVisits } from "@/db/visitor-compliance-schema";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

// GET /api/vc/pass/[token] — Zero-login Digital Pass lookup strictly by exact cryptographic qrToken
export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params;
    const cleanToken = String(token || "").trim();
    if (!cleanToken || cleanToken.length < 8) {
      return NextResponse.json(
        { success: false, message: "Invalid pass token" },
        { status: 400 }
      );
    }

    const rows = await db
      .select({
        passNumber: vcAccessPasses.passNumber,
        qrToken: vcAccessPasses.qrToken,
        passStatus: vcAccessPasses.status,
        validFrom: vcAccessPasses.validFrom,
        validTo: vcAccessPasses.validTo,
        visitorName: vcVisitors.name,
        company: vcVisitors.company,
        visitorType: vcVisitors.visitorType,
        propertyName: vcVisits.propertyName,
        hostName: vcVisits.hostName,
        floor: vcVisits.floor,
        zoneId: vcVisits.zoneId,
        purpose: vcVisits.purpose,
        visitStart: vcVisits.visitStart,
        visitEnd: vcVisits.visitEnd,
        visitStatus: vcVisits.status,
        approvalStatus: vcVisits.approvalStatus,
      })
      .from(vcAccessPasses)
      .innerJoin(vcVisits, eq(vcAccessPasses.visitId, vcVisits.id))
      .innerJoin(vcVisitors, eq(vcVisits.visitorId, vcVisitors.id))
      .where(eq(vcAccessPasses.qrToken, cleanToken))
      .limit(1);

    if (rows.length === 0) {
      return NextResponse.json(
        { success: false, message: "Digital visitor pass not found or revoked" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      data: rows[0],
    });
  } catch (err: any) {
    console.error("Public pass lookup error:", err);
    return NextResponse.json(
      { success: false, message: "Failed to load visitor pass" },
      { status: 500 }
    );
  }
}
