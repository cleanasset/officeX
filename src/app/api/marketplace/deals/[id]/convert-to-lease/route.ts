import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  marketplaceDeals,
  marketplaceEnquiries,
  marketplaceListings,
  marketplaceOwners,
} from "@/db/marketplace-schema";
import {
  building,
  contract,
  contract_charge,
  contract_space,
  occupant,
  property,
  space,
} from "@/db/rent-roll-schema";
import { and, eq, isNull } from "drizzle-orm";
import {
  getAuthContext,
  getDeterministicOrgId,
  isAuthenticated,
} from "@/lib/rent-roll/auth-context";
import { ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";
import { validateCsrf } from "@/lib/csrf";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getTodayYmdIst(): string {
  return new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];
}

function addMonthsYmd(startYmd: string, months: number): string {
  const [y, m, d] = startYmd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  return dt.toISOString().split("T")[0];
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
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    const { id: dealId } = await params;

    if (!dealId || !UUID_RE.test(dealId)) {
      return NextResponse.json({ error: "Invalid deal ID." }, { status: 400 });
    }

    const [deal] = await db
      .select()
      .from(marketplaceDeals)
      .where(eq(marketplaceDeals.id, dealId))
      .limit(1);

    if (!deal) {
      return NextResponse.json({ error: "Deal not found" }, { status: 404 });
    }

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

    const ownerRow = listing?.marketplaceOwnerId
      ? await db
          .select()
          .from(marketplaceOwners)
          .where(eq(marketplaceOwners.id, listing.marketplaceOwnerId))
          .limit(1)
          .then((r) => r[0] || null)
      : null;

    if (!auth.isSuperAdmin) {
      const authorized = Boolean(
        ownerRow &&
          ((ownerRow.userId && ownerRow.userId === auth.userId) ||
            (ownerRow.email &&
              auth.userEmail &&
              ownerRow.email.toLowerCase() === auth.userEmail.toLowerCase()))
      );
      if (!authorized) {
        return NextResponse.json(
          { error: "Forbidden: Only the listing host or Super Admin can convert this deal." },
          { status: 403 }
        );
      }
    }

    const body = await request.json().catch(() => ({}));

    // Derive target org_id cleanly for the host/admin portfolio
    const targetEmail = ownerRow?.email || auth.userEmail || "marketplace@officex.in";
    const targetOrgId = auth.isSuperAdmin && ownerRow?.email
      ? getDeterministicOrgId(ownerRow.email)
      : auth.orgId || getDeterministicOrgId(targetEmail);
    const { orgId, clientAccountId } = await ensureTenantOrgRecord(
      targetOrgId,
      ownerRow?.email ? undefined : auth.clientAccountId,
      targetEmail
    );

    const shortId = crypto.randomBytes(3).toString("hex").toUpperCase();
    const listingName = listing?.name || enquiry?.listingName || deal.clientName || "Marketplace Property";
    const seatsCount =
      Number(body.seats) ||
      enquiry?.seatsRequired ||
      listing?.totalSeats ||
      0;
    const areaSqft =
      Number(body.areaSqft) ||
      listing?.totalAreaSqft ||
      (seatsCount > 0 ? seatsCount * 85 : 0);

    // 1. Find or create Rent Roll Property
    let [propRow] = await db
      .select()
      .from(property)
      .where(
        and(
          eq(property.org_id, orgId),
          eq(property.property_name, listingName),
          isNull(property.deleted_at)
        )
      )
      .limit(1);

    if (!propRow) {
      [propRow] = await db
        .insert(property)
        .values({
          org_id: orgId,
          client_account_id: clientAccountId,
          property_name: listingName,
          property_code: `MP-PROP-${shortId}`,
          address: listing?.fullAddress || null,
          city: listing?.city || enquiry?.city || null,
          state: body.state ? String(body.state).trim() : null,
          postal_code: listing?.pincode || null,
          total_leasable_area_sqft: String(Math.max(0, areaSqft).toFixed(2)),
          total_leasable_seats: seatsCount > 0 ? seatsCount : null,
          created_by: UUID_RE.test(auth.userId || "") ? auth.userId : null,
        })
        .returning();
    }

    // 2. Find or create Rent Roll Building
    let [bldgRow] = await db
      .select()
      .from(building)
      .where(
        and(
          eq(building.org_id, orgId),
          eq(building.property_id, propRow.id),
          isNull(building.deleted_at)
        )
      )
      .limit(1);

    if (!bldgRow) {
      [bldgRow] = await db
        .insert(building)
        .values({
          org_id: orgId,
          client_account_id: clientAccountId,
          property_id: propRow.id,
          building_name: `${listingName} - Main Tower`,
          building_code: `BLDG-${shortId}`,
          address: listing?.fullAddress || null,
          total_area_sqft: String(Math.max(0, areaSqft).toFixed(2)),
          total_seats: seatsCount > 0 ? seatsCount : null,
          created_by: UUID_RE.test(auth.userId || "") ? auth.userId : null,
        })
        .returning();
    }

    // 3. Create dedicated Space unit for this deal
    const spaceCode = `MP-SPC-${shortId}`;
    const spaceName =
      String(body.spaceName || "").trim() ||
      (seatsCount > 0 ? `${listingName} (${seatsCount} Seats)` : `${listingName} Unit ${shortId}`);

    const isSeatBased =
      seatsCount > 0 &&
      (listing?.vertical === "coworking" || listing?.vertical === "managed_office");

    const [spaceRow] = await db
      .insert(space)
      .values({
        org_id: orgId,
        client_account_id: clientAccountId,
        building_id: bldgRow.id,
        space_code: spaceCode,
        space_name: spaceName,
        space_type: isSeatBased ? "cabin" : "suite",
        chargeable_area_sqft: String(Math.max(0, areaSqft).toFixed(2)),
        carpet_area_sqft: areaSqft > 0 ? String((areaSqft * 0.8).toFixed(2)) : null,
        created_by: UUID_RE.test(auth.userId || "") ? auth.userId : null,
      })
      .returning();

    // 4. Create Occupant (Tenant)
    const occupantName =
      String(body.tenantName || deal.clientName || enquiry?.companyName || enquiry?.seekerName || "Marketplace Occupant").trim();

    const [occRow] = await db
      .insert(occupant)
      .values({
        org_id: orgId,
        client_account_id: clientAccountId,
        occupant_code: `OCC-MP-${shortId}`,
        occupant_name: occupantName,
        occupant_type: "company",
        email: enquiry?.seekerEmail || null,
        phone: enquiry?.seekerPhone || null,
        address: listing?.fullAddress || null,
        city: listing?.city || enquiry?.city || null,
        state: body.state ? String(body.state).trim() : null,
        postal_code: listing?.pincode || null,
        occupant_status: "active",
        created_by: UUID_RE.test(auth.userId || "") ? auth.userId : null,
      })
      .returning();

    // 5. Create Rent Roll Contract + Contract Space + Contract Charge
    const annualDealVal = Number(deal.dealValue || 0);
    const derivedMonthlyFromListing =
      listing?.startingPrice && seatsCount > 0
        ? Number(listing.startingPrice) * seatsCount
        : Number(listing?.startingPrice || 0);
    const monthlyRent =
      Number(body.monthlyRent) > 0
        ? Number(body.monthlyRent)
        : annualDealVal > 0
        ? Math.round((annualDealVal / 12) * 100) / 100
        : derivedMonthlyFromListing;

    const startDate = String(body.startDate || getTodayYmdIst()).slice(0, 10);
    const leaseMonths = Math.max(1, Number(body.leaseMonths) || 12);
    const endDate = String(body.endDate || addMonthsYmd(startDate, leaseMonths)).slice(0, 10);
    const depositAmount =
      monthlyRent > 0
        ? (monthlyRent * Math.max(1, Number((listing?.pricingPlans as any)?.securityDepositMonths || 3))).toFixed(2)
        : "0.00";

    const contractCode = `CNT-MP-${shortId}`;
    const [contractRow] = await db
      .insert(contract)
      .values({
        org_id: orgId,
        client_account_id: clientAccountId,
        space_id: spaceRow.id,
        occupant_id: occRow.id,
        contract_code: contractCode,
        contract_type:
          listing?.vertical === "managed_office"
            ? "managed_office_agreement"
            : listing?.vertical === "coworking"
            ? "co_working_membership"
            : "lease",
        direction: "receivable",
        billing_model: isSeatBased ? "seats" : "fixed",
        contract_status: "active",
        approval_status: "approved",
        start_date: startDate,
        end_date: endDate,
        notice_period_days: 90,
        deposit_amount_inr: depositAmount,
        deposit_status: "pending",
        commencement_date: startDate,
        execution_date: getTodayYmdIst(),
        created_by: UUID_RE.test(auth.userId || "") ? auth.userId : null,
      })
      .returning();

    await db.insert(contract_space).values({
      org_id: orgId,
      client_account_id: clientAccountId,
      contract_id: contractRow.id,
      space_id: spaceRow.id,
      area_allocated_sqft: areaSqft > 0 ? String(areaSqft.toFixed(2)) : null,
      seats_allocated: seatsCount > 0 ? seatsCount : null,
      index_order: 1,
      created_by: UUID_RE.test(auth.userId || "") ? auth.userId : null,
    });

    if (monthlyRent > 0) {
      const calcBasis = isSeatBased && seatsCount > 0 ? "per_seat" : "fixed";
      const rate =
        calcBasis === "per_seat" && seatsCount > 0
          ? (monthlyRent / seatsCount).toFixed(4)
          : monthlyRent.toFixed(4);
      const qty = calcBasis === "per_seat" && seatsCount > 0 ? String(seatsCount) : "1.00";

      await db.insert(contract_charge).values({
        org_id: orgId,
        client_account_id: clientAccountId,
        contract_id: contractRow.id,
        component: "Base Rent",
        calc_basis: calcBasis,
        rate,
        rate_period: "month",
        quantity_basis: qty,
        is_included: true,
        invoice_group: "rent",
        billing_mode: "advance",
        start_date: startDate,
        end_date: endDate,
        created_by: UUID_RE.test(auth.userId || "") ? auth.userId : null,
      });
    }

    // 6. Update deal stage to closed_won and record optional OfficeX.PRO Rent Roll sync metadata
    const existingLease = deal.leaseData || {
      leaseRef: `OXL-${new Date().getUTCFullYear()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
      status: "signed" as const,
      signedAt: new Date().toISOString(),
      signedByEmail: auth.userEmail || null,
      commencementDate: startDate,
      endDate,
      monthlyRent,
      securityDeposit: monthlyRent * 3,
      termMonths: 36,
      lockInMonths: 12,
      escalationPct: 5,
    };
    await db
      .update(marketplaceDeals)
      .set({
        dealStage: "closed_won",
        leaseData: {
          ...existingLease,
          sentToRentRollAt: new Date().toISOString(),
          rentRollContractCode: contractRow.contract_code,
        },
        updatedAt: new Date(),
      })
      .where(eq(marketplaceDeals.id, dealId));

    return NextResponse.json({
      success: true,
      message: "Marketplace deal converted into an active Rent Roll contract.",
      dealId: deal.id,
      orgId,
      propertyId: propRow.id,
      spaceId: spaceRow.id,
      occupantId: occRow.id,
      contractId: contractRow.id,
      contractCode: contractRow.contract_code,
      monthlyRent,
      rentRollUrl: "/operate/rent-roll/register",
    });
  } catch (error: any) {
    console.error("Deal to Rent Roll conversion error:", error);
    return NextResponse.json(
      { error: "Failed to convert deal to Rent Roll contract", details: error.message },
      { status: 500 }
    );
  }
}
