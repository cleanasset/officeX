import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  contract,
  occupant,
  space,
  building,
  property,
  organization,
  contractCharge,
  rentStep,
} from "@/db/schema";
import { concession } from "@/db/rent-roll-schema";
import { eq, and, asc, inArray, sql } from "drizzle-orm";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { isOwnerSubscriptionActiveServer } from "@/lib/rent-roll/invite-token";
import {
  extractContractFinancialSnapshot,
  isTenantAuthorizedForOccupant,
  parseJsonMeta,
} from "@/lib/rent-roll/portal-occupant";
import {
  addDaysYmd,
  syncContractLockIn,
} from "@/lib/rent-roll/billing/lease-financial-engine";
import { generateLeaseAgreementHtml } from "@/lib/pdf/lease-contract-pdf";

function formatDate(dStr: string | null | undefined): string {
  if (!dStr) return "--";
  try {
    const d = new Date(dStr);
    return d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
  } catch {
    return dStr;
  }
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { id } = await params;
    const isValidUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || "");
    if (!isValidUuid) {
      return NextResponse.json({ error: "Contract not found" }, { status: 404 });
    }
    const url = new URL(req.url);
    const auth = getAuthContext(req);
    const scope = await resolveWorkspaceDelegationScope(auth);

    // Load Contract record first so access control & owner subscription check target the contract's org
    const [c] = await db
      .select()
      .from(contract)
      .where(and(eq(contract.id, id), sql`${contract.deleted_at} IS NULL`))
      .limit(1);

    if (!c) {
      return NextResponse.json({ error: "Contract not found" }, { status: 404 });
    }

    // Load Occupant / Tenant and enforce tenant & organization boundaries
    let occ: any = null;
    if (c.occupant_id) {
      const [o] = await db
        .select()
        .from(occupant)
        .where(eq(occupant.id, c.occupant_id))
        .limit(1);
      occ = o;
    }

    if (auth.role === "tenant" || auth.role === "occupant") {
      if (!occ || !isTenantAuthorizedForOccupant(req as any, auth, occ)) {
        return NextResponse.json({ error: "Access denied to this lease agreement" }, { status: 403 });
      }
    } else if (!auth.isSuperAdmin) {
      const allowedOrg = scope.authorizedOrgIds.includes(c.org_id);
      if (!allowedOrg) {
        return NextResponse.json({ error: "Forbidden: Cross-organization lease agreement access denied" }, { status: 403 });
      }
      if (scope.hasDelegatedAccess && !(scope.ownOrgId && c.org_id === scope.ownOrgId)) {
        let propId: string | null = null;
        let floorName: string | null = null;
        let spaceName: string | null = null;
        if (c.space_id) {
          const [spInfo] = await db
            .select({ propertyId: property.id, floorName: space.floor_name, spaceName: space.space_name })
            .from(space)
            .leftJoin(building, eq(space.building_id, building.id))
            .leftJoin(property, eq(building.property_id, property.id))
            .where(eq(space.id, c.space_id))
            .limit(1);
          propId = spInfo?.propertyId || null;
          floorName = spInfo?.floorName || null;
          spaceName = spInfo?.spaceName || null;
        }
        if (
          !scope.canAccessPropertyRecord({
            recordOrgId: c.org_id,
            propertyId: propId,
            occupantName: occ?.occupant_name || null,
            floorName,
            spaceName,
          })
        ) {
          return NextResponse.json({ error: "Forbidden: Contract falls outside delegated property scope" }, { status: 403 });
        }
      }
    }

    // Load contract's landlord Organization info
    let org: any = null;
    if (c.org_id) {
      try {
        const [o] = await db
          .select()
          .from(organization)
          .where(eq(organization.id, c.org_id))
          .limit(1);
        org = o;
      } catch {
        org = null;
      }
    }

    // Subscription gate check: verify strictly via Super Admin session, landlord org status, or server subscription lookup
    let isSubscribed: boolean = Boolean(
      auth?.isSuperAdmin || org?.subscription_status === "active"
    );

    if (!isSubscribed) {
      isSubscribed = await isOwnerSubscriptionActiveServer(req, c.org_id);
    }

    if (!isSubscribed && auth?.orgId && auth.orgId !== c.org_id) {
      try {
        const [callerOrg] = await db
          .select({ status: organization.subscription_status })
          .from(organization)
          .where(eq(organization.id, auth.orgId))
          .limit(1);
        if (callerOrg?.status === "active") {
          isSubscribed = true;
        }
      } catch {
        // ignore
      }
    }

    if (!isSubscribed) {
      return NextResponse.json(
        {
          error: "Subscription Required",
          message: "You need an active subscription plan to generate and download signed commercial contract agreements. Please upgrade your subscription.",
        },
        { status: 403 }
      );
    }

    // Load Space, Building & Property
    let sp: any = null;
    let bldg: any = null;
    let prop: any = null;

    if (c.space_id) {
      const [s] = await db.select().from(space).where(eq(space.id, c.space_id)).limit(1);
      sp = s;
      if (sp?.building_id) {
        const [b] = await db.select().from(building).where(eq(building.id, sp.building_id)).limit(1);
        bldg = b;
        if (bldg?.property_id) {
          const [p] = await db.select().from(property).where(eq(property.id, bldg.property_id)).limit(1);
          prop = p;
        }
      }
    }

    // Fetch live charges, rent steps, and concessions for canonical deed figures
    const charges = await db
      .select()
      .from(contractCharge)
      .where(and(eq(contractCharge.contract_id, c.id), sql`${contractCharge.deleted_at} IS NULL`));
    const chargeIds = charges.map((ch) => ch.id);
    const steps = chargeIds.length
      ? await db
          .select()
          .from(rentStep)
          .where(and(inArray(rentStep.contract_charge_id, chargeIds), sql`${rentStep.deleted_at} IS NULL`))
          .orderBy(asc(rentStep.step_no))
      : [];
    const contractConcs = await db
      .select()
      .from(concession)
      .where(and(eq(concession.contract_id, c.id), sql`${concession.deleted_at} IS NULL`));

    const cAny = c as any;
    const areaSqft = Number(sp?.chargeable_area_sqft || sp?.usable_area_sqft || 0);
    const snapshot = extractContractFinancialSnapshot({
      contractRow: cAny,
      spaceAreaSqft: areaSqft,
      charges,
      rentSteps: steps,
      concessions: contractConcs,
    });

    const monthlyRent = snapshot.monthly_base_rent_inr || Number(cAny.base_rent_rate || cAny.monthly_rent || 0);
    const depositAmount = Number(cAny.deposit_amount_inr || 0);
    let lockInMonths = snapshot.lock_in_months;
    let noticePeriodDays = snapshot.notice_period_days || 0;
    let fitoutPeriodDays = snapshot.fitout_days;
    let penalInterestPct = 18;
    const cMeta = parseJsonMeta(c.source_row_id);
    let paymentDueDate = cMeta.payment_terms || "5th day of each English calendar month";
    let stampDutySharing = cMeta.stamp_duty_sharing || "Shared equally (50:50) between Lessor and Lessee";
    let carParkingSlots = Number(cAny.car_parking_slots || 0);
    let twoWheelerSlots = Number(cAny.two_wheeler_slots || 0);
    let customClauses: any[] = [];
    let specialConditions = "";
    let executionCity = prop?.city || "Ahmedabad";
    let executionState = prop?.state || "Gujarat";
    let lessorBoardResolution = "";
    let lesseeBoardResolution = "";
    let revisionStatus: "draft" | "pending_admin_approval" | "approved" | undefined = undefined;
    let effectiveStartDate = c.start_date || new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];
    let effectiveEndDate = c.end_date || new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString().split("T")[0];
    let effectiveEscalationPct = snapshot.escalation_pct;
    let effectiveEscalationFrequency = snapshot.escalation_frequency || "Annual";
    let effectiveEscalationAnchor: "start" | "rcd" =
      cMeta.escalation_anchor === "rcd" ? "rcd" : "start";
    let effectiveLockInCommencement: "handover" | "rcd" =
      cMeta.lock_in_commencement === "rcd" ? "rcd" : "handover";
    let effectiveCamPayableDuringFitout = snapshot.cam_payable_during_fitout;
    let effectiveRcdDate = snapshot.rcd_date || effectiveStartDate;

    // Check if contract has customized agreement revisions in `remarks`
    if (c.remarks) {
      try {
        if (c.remarks.trim().startsWith("{")) {
          const parsed = JSON.parse(c.remarks);
          const rev = parsed.agreement_revision;
          if (rev) {
            revisionStatus = rev.status;
            const isPreview = url.searchParams.get("preview") === "true";
            // If approved, or if preview requested, load customized terms
            if (rev.status === "approved" || isPreview) {
              if (rev.lockInMonths !== undefined) lockInMonths = Number(rev.lockInMonths);
              if (rev.lockInCommencement === "rcd" || rev.lockInCommencement === "handover") {
                effectiveLockInCommencement = rev.lockInCommencement;
              }
              if (rev.noticePeriodDays !== undefined) noticePeriodDays = Number(rev.noticePeriodDays);
              if (rev.fitoutPeriodDays !== undefined) fitoutPeriodDays = Number(rev.fitoutPeriodDays);
              if (rev.camPayableDuringFitout !== undefined) {
                effectiveCamPayableDuringFitout = Boolean(rev.camPayableDuringFitout);
              }
              if (rev.penalInterestPct !== undefined) penalInterestPct = Number(rev.penalInterestPct);
              if (rev.paymentDueDate) paymentDueDate = rev.paymentDueDate;
              if (rev.stampDutySharing) stampDutySharing = rev.stampDutySharing;
              if (rev.carParkingSlots !== undefined) carParkingSlots = Number(rev.carParkingSlots);
              if (rev.twoWheelerSlots !== undefined) twoWheelerSlots = Number(rev.twoWheelerSlots);
              if (rev.executionCity) executionCity = rev.executionCity;
              if (rev.executionState) executionState = rev.executionState;
              if (rev.lessorBoardResolution) lessorBoardResolution = rev.lessorBoardResolution;
              if (rev.lesseeBoardResolution) lesseeBoardResolution = rev.lesseeBoardResolution;
              if (rev.customClauses && Array.isArray(rev.customClauses)) customClauses = rev.customClauses;
              if (rev.specialConditions) specialConditions = rev.specialConditions;
              if (rev.escalationFrequency) effectiveEscalationFrequency = String(rev.escalationFrequency);
              if (rev.escalationAnchor === "rcd" || rev.escalationAnchor === "start") {
                effectiveEscalationAnchor = rev.escalationAnchor;
              }
            }
            if (isPreview && rev.startDate) effectiveStartDate = String(rev.startDate);
            if (isPreview && rev.endDate) effectiveEndDate = String(rev.endDate);
            if (isPreview && rev.commencementDate) effectiveRcdDate = String(rev.commencementDate);
            else if (isPreview && fitoutPeriodDays > 0) {
              effectiveRcdDate = addDaysYmd(effectiveStartDate, fitoutPeriodDays);
            }
            if (isPreview && rev.escalationPct !== undefined) {
              effectiveEscalationPct = Number(rev.escalationPct);
            }
          }
        }
      } catch (e) {
        // remarks is legacy string, ignore json parse error
      }
    }

    const effectiveFitoutEndDate =
      fitoutPeriodDays > 0 ? addDaysYmd(effectiveStartDate, fitoutPeriodDays - 1) : "";
    if (fitoutPeriodDays > 0 && (!effectiveRcdDate || effectiveRcdDate <= effectiveStartDate)) {
      effectiveRcdDate = addDaysYmd(effectiveStartDate, fitoutPeriodDays);
    }
    const syncedLock = syncContractLockIn({
      startDate: effectiveStartDate,
      endDate: effectiveEndDate,
      fitoutDays: fitoutPeriodDays,
      lockInCommencement: effectiveLockInCommencement,
      currentLockInMonths: lockInMonths,
      explicitZero: lockInMonths === 0,
    });
    const effectiveLockInEndDate = syncedLock.lockInEndDate || snapshot.lock_in_end_date || "";

    // Entity details (including parsed metadata from source_row_id)
    const occMeta = parseJsonMeta(occ?.source_row_id);
    const propMeta = parseJsonMeta(prop?.source_row_id);
    const tenantName = occMeta.legal_name || occ?.occupant_name || "M/S COMMERCIAL TENANT";
    const tenantType = occ?.occupant_type === "individual" ? "Sole Proprietorship" : "Private Limited Company";
    const tenantPan = occ?.pan_number || "";
    const tenantGstin = occ?.gst_number || "";
    const tenantAddress = occ?.address || "Registered Corporate Office Address";

    // Lessor details (deduplicate city/state if already present in prop.address)
    const lessorName = propMeta.spv_name || (prop?.property_name ? `${prop.property_name} Asset Holdings` : (org?.name || "COMMERCIAL LESSOR"));
    const addressSegments: string[] = [];
    const baseAddr = (prop?.address || "").trim();
    if (baseAddr) addressSegments.push(baseAddr);
    const lowerBase = baseAddr.toLowerCase();
    if (prop?.city && !lowerBase.includes(prop.city.trim().toLowerCase())) {
      addressSegments.push(prop.city.trim());
    }
    if (prop?.state && !lowerBase.includes(prop.state.trim().toLowerCase())) {
      addressSegments.push(prop.state.trim());
    }
    const lessorAddress =
      addressSegments.length > 0
        ? addressSegments.join(", ")
        : org?.legal_name || "Commercial Complex Premises";

    // Owner logo (sanitize query param to block XSS via javascript:/data:text/html or attribute breakout)
    const rawLogoParam = url.searchParams.get("logoUrl");
    const isSafeLogoUrl = (u: unknown): u is string => {
      if (typeof u !== "string") return false;
      const t = u.trim();
      if (!t || /["'<>]/.test(t)) return false;
      if (t.startsWith("/") && !t.startsWith("//")) return true;
      try {
        const parsed = new URL(t);
        return parsed.protocol === "https:" || parsed.protocol === "http:";
      } catch {
        return false;
      }
    };
    const fallbackLogo = (prop as any)?.logo_url || (org as any)?.logo_url || undefined;
    const passedLogo = rawLogoParam ? (isSafeLogoUrl(rawLogoParam) ? rawLogoParam.trim() : undefined) : (isSafeLogoUrl(fallbackLogo) ? fallbackLogo : undefined);
    const eStampReserve = url.searchParams.get("estamp") === "1" || url.searchParams.get("estamp") === "true";

    // Generate authentic deed HTML
    const html = generateLeaseAgreementHtml({
      contractCode: c.contract_code || id,
      executionDate: formatDate(effectiveStartDate),
      executionCity,
      executionState,
      lessorBoardResolution,
      lesseeBoardResolution,
      landlordName: lessorName,
      landlordAddress: lessorAddress,
      landlordPan: propMeta.pan || (prop as any)?.pan || (org as any)?.pan || "",
      landlordGstin: propMeta.gstin || (prop as any)?.gstin || (org as any)?.gstin || "",
      landlordLogo: passedLogo,
      tenantName: tenantName,
      tenantTradeName: occ?.trade_name || occMeta.trade_name || "",
      tenantCompanyType: tenantType,
      tenantCin: occ?.cin_number || occMeta.cin_number || occMeta.cin || "",
      tenantPan: tenantPan,
      tenantGstin: tenantGstin,
      tenantAddress: tenantAddress,
      signatoryName: occ?.signatory_name || occMeta.signatory_name || "Authorized Signatory",
      signatoryDesignation: occ?.signatory_designation || occMeta.signatory_designation || "Director / Authorized Signatory",
      propertyName: prop?.property_name || "Commercial Property",
      buildingName: bldg?.building_name || bldg?.name,
      floorName: sp?.floor_name || (sp?.floor_number !== undefined ? `Floor ${sp.floor_number}` : undefined),
      spaceName: sp?.space_name || sp?.name || "Demised Space",
      chargeableAreaSqft: areaSqft,
      monthlyRent: monthlyRent,
      ratePerSqft: snapshot.base_rate_psf || Number(cAny.base_rate_psf) || (areaSqft > 0 && monthlyRent > 0 ? Math.round(monthlyRent / areaSqft) : undefined),
      camMonthly: snapshot.monthly_cam_inr || Number(cAny.cam_amount) || undefined,
      camRatePerSqft: snapshot.cam_rate_psf || Number(cAny.cam_rate_psf) || undefined,
      securityDeposit: depositAmount,
      startDate: effectiveStartDate,
      endDate: effectiveEndDate,
      commencementDate: effectiveRcdDate,
      fitoutEndDate: effectiveFitoutEndDate,
      camPayableDuringFitout: effectiveCamPayableDuringFitout,
      lockInMonths: syncedLock.lockInMonths,
      lockInCommencement: effectiveLockInCommencement,
      lockInEndDate: effectiveLockInEndDate,
      noticePeriodDays: noticePeriodDays,
      fitoutPeriodDays: fitoutPeriodDays,
      penalInterestPct: penalInterestPct,
      paymentDueDate: paymentDueDate,
      stampDutySharing: stampDutySharing,
      carParkingSlots: carParkingSlots,
      twoWheelerSlots: twoWheelerSlots,
      escalationPct: effectiveEscalationPct,
      escalationFrequency: effectiveEscalationFrequency,
      escalationAnchor: effectiveEscalationAnchor,
      billingEntity: snapshot.billing_entity_name || org?.name || lessorName,
      eStampReserveSpace: eStampReserve,
      customClauses: customClauses,
      specialConditions: specialConditions,
      revisionStatus: revisionStatus,
    });

    return new NextResponse(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store, max-age=0",
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to generate lease agreement", message: err.message },
      { status: 500 }
    );
  }
}
