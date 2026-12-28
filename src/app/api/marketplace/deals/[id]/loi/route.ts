import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  marketplaceDeals,
  marketplaceEnquiries,
  marketplaceListings,
  marketplaceOwners,
} from "@/db/marketplace-schema";
import { eq } from "drizzle-orm";
import { validateCsrf } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { sendMarketplaceEventEmail } from "@/lib/email-service";
import { getCanonicalAppUrl } from "@/lib/app-url";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getTodayYmdIst(): string {
  return new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];
}

function addMonthsYmd(startYmd: string, months: number): string {
  const [y, m, d] = startYmd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  return dt.toISOString().split("T")[0];
}

function makeRef(prefix: "LOI" | "OXL"): string {
  const yr = new Date(Date.now() + 330 * 60 * 1000).getUTCFullYear();
  const token = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `${prefix}-${yr}-${token}`;
}

async function loadDealContext(dealId: string) {
  const [deal] = await db
    .select()
    .from(marketplaceDeals)
    .where(eq(marketplaceDeals.id, dealId))
    .limit(1);
  if (!deal) return null;

  const [enquiry, listing] = await Promise.all([
    deal.enquiryId
      ? db
          .select()
          .from(marketplaceEnquiries)
          .where(eq(marketplaceEnquiries.id, deal.enquiryId))
          .limit(1)
          .then((r) => r[0] || null)
      : Promise.resolve(null),
    deal.listingId
      ? db
          .select()
          .from(marketplaceListings)
          .where(eq(marketplaceListings.id, deal.listingId))
          .limit(1)
          .then((r) => r[0] || null)
      : Promise.resolve(null),
  ]);

  const owner = listing?.marketplaceOwnerId
    ? await db
        .select()
        .from(marketplaceOwners)
        .where(eq(marketplaceOwners.id, listing.marketplaceOwnerId))
        .limit(1)
        .then((r) => r[0] || null)
    : null;

  return { deal, enquiry, listing, owner };
}

