import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { brokerProfiles, documents, kycCases, organizations } from "@/db/schema";
import { brokerApplications } from "@/db/marketplace-schema";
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
        .from(brokerApplications)
        .orderBy(desc(brokerApplications.createdAt))
        .limit(100);
      return NextResponse.json({ success: true, applications });
    }

    const dbUserId = await resolveMarketplaceDbUserId(auth);
    const conds: any[] = [];
    if (dbUserId) conds.push(eq(brokerApplications.userId, dbUserId));
    if (auth.userEmail) conds.push(eq(brokerApplications.email, auth.userEmail.trim().toLowerCase()));
    if (conds.length === 0) {
      return NextResponse.json({ success: true, applications: [], application: null });
    }

    const applications = await db
      .select()
      .from(brokerApplications)
      .where(conds.length === 1 ? conds[0] : or(...conds))
      .orderBy(desc(brokerApplications.createdAt))
      .limit(20);

    return NextResponse.json({
      success: true,
      applications,
      application: applications[0] || null,
    });
  } catch (error) {
    console.error("Broker register GET error:", error);
    return NextResponse.json({ error: "Failed to fetch broker application." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    const rl = checkRateLimit(`broker_reg_${getClientIp(request)}`, 10, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many registration requests. Wait ${rl.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }

    if (!isAuthenticated(request)) {
      return NextResponse.json(
        { error: "Authentication required. Please sign in to register as a Broker." },
        { status: 401 }
      );
    }
    const auth = getAuthContext(request);
    const body = await request.json().catch(() => ({}));
    const brokerType = String(body.brokerType || "INDIVIDUAL").trim().toUpperCase();
    const companyName = String(body.companyName || body.firmName || body.contactPerson || "").trim();
    const contactPerson = String(body.contactPerson || body.name || "").trim();
    const verifiedEmail = auth.userEmail ? auth.userEmail.trim().toLowerCase() : "";
    const rawEmail = String(body.email || "").trim().toLowerCase();
    const email = auth.isSuperAdmin ? (rawEmail || verifiedEmail) : (verifiedEmail || rawEmail);
    const phone = body.phone ? String(body.phone).trim() : null;
    if (phone) {
      const phoneDigits = phone.replace(/\D/g, "");
      if (phone.startsWith("+91")) {
        const localDigits = phoneDigits.slice(2);
        if (localDigits.length !== 10) {
          return NextResponse.json(
            { error: "Indian mobile number (+91) must be exactly 10 digits." },
            { status: 400 }
          );
        }
      } else if (phoneDigits.length < 8 || phoneDigits.length > 15) {
        return NextResponse.json(
          { error: "Please enter a valid phone number (8–15 digits)." },
          { status: 400 }
        );
      }
    }
    const reraApplicable = body.reraApplicable !== false;
    const reraRegistrationNo = body.reraRegistrationNo ? String(body.reraRegistrationNo).trim().toUpperCase() : null;
    const pan = body.pan ? String(body.pan).trim().toUpperCase() : null;
    const gstin = body.gstin ? String(body.gstin).trim().toUpperCase() : null;

    if (!companyName || !contactPerson || !email || !email.includes("@")) {
      return NextResponse.json(
        { error: "companyName, contactPerson, and a valid email address are required." },
        { status: 400 }
      );
    }
    if (reraApplicable && !reraRegistrationNo) {
      return NextResponse.json(
        { error: "RERA Registration Number is required when RERA is applicable." },
        { status: 400 }
      );
    }
    if (reraApplicable && reraRegistrationNo && !/^[A-Z0-9/-]{6,20}$/.test(reraRegistrationNo)) {
      return NextResponse.json(
        { error: "RERA Registration Number must be 6–20 characters with no spaces." },
        { status: 400 }
      );
    }
    if (pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) {
      return NextResponse.json(
        { error: "PAN must be a valid 10-character Indian PAN (e.g. ABCDE1234F)." },
        { status: 400 }
      );
    }
    if (gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) {
      return NextResponse.json(
        { error: "GSTIN must be a valid 15-character Indian GSTIN." },
        { status: 400 }
      );
    }
    const rawIfsc = body.bankIfsc ? String(body.bankIfsc).trim().toUpperCase() : "";
    if (rawIfsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(rawIfsc)) {
      return NextResponse.json(
        { error: "IFSC must be a valid 11-character Indian bank IFSC (e.g. HDFC0000240)." },
        { status: 400 }
      );
    }

    const services: string[] = Array.isArray(body.services) && body.services.length > 0
      ? body.services.map((s: unknown) => String(s).trim()).filter(Boolean)
      : ["COMMERCIAL_LEASING", "MANAGED_OFFICE"];
    const operatingCities: string[] = Array.isArray(body.operatingCities) && body.operatingCities.length > 0
      ? body.operatingCities.map((c: unknown) => String(c).trim()).filter(Boolean)
      : ["Delhi NCR"];
    const operatingMicroMarkets: string[] = Array.isArray(body.operatingMicroMarkets)
      ? body.operatingMicroMarkets.map((m: unknown) => String(m).trim()).filter(Boolean)
      : [];

    const yearsInBusiness = Math.max(0, Math.round(Number(body.yearsInBusiness) || 0));
    const teamSizeBand = body.teamSizeBand ? String(body.teamSizeBand).trim() : "1-10";
    const typicalDealSizeBand = body.typicalDealSizeBand ? String(body.typicalDealSizeBand).trim() : "25-100 Seats";
    const bankAccountLast4 = body.bankAccountLast4 ? String(body.bankAccountLast4).trim().slice(-4) : null;
    const bankIfsc = body.bankIfsc ? String(body.bankIfsc).trim().toUpperCase() : null;
    const docUrls = Array.isArray(body.docUrls) ? body.docUrls : [];

    const dbUserId = await resolveMarketplaceDbUserId(auth);

    const [existingApp] = await db
      .select()
      .from(brokerApplications)
      .where(eq(brokerApplications.email, email))
      .limit(1);

    if (existingApp) {
      const nextStatus = existingApp.kycStatus === "rejected" ? "resubmitted" : existingApp.kycStatus;
      const [updated] = await db
        .update(brokerApplications)
        .set({
          userId: dbUserId || existingApp.userId,
          brokerType,
          companyName,
          contactPerson,
          phone: phone ?? existingApp.phone,
          reraApplicable,
          reraRegistrationNo: reraRegistrationNo ?? existingApp.reraRegistrationNo,
          pan: pan ?? existingApp.pan,
          gstin: gstin ?? existingApp.gstin,
          services,
          operatingCities,
          operatingMicroMarkets,
          yearsInBusiness,
          teamSizeBand,
          typicalDealSizeBand,
          bankAccountLast4: bankAccountLast4 ?? existingApp.bankAccountLast4,
          bankIfsc: bankIfsc ?? existingApp.bankIfsc,
          docUrls: docUrls.length > 0 ? docUrls : existingApp.docUrls,
          kycStatus: nextStatus === "approved" ? "approved" : nextStatus,
          updatedAt: new Date(),
        })
        .where(eq(brokerApplications.id, existingApp.id))
        .returning();

      return NextResponse.json({
        success: true,
        application: updated,
        organizationId: updated.organizationId,
        brokerProfileId: updated.brokerProfileId,
        message: "Broker RERA KYC application updated.",
      });
    }

    const slug = `broker-${companyName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}-${crypto.randomBytes(3).toString("hex")}`;

    const [orgRow] = await db
      .insert(organizations)
      .values({
        name: companyName,
        slug,
        pan,
        gstin,
        city: operatingCities[0] || null,
      })
      .returning();

    const [profileRow] = await db
      .insert(brokerProfiles)
      .values({
        organizationId: orgRow.id,
        brokerType,
        services,
        operatingCities,
        operatingMicroMarkets,
        reraApplicable,
        reraRegistrationNo,
        yearsInBusiness,
        teamSizeBand,
        typicalDealSizeBand,
      })
      .returning();

    if (reraRegistrationNo) {
      await db.insert(documents).values({
        organizationId: orgRow.id,
        documentType: "RERA",
        documentNumber: reraRegistrationNo,
        fileUri: docUrls[0]?.url || `verified-rera://${reraRegistrationNo}`,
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
        stage: "K2_IDENTITY",
        status: "submitted",
      });
    }

    const [application] = await db
      .insert(brokerApplications)
      .values({
        userId: dbUserId,
        organizationId: orgRow.id,
        brokerProfileId: profileRow.id,
        brokerType,
        companyName,
        contactPerson,
        email,
        phone,
        reraApplicable,
        reraRegistrationNo,
        pan,
        gstin,
        services,
        operatingCities,
        operatingMicroMarkets,
        yearsInBusiness,
        teamSizeBand,
        typicalDealSizeBand,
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
        brokerProfileId: profileRow.id,
        message: "Broker RERA KYC submitted! Pending Super Admin approval.",
      },
      { status: 201 }
    );
  } catch (error: any) {
    console.error("Broker register POST error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to submit broker onboarding." },
      { status: 500 }
    );
  }
}
