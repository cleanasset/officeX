import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { documents, kycCases, organizations, vendorProfiles } from "@/db/schema";
import { vendorApplications } from "@/db/marketplace-schema";
import { desc, eq, or } from "drizzle-orm";
import { validateCsrf } from "@/lib/csrf";
import { checkRateLimit, getClientIp } from "@/lib/rate-limiter";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveMarketplaceDbUserId } from "@/lib/marketplace-auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);

    if (auth.isSuperAdmin) {
      const applications = await db
        .select()
        .from(vendorApplications)
        .orderBy(desc(vendorApplications.createdAt))
        .limit(100);
      return NextResponse.json({ success: true, applications });
    }

    const dbUserId = await resolveMarketplaceDbUserId(auth);
    const conds: any[] = [];
    if (dbUserId) conds.push(eq(vendorApplications.userId, dbUserId));
    if (auth.userEmail) conds.push(eq(vendorApplications.email, auth.userEmail.trim().toLowerCase()));
    if (conds.length === 0) {
      return NextResponse.json({ success: true, applications: [], application: null });
    }

    const applications = await db
      .select()
      .from(vendorApplications)
      .where(conds.length === 1 ? conds[0] : or(...conds))
      .orderBy(desc(vendorApplications.createdAt))
      .limit(20);

    return NextResponse.json({
      success: true,
      applications,
      application: applications[0] || null,
    });
  } catch (error) {
    console.error("Vendor register GET error:", error);
    return NextResponse.json({ error: "Failed to fetch vendor application." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    const rl = checkRateLimit(`vendor_reg_${getClientIp(request)}`, 10, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many vendor registration requests. Wait ${rl.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }

    if (!isAuthenticated(request)) {
      return NextResponse.json(
        { error: "Authentication required. Please sign in to register as a Vendor." },
        { status: 401 }
      );
    }
    const auth = getAuthContext(request);
    const body = await request.json().catch(() => ({}));
    const companyName = String(body.companyName || body.name || "").trim();
    const businessType = String(body.businessType || body.bizType || "Private Limited").trim();
    const contactPerson = String(body.contactPerson || body.contact || "").trim();
    const verifiedEmail = auth.userEmail ? auth.userEmail.trim().toLowerCase() : "";
    const rawEmail = String(body.email || "").trim().toLowerCase();
    const email = auth.isSuperAdmin ? (rawEmail || verifiedEmail) : (verifiedEmail || rawEmail);
    const phone = body.phone ? String(body.phone).trim() : null;
    const description = body.description || body.desc ? String(body.description || body.desc).trim() : null;
    const gstin = body.gstin ? String(body.gstin).trim().toUpperCase() : null;
    const pan = body.pan ? String(body.pan).trim().toUpperCase() : null;

    if (!companyName || !contactPerson || !email || !email.includes("@")) {
      return NextResponse.json(
        { error: "companyName, contactPerson, and a valid email address are required." },
        { status: 400 }
      );
    }

    const categories: string[] = Array.isArray(body.categories) && body.categories.length > 0
      ? body.categories.map((c: unknown) => String(c).trim()).filter(Boolean)
      : body.category
      ? [String(body.category).trim()]
      : ["MEP & HVAC"];

    const citiesServed: string[] = Array.isArray(body.citiesServed) && body.citiesServed.length > 0
      ? body.citiesServed.map((c: unknown) => String(c).trim()).filter(Boolean)
      : body.city
      ? [String(body.city).trim()]
      : ["Delhi NCR"];

    const yearsInBusiness = Math.max(0, Math.round(Number(body.yearsInBusiness) || 0));
    const employeeCount = Math.max(0, Math.round(Number(body.employeeCount) || 0));
    const bankAccountLast4 = body.bankAccountLast4 ? String(body.bankAccountLast4).trim().slice(-4) : null;
    const bankIfsc = body.bankIfsc ? String(body.bankIfsc).trim().toUpperCase() : null;
    const docUrls = Array.isArray(body.docUrls) ? body.docUrls : [];

    const dbUserId = await resolveMarketplaceDbUserId(auth);

    const [existingApp] = await db
      .select()
      .from(vendorApplications)
      .where(eq(vendorApplications.email, email))
      .limit(1);

    if (existingApp) {
      const nextStatus = existingApp.kycStatus === "rejected" ? "resubmitted" : existingApp.kycStatus;
      const [updated] = await db
        .update(vendorApplications)
        .set({
          userId: dbUserId || existingApp.userId,
          companyName,
          businessType,
          contactPerson,
          phone: phone ?? existingApp.phone,
          description: description ?? existingApp.description,
          gstin: gstin ?? existingApp.gstin,
          pan: pan ?? existingApp.pan,
          categories,
          citiesServed,
          yearsInBusiness,
          employeeCount,
          bankAccountLast4: bankAccountLast4 ?? existingApp.bankAccountLast4,
          bankIfsc: bankIfsc ?? existingApp.bankIfsc,
          docUrls: docUrls.length > 0 ? docUrls : existingApp.docUrls,
          kycStatus: nextStatus === "approved" ? "approved" : nextStatus,
          updatedAt: new Date(),
        })
        .where(eq(vendorApplications.id, existingApp.id))
        .returning();

      return NextResponse.json(
        {
          success: true,
          application: updated,
          organizationId: updated.organizationId,
          vendorProfileId: updated.vendorProfileId,
          message: "Vendor KYC application updated and queued for review.",
        },
        { status: 200 }
      );
    }

    const slug = `vendor-${companyName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}-${crypto.randomBytes(3).toString("hex")}`;

    const [orgRow] = await db
      .insert(organizations)
      .values({
        name: companyName,
        slug,
        pan,
        gstin,
        city: citiesServed[0] || null,
      })
      .returning();

    const [profileRow] = await db
      .insert(vendorProfiles)
      .values({
        organizationId: orgRow.id,
        vendorCategory: categories,
        citiesServed,
        buildingSegments: ["OFFICE", "IT_PARK"],
        yearsInBusiness,
        employeeCount,
        bankDetailsStatus: bankAccountLast4 ? "submitted" : "pending",
      })
      .returning();

    if (gstin) {
      await db.insert(documents).values({
        organizationId: orgRow.id,
        documentType: "GST_CERTIFICATE",
        documentNumber: gstin,
        fileUri: docUrls[0]?.url || `verified-gst://${gstin}`,
        verificationStatus: "pending",
      });
    }
    if (pan) {
      await db.insert(documents).values({
        organizationId: orgRow.id,
        documentType: "PAN",
        documentNumber: pan,
        fileUri: docUrls[1]?.url || `verified-pan://${pan}`,
        verificationStatus: "pending",
      });
    }
    if (dbUserId) {
      await db.insert(kycCases).values({
        organizationId: orgRow.id,
        userId: dbUserId,
        stage: "K4_VENDOR",
        status: "submitted",
      });
    }

    const [application] = await db
      .insert(vendorApplications)
      .values({
        userId: dbUserId,
        organizationId: orgRow.id,
        vendorProfileId: profileRow.id,
        companyName,
        businessType,
        contactPerson,
        email,
        phone,
        description,
        gstin,
        pan,
        categories,
        citiesServed,
        yearsInBusiness,
        employeeCount,
        bankAccountLast4,
        bankIfsc,
        docUrls,
        kycStatus: "pending_review",
      })
      .returning();

    return NextResponse.json(
      {
        success: true,
        application,
        organizationId: orgRow.id,
        vendorProfileId: profileRow.id,
        message: "Vendor onboarding & KYC application submitted to PostgreSQL! Pending Admin approval.",
      },
      { status: 201 }
    );
  } catch (error: any) {
    console.error("Vendor register POST error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to submit vendor onboarding." },
      { status: 500 }
    );
  }
}