function resolveAccess(
  auth: ReturnType<typeof getAuthContext>,
  ctx: NonNullable<Awaited<ReturnType<typeof loadDealContext>>>
) {
  const email = (auth.userEmail || "").trim().toLowerCase();
  const isOwner = Boolean(
    ctx.owner &&
      ((ctx.owner.userId && ctx.owner.userId === auth.userId) ||
        (ctx.owner.email && email && ctx.owner.email.trim().toLowerCase() === email))
  );
  const isBroker = Boolean(
    ctx.deal.brokerEmail && email && ctx.deal.brokerEmail.trim().toLowerCase() === email
  );
  const isSeeker = Boolean(
    ctx.enquiry?.seekerEmail && email && ctx.enquiry.seekerEmail.trim().toLowerCase() === email
  );
  return { isAdmin: auth.isSuperAdmin, isOwner, isBroker, isSeeker };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const { id: dealId } = await params;
    if (!dealId || !UUID_RE.test(dealId)) {
      return NextResponse.json({ error: "Invalid deal ID" }, { status: 400 });
    }
    const ctx = await loadDealContext(dealId);
    if (!ctx) return NextResponse.json({ error: "Deal not found" }, { status: 404 });

    const auth = getAuthContext(request);
    const access = resolveAccess(auth, ctx);
    if (!access.isAdmin && !access.isOwner && !access.isBroker && !access.isSeeker) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    return NextResponse.json({
      success: true,
      deal: ctx.deal,
      listing: ctx.listing
        ? {
            id: ctx.listing.id,
            name: ctx.listing.name,
            city: ctx.listing.city,
            locality: ctx.listing.locality,
            fullAddress: ctx.listing.fullAddress,
            vertical: ctx.listing.vertical,
          }
        : null,
      enquiry: ctx.enquiry
        ? {
            id: ctx.enquiry.id,
            seekerName: ctx.enquiry.seekerName,
            seekerEmail: ctx.enquiry.seekerEmail,
            companyName: ctx.enquiry.companyName,
            seatsRequired: ctx.enquiry.seatsRequired,
          }
        : null,
      access,
    });
  } catch (error) {
    console.error("Marketplace LOI GET error:", error);
    return NextResponse.json({ error: "Failed to load LOI details." }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const { id: dealId } = await params;
    if (!dealId || !UUID_RE.test(dealId)) {
      return NextResponse.json({ error: "Invalid deal ID" }, { status: 400 });
    }
    const ctx = await loadDealContext(dealId);
    if (!ctx) return NextResponse.json({ error: "Deal not found" }, { status: 404 });

    const auth = getAuthContext(request);
    const access = resolveAccess(auth, ctx);
    const body = await request.json().catch(() => ({}));
    const action = String(body.action || "").trim().toLowerCase();
    const actorEmail = (auth.userEmail || "").trim().toLowerCase() || null;

    if (action === "issue_loi") {
      if (!access.isAdmin && !access.isOwner) {
        return NextResponse.json(
          { error: "Forbidden: Only the Property Owner or Admin can issue an LOI." },
          { status: 403 }
        );
      }
      const monthlyRent = Number(body.monthlyRent);
      if (!Number.isFinite(monthlyRent) || monthlyRent <= 0) {
        return NextResponse.json({ error: "Monthly rent must be greater than 0." }, { status: 400 });
      }
      const depositMonths = Math.max(0, Math.min(24, Number(body.depositMonths ?? 3)));
      const lockInMonths = Math.max(0, Math.min(120, Number(body.lockInMonths ?? 12)));
      const leaseTermMonths = Math.max(1, Math.min(240, Number(body.leaseTermMonths ?? 36)));
      const escalationPct = Math.max(0, Math.min(50, Number(body.escalationPct ?? 5)));
      const areaSqft = body.areaSqft ? Math.max(0, Math.round(Number(body.areaSqft))) : null;
      const seats = body.seats ? Math.max(0, Math.round(Number(body.seats))) : null;
      const possessionDate = body.possessionDate ? String(body.possessionDate).trim() : getTodayYmdIst();
      const specialTerms = body.specialTerms ? String(body.specialTerms).trim().slice(0, 2000) : null;

      const loiData = {
        loiRef: ctx.deal.loiData?.loiRef || makeRef("LOI"),
        status: "issued" as const,
        monthlyRent: Math.round(monthlyRent * 100) / 100,
        areaSqft,
        seats,
        depositMonths,
        lockInMonths,
        leaseTermMonths,
        escalationPct,
        possessionDate,
        specialTerms,
        issuedAt: new Date().toISOString(),
        issuedByEmail: actorEmail,
        acceptedAt: null,
        acceptedByEmail: null,
        revisionNote: null,
        revisionRequestedAt: null,
      };

      const annualValue = monthlyRent * 12;
      const hasBroker = Boolean(ctx.deal.brokerEmail && ctx.deal.brokerEmail.trim());
      const customRate = body.commissionRate !== undefined && body.commissionRate !== "" ? Number(body.commissionRate) : null;
      const ratePct = hasBroker
        ? Math.max(0, Math.min(50, customRate !== null && Number.isFinite(customRate) ? customRate : Number(ctx.deal.commissionRate ?? 10)))
        : 0;
      const commissionAmount = hasBroker && ratePct > 0 ? (annualValue * ratePct) / 100 : 0;

      const [updated] = await db
        .update(marketplaceDeals)
        .set({
          dealStage: "loi_issued",
          dealValue: annualValue.toFixed(2),
          commissionRate: ratePct.toFixed(2),
          commissionAmount: commissionAmount.toFixed(2),
          loiData,
          updatedAt: new Date(),
        })
        .where(eq(marketplaceDeals.id, dealId))
        .returning();

      if (ctx.deal.enquiryId) {
        await db
          .update(marketplaceEnquiries)
          .set({ status: "negotiating", updatedAt: new Date() })
          .where(eq(marketplaceEnquiries.id, ctx.deal.enquiryId));
      }

      if (ctx.enquiry?.seekerEmail && ctx.enquiry.seekerEmail.includes("@")) {
        sendMarketplaceEventEmail({
          to: ctx.enquiry.seekerEmail,
          subject: `LOI Issued (${loiData.loiRef}) — ${ctx.listing?.name || "OfficeX Workspace"}`,
          headline: "You Received a Letter of Intent (LOI)",
          bodyText: `LOI Ref: ${loiData.loiRef}\nMonthly Rent: ₹${loiData.monthlyRent.toLocaleString("en-IN")}\nDeposit: ${loiData.depositMonths} months · Lock-in: ${loiData.lockInMonths} months · Term: ${loiData.leaseTermMonths} months\nEscalation: ${loiData.escalationPct}%`,
          ctaLabel: "Review & Accept LOI",
          ctaUrl: `${getCanonicalAppUrl()}/marketplace/my-requests`,
        }).catch(() => {});
      }

      return NextResponse.json({ success: true, deal: updated, loi: loiData });
    }

    if (action === "accept_loi") {
      if (!access.isAdmin && !access.isSeeker) {
        return NextResponse.json(
          { error: "Forbidden: Only the Space Seeker or Admin can accept this LOI." },
          { status: 403 }
        );
      }
      if (!ctx.deal.loiData || ctx.deal.loiData.status !== "issued") {
        return NextResponse.json(
          { error: "No issued LOI is waiting for acceptance." },
          { status: 400 }
        );
      }
      const nextLoi = {
        ...ctx.deal.loiData,
        status: "accepted" as const,
        acceptedAt: new Date().toISOString(),
        acceptedByEmail: actorEmail,
      };
      const [updated] = await db
        .update(marketplaceDeals)
        .set({
          dealStage: "loi_issued",
          loiData: nextLoi,
          updatedAt: new Date(),
        })
        .where(eq(marketplaceDeals.id, dealId))
        .returning();

      if (ctx.owner?.email) {
        sendMarketplaceEventEmail({
          to: ctx.owner.email,
          subject: `LOI Accepted (${nextLoi.loiRef}) — Ready to Finalize Lease`,
          headline: "Seeker Accepted Your LOI",
          bodyText: `${ctx.deal.clientName} accepted LOI ${nextLoi.loiRef} for ${ctx.listing?.name || "your workspace"}. You can now complete the OC/Insurance check and finalize the lease.`,
          ctaLabel: "Open Host Dashboard",
          ctaUrl: `${getCanonicalAppUrl()}/marketplace/dashboard`,
        }).catch(() => {});
      }

      return NextResponse.json({ success: true, deal: updated, loi: nextLoi });
    }

    if (action === "request_revision") {
      if (!access.isAdmin && !access.isSeeker) {
        return NextResponse.json(
          { error: "Forbidden: Only the Space Seeker or Admin can request LOI revisions." },
          { status: 403 }
        );
      }
      if (!ctx.deal.loiData) {
        return NextResponse.json({ error: "No LOI found on this deal." }, { status: 400 });
      }
      const revisionNote = String(body.revisionNote || body.note || "").trim().slice(0, 1000);
      if (!revisionNote) {
        return NextResponse.json({ error: "Please enter your revision request note." }, { status: 400 });
      }
      const nextLoi = {
        ...ctx.deal.loiData,
        status: "revision_requested" as const,
        revisionNote,
        revisionRequestedAt: new Date().toISOString(),
      };
      const [updated] = await db
        .update(marketplaceDeals)
        .set({
          dealStage: "negotiation",
          loiData: nextLoi,
          updatedAt: new Date(),
        })
        .where(eq(marketplaceDeals.id, dealId))
        .returning();

      if (ctx.owner?.email) {
        sendMarketplaceEventEmail({
          to: ctx.owner.email,
          subject: `LOI Revision Requested (${nextLoi.loiRef})`,
          headline: "Seeker Requested an LOI Revision",
          bodyText: `${ctx.deal.clientName} requested changes on LOI ${nextLoi.loiRef}:\n\n"${revisionNote}"`,
          ctaLabel: "Update & Re-issue LOI",
          ctaUrl: `${getCanonicalAppUrl()}/marketplace/dashboard`,
        }).catch(() => {});
      }

      return NextResponse.json({ success: true, deal: updated, loi: nextLoi });
    }

    if (action === "finalize_lease") {
      if (!access.isAdmin && !access.isOwner) {
        return NextResponse.json(
          { error: "Forbidden: Only the Property Owner or Admin can finalize the Marketplace Lease." },
          { status: 403 }
        );
      }
      const loi = ctx.deal.loiData;
      if (!loi) {
        return NextResponse.json(
          { error: "Issue an LOI before finalizing the Marketplace Lease." },
          { status: 400 }
        );
      }
      if (loi.status !== "accepted" && !access.isAdmin) {
        return NextResponse.json(
          { error: "The Space Seeker must accept the LOI before finalizing the lease." },
          { status: 400 }
        );
      }

      const commencementDate = String(body.commencementDate || loi.possessionDate || getTodayYmdIst()).trim();
      const termMonths = Math.max(1, Number(loi.leaseTermMonths || 36));
      const endDate = addMonthsYmd(commencementDate, termMonths);
      const monthlyRent = Number(loi.monthlyRent || 0);
      const securityDeposit = Math.round(monthlyRent * Number(loi.depositMonths || 0) * 100) / 100;

      const leaseData = {
        leaseRef: ctx.deal.leaseData?.leaseRef || makeRef("OXL"),
        status: "signed" as const,
        signedAt: new Date().toISOString(),
        signedByEmail: actorEmail,
        commencementDate,
        endDate,
        monthlyRent,
        securityDeposit,
        termMonths,
        lockInMonths: Number(loi.lockInMonths || 0),
        escalationPct: Number(loi.escalationPct || 0),
        ocVerified: Boolean(body.ocVerified),
        insuranceVerified: Boolean(body.insuranceVerified),
        complianceNotes: body.complianceNotes ? String(body.complianceNotes).trim().slice(0, 500) : null,
        sentToRentRollAt: ctx.deal.leaseData?.sentToRentRollAt || null,
        rentRollContractCode: ctx.deal.leaseData?.rentRollContractCode || null,
      };

      const annualValue = monthlyRent * 12;
      const hasBroker = Boolean(ctx.deal.brokerEmail && ctx.deal.brokerEmail.trim());
      const ratePct = hasBroker ? Math.max(0, Number(ctx.deal.commissionRate ?? 10)) : 0;
      const commissionAmount = hasBroker && ratePct > 0 ? (annualValue * ratePct) / 100 : 0;

      const [updated] = await db
        .update(marketplaceDeals)
        .set({
          dealStage: "closed_won",
          dealValue: annualValue.toFixed(2),
          commissionRate: ratePct.toFixed(2),
          commissionAmount: commissionAmount.toFixed(2),
          leaseData,
          updatedAt: new Date(),
        })
        .where(eq(marketplaceDeals.id, dealId))
        .returning();

      if (ctx.deal.enquiryId) {
        await db
          .update(marketplaceEnquiries)
          .set({ status: "closed_won", updatedAt: new Date() })
          .where(eq(marketplaceEnquiries.id, ctx.deal.enquiryId));
      }

      if (ctx.enquiry?.seekerEmail && ctx.enquiry.seekerEmail.includes("@")) {
        sendMarketplaceEventEmail({
          to: ctx.enquiry.seekerEmail,
          subject: `Lease Finalized (${leaseData.leaseRef}) — ${ctx.listing?.name || "OfficeX Workspace"}`,
          headline: "Your Commercial Lease is Finalized",
          bodyText: `Lease Ref: ${leaseData.leaseRef}\nSpace: ${ctx.listing?.name || "OfficeX Workspace"}\nTerm: ${leaseData.commencementDate} to ${leaseData.endDate}\nMonthly Rent: ₹${leaseData.monthlyRent.toLocaleString("en-IN")}\nSecurity Deposit: ₹${leaseData.securityDeposit.toLocaleString("en-IN")}`,
          ctaLabel: "View My Leases",
          ctaUrl: `${getCanonicalAppUrl()}/marketplace/my-requests`,
        }).catch(() => {});
      }

      return NextResponse.json({
        success: true,
        message: `Marketplace Lease ${leaseData.leaseRef} finalized cleanly.`,
        deal: updated,
        lease: leaseData,
      });
    }

    return NextResponse.json({ error: "Unsupported action." }, { status: 400 });
  } catch (error: any) {
    console.error("Marketplace LOI POST error:", error);
    return NextResponse.json({ error: error?.message || "LOI action failed." }, { status: 500 });
  }
}
