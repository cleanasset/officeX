import { NextResponse } from "next/server";
import { db } from "@/db";
import { occupant, contract, space, building, property, contractCharge, rentStep, organization, billingEntity } from "@/db/schema";
import { writeRentRollAuditLog } from "@/lib/rent-roll/audit-helper";
import { validatePanFormat, validateGstinFormat, validateCinFormat, validatePincodeFormat, validatePhoneFormat } from "@/db/validation";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import {
  createTenantInviteToken,
  isOwnerSubscriptionActiveServer,
} from "@/lib/rent-roll/invite-token";
import { ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";
import { checkOwnerTenantIdentityOverlap } from "@/lib/rent-roll/counterparty-guard";
import {
  addDaysYmd,
  addMonthsYmd,
  computeContractFinancialSummary,
  getCycleMonthsFromFrequency,
  parseLocalYmd,
  roundInr,
} from "@/lib/rent-roll/billing/lease-financial-engine";
import { eq, and, sql, desc, asc, or, ilike, inArray, ne } from "drizzle-orm";

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    const scope = await resolveWorkspaceDelegationScope(auth);
    const ownerSubActive = auth.isSuperAdmin || (await isOwnerSubscriptionActiveServer(req));
    const { searchParams } = new URL(req.url);
    const query = searchParams.get("query");
    const propertyId = searchParams.get("property_id");
    const includeOrgDirectory = searchParams.get("include_org_directory") === "1";
    if (propertyId === "none") {
      return NextResponse.json({ success: true, data: [] });
    }

    const orgCondition = auth.isSuperAdmin
      ? sql`1=1`
      : scope.authorizedOrgIds.length > 0
        ? inArray(occupant.org_id, scope.authorizedOrgIds)
        : eq(occupant.org_id, auth.orgId);

    const conditions = [
      orgCondition,
      sql`${occupant.deleted_at} IS NULL`,
      sql`${occupant.occupant_status} != 'inactive'`,
    ];

    // Strict occupant isolation: occupants can only view their own profile
    if (auth.role === "occupant" || auth.role === "tenant") {
      conditions.push(
        or(
          eq(occupant.id, auth.userId),
          auth.userEmail ? ilike(occupant.email, auth.userEmail) : sql`FALSE`
        )!
      );
    }
    if (query) {
      conditions.push(
        or(
          ilike(occupant.occupant_name, `%${query}%`),
          ilike(occupant.occupant_code, `%${query}%`),
          ilike(occupant.pan_number, `%${query}%`),
          ilike(occupant.gst_number, `%${query}%`),
          ilike(occupant.email, `%${query}%`)
        )!
      );
    }

    const list = await db
      .select({
        occupant: occupant,
        contract: contract,
        space: space,
        building: building,
        property: property,
      })
      .from(occupant)
      .leftJoin(
        contract,
        and(eq(contract.occupant_id, occupant.id), sql`${contract.deleted_at} IS NULL`)
      )
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(and(...conditions))
      .orderBy(desc(occupant.created_at));

    // Deduplicate occupants (in case an occupant has multiple contracts) or keep their primary contract
    const seenOccupants = new Map<string, any>();

    // Fetch all properties for authorized orgs to resolve unleased tenant property associations
    const orgProperties = await db
      .select({
        id: property.id,
        org_id: property.org_id,
        name: property.property_name,
        totalAreaSqft: property.total_leasable_area_sqft,
      })
      .from(property)
      .where(
        and(
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(property.org_id, scope.authorizedOrgIds)
              : eq(property.org_id, auth.orgId),
          sql`${property.deleted_at} IS NULL`
        )
      );
    const propMap = new Map<string, string>();
    const propAreaMap = new Map<string, number>();
    for (const p of orgProperties) {
      propMap.set(p.id, p.name);
      propAreaMap.set(p.id, Number(p.totalAreaSqft || 0));
      if (p.name) propMap.set(p.name.toLowerCase().trim(), p.name);
    }

    const contractSpaceAreaMap = new Map<string, number>();
    for (const item of list) {
      if (item.contract?.id) {
        const spArea = Number(
          (item.space as any)?.usable_area_sqft ||
          (item.space as any)?.chargeable_area_sqft ||
          (item.space as any)?.carpet_area_sqft ||
          0
        );
        if (spArea > 0) contractSpaceAreaMap.set(item.contract.id, spArea);
      }
    }

    // Fetch all rent steps to extract actual escalation rates configured per charge
    const steps = await db
      .select()
      .from(rentStep)
      .where(
        and(
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(rentStep.org_id, scope.authorizedOrgIds)
              : eq(rentStep.org_id, auth.orgId),
          sql`${rentStep.deleted_at} IS NULL`
        )
      )
      .orderBy(asc(rentStep.step_no));
    const chargeEscMap = new Map<string, { pct: number; cycleMonths: number }>();
    for (const st of steps) {
      const escVal = Number(st.escalation_value || 0);
      if (st.contract_charge_id && escVal > 0 && !chargeEscMap.has(st.contract_charge_id)) {
        chargeEscMap.set(st.contract_charge_id, {
          pct: escVal,
          cycleMonths: Number(st.cycle_months || 12),
        });
      }
    }

    // Fetch all contract charges for accurate rent, CAM, parking & utility totals
    const chargesMap: Record<
      string,
      {
        rent: number;
        cam: number;
        parking: number;
        utility: number;
        derivedArea: number;
        escalationPct: number | null;
        escalationCycleMonths: number;
      }
    > = {};
    const charges = await db
      .select()
      .from(contractCharge)
      .where(
        and(
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(contractCharge.org_id, scope.authorizedOrgIds)
              : eq(contractCharge.org_id, auth.orgId),
          sql`${contractCharge.deleted_at} IS NULL`
        )
      );
    for (const ch of charges) {
      if (!chargesMap[ch.contract_id]) {
        chargesMap[ch.contract_id] = {
          rent: 0,
          cam: 0,
          parking: 0,
          utility: 0,
          derivedArea: 0,
          escalationPct: null,
          escalationCycleMonths: 12,
        };
      }
      if (ch.is_included) continue;

      const rawRate = parseFloat(ch.rate || "0") || 0;
      const monthlyRate = ch.rate_period === "year" ? rawRate / 12 : rawRate;
      const basis = (ch.calc_basis || "").toLowerCase();
      const contractArea = contractSpaceAreaMap.get(ch.contract_id) || 0;

      let lineAmount = 0;
      if (basis === "per_area" || basis === "per_sqft" || basis === "per_seat" || basis === "per_slot") {
        const qty = parseFloat(ch.quantity_basis || "0") || contractArea || 1;
        lineAmount = roundInr(monthlyRate * qty);
        if ((basis === "per_area" || basis === "per_sqft") && qty > 0 && chargesMap[ch.contract_id].derivedArea === 0) {
          chargesMap[ch.contract_id].derivedArea = qty;
        }
      } else {
        const qty = parseFloat(ch.quantity_basis || "1") || 1;
        lineAmount = roundInr(monthlyRate * qty);
      }

      if (ch.component === "base_rent" || ch.invoice_group === "rent") {
        chargesMap[ch.contract_id].rent = roundInr(chargesMap[ch.contract_id].rent + lineAmount);
        const stepEsc = chargeEscMap.get(ch.id);
        if (stepEsc && chargesMap[ch.contract_id].escalationPct === null) {
          chargesMap[ch.contract_id].escalationPct = stepEsc.pct;
          chargesMap[ch.contract_id].escalationCycleMonths = stepEsc.cycleMonths;
        }
      } else if (ch.component === "cam" || ch.invoice_group === "cam") {
        chargesMap[ch.contract_id].cam = roundInr(chargesMap[ch.contract_id].cam + lineAmount);
      } else if (ch.component === "parking" || ch.component === "parking_slot" || ch.invoice_group === "parking") {
        chargesMap[ch.contract_id].parking = roundInr(chargesMap[ch.contract_id].parking + lineAmount);
      } else if (ch.invoice_group === "utility") {
        chargesMap[ch.contract_id].utility = roundInr(chargesMap[ch.contract_id].utility + lineAmount);
      }
    }

    for (const item of list) {
      const occ = item.occupant;
      let associatedPropId = item.property?.id || null;
      let associatedPropName = item.property?.property_name || null;

      let occMeta: any = {};
      let propLookupKey = occ.source_row_id;
      if (occ.source_row_id && occ.source_row_id.startsWith("{")) {
        try {
          occMeta = JSON.parse(occ.source_row_id);
          propLookupKey = occMeta.property_id || null;
        } catch { }
      }

      if (!associatedPropName && propLookupKey) {
        if (propMap.has(propLookupKey)) {
          associatedPropId = propLookupKey;
          associatedPropName = propMap.get(propLookupKey)!;
        } else if (propMap.has(propLookupKey.toLowerCase().trim())) {
          associatedPropName = propMap.get(propLookupKey.toLowerCase().trim())!;
        }
      }

      // Keep unassigned tenants strictly unassigned (RR-19: never misattribute to orgProperties[0])
      if (!associatedPropName) {
        associatedPropName = "Unassigned";
      }

      if (!includeOrgDirectory && propertyId && propertyId !== "all") {
        if (associatedPropId !== propertyId && associatedPropName !== propertyId) {
          continue;
        }
      }

      if (
        !scope.canAccessPropertyRecord({
          recordOrgId: occ.org_id,
          propertyId: associatedPropId,
          occupantName: occ.occupant_name,
          floorName: item.space?.floor_name,
          spaceName: item.space?.space_name,
        })
      ) {
        continue;
      }

      const hasContract = Boolean(item.contract);
      let contractMeta: any = {};
      if (item.contract?.source_row_id && item.contract.source_row_id.startsWith("{")) {
        try {
          contractMeta = JSON.parse(item.contract.source_row_id);
        } catch { }
      }

      const chSummary = hasContract && item.contract ? chargesMap[item.contract.id] : undefined;
      const rentRate = hasContract
        ? roundInr(chSummary?.rent || Number((item.contract as any)?.base_rent_rate || 0))
        : 0;
      const camRate = hasContract ? roundInr(chSummary?.cam || 0) : 0;
      const parkingRate = hasContract ? roundInr(chSummary?.parking || 0) : 0;
      const utilityRate = hasContract ? roundInr(chSummary?.utility || 0) : 0;

      const lockIn = hasContract
        ? contractMeta.lock_in_months !== undefined && contractMeta.lock_in_months !== null
          ? Number(contractMeta.lock_in_months)
          : item.contract?.lock_in_period_days
            ? Math.round(item.contract.lock_in_period_days / 30)
            : 0
        : 0;
      const noticePeriod = hasContract
        ? item.contract?.notice_period_days
          ? Math.round(item.contract.notice_period_days / 30)
          : Number(contractMeta.notice_period_months || 0)
        : 0;

      const resolvedEscalationPct = hasContract
        ? contractMeta.escalation_pct !== undefined && contractMeta.escalation_pct !== null
          ? Number(contractMeta.escalation_pct)
          : chSummary?.escalationPct ?? (
            (item.contract as any)?.escalation_value !== undefined && (item.contract as any)?.escalation_value !== null
              ? Number((item.contract as any).escalation_value)
              : null
          )
        : null;
      const escalationStr =
        hasContract && resolvedEscalationPct !== null && Number.isFinite(resolvedEscalationPct) && resolvedEscalationPct > 0
          ? `${resolvedEscalationPct}%`
          : null;
      const escalationCycleMonths = chSummary?.escalationCycleMonths || 12;
      const escalationFrequency =
        hasContract && escalationStr
          ? contractMeta.escalation_frequency ||
            (escalationCycleMonths === 3
              ? "Quarterly"
              : escalationCycleMonths === 6
                ? "Semiannual"
                : escalationCycleMonths === 24
                  ? "Biennial"
                  : escalationCycleMonths === 36
                    ? "Triennial"
                    : "Annual")
          : null;

      const resolvedRcdYmd =
        contractMeta.rcd_date ||
        item.contract?.commencement_date ||
        (Number(contractMeta.fitout_days) > 0 && item.contract?.start_date
          ? addDaysYmd(item.contract.start_date, Number(contractMeta.fitout_days))
          : item.contract?.start_date || "");

      const financialSummary = hasContract
        ? computeContractFinancialSummary({
            startDate: item.contract?.start_date || undefined,
            endDate: item.contract?.end_date || undefined,
            fitoutDays: Number(contractMeta.fitout_days) || 0,
            camPayableDuringFitout: contractMeta.cam_payable_during_fitout === true,
            monthlyRent: rentRate,
            camMonthly: camRate,
            carParkingMonthly: parkingRate,
            twoWheelerMonthly: 0,
            fixedUtilityMonthly: utilityRate,
            securityDeposit: Number(item.contract?.deposit_amount_inr || 0),
            gstRatePercent: 18,
            tdsPolicy: contractMeta.tds_policy,
            escalationPct: resolvedEscalationPct || 0,
            escalationFrequency: escalationFrequency || "Annual",
            escalationStartDate:
              contractMeta.escalation_anchor === "rcd" && parseLocalYmd(resolvedRcdYmd)
                ? addMonthsYmd(
                    resolvedRcdYmd,
                    getCycleMonthsFromFrequency(escalationFrequency || "Annual")
                  )
                : undefined,
          })
        : null;

      const spaceAreaSqft = hasContract
        ? Number(
          (item.space as any)?.usable_area_sqft ||
          (item.space as any)?.chargeable_area_sqft ||
          (item.space as any)?.carpet_area_sqft ||
          chSummary?.derivedArea ||
          0
        )
        : 0;

      const formattedTenant = {
        id: occ.id,
        tenant_name: occMeta.legal_name || occ.occupant_name,
        trade_name: occMeta.trade_name || occ.occupant_name,
        occupant_code: occ.occupant_code,
        occupant_type: occ.occupant_type,
        company_type: occ.occupant_type === "individual" ? "sole_proprietorship" : "pvt_ltd",
        pan: occ.pan_number,
        gstin: occ.gst_number,
        cin: occMeta.cin_number || occMeta.cin || "",
        cin_number: occMeta.cin_number || occMeta.cin || "",
        signatory_name: occMeta.signatory_name || "",
        signatory_designation: occMeta.signatory_designation || "",
        alt_contact_name: occMeta.alt_contact_name || "",
        alt_contact_phone: occMeta.alt_contact_phone || "",
        email: occ.email,
        phone: occ.phone,
        address: occ.address,
        billing_address: occ.address,
        city: occ.city || occMeta.city || "",
        state: occ.state || occMeta.state || "",
        postal_code: occ.postal_code || occMeta.postal_code || occMeta.pincode || "",
        pincode: occ.postal_code || occMeta.postal_code || occMeta.pincode || "",
        industry_sector: occ.industry_sector || occMeta.industry_type || "",
        status: occ.occupant_status || "active",
        portal_status:
          item.contract && (item.contract.contract_status === "active" || (item.contract as any).contract_status === "pending_acceptance")
            ? "active"
            : occ.occupant_status === "active"
              ? "active"
              : "pending",
        is_activated: Boolean(item.contract) || occ.occupant_status === "active",
        has_contract: hasContract,
        property_id: associatedPropId,
        property_name: associatedPropName,
        property_total_sqft: associatedPropId ? propAreaMap.get(associatedPropId) || 0 : 0,
        unit_number: hasContract ? item.space?.space_name || "--" : "--",
        space_code: hasContract ? item.space?.space_code || "--" : "--",
        area_sqft: spaceAreaSqft,
        lease_status: item.contract
          ? item.contract.contract_status === "active"
            ? "Active Lease"
            : item.contract.contract_status
          : "Unassigned",
        contract_id: item.contract?.id || null,
        contract_code: item.contract?.contract_code || null,
        start_date: item.contract?.start_date || null,
        end_date: item.contract?.end_date || null,
        rcd_date: contractMeta.rcd_date || item.contract?.commencement_date || null,
        fitout_days: hasContract ? Number(contractMeta.fitout_days || 0) : 0,
        billing_entity: hasContract ? contractMeta.billing_entity || null : null,
        payment_terms: hasContract ? contractMeta.payment_terms || null : null,
        base_rent_rate: rentRate,
        cam_rate: camRate,
        parking_rate: parkingRate,
        utility_rate: utilityRate,
        subtotal_excl_gst: financialSummary ? financialSummary.steadyState.subtotalExclGst : 0,
        gst_amount: financialSummary ? financialSummary.steadyState.gstAmount : 0,
        gross_monthly_rent: financialSummary ? financialSummary.steadyState.grossInclGst : 0,
        tds_deducted: financialSummary ? financialSummary.steadyState.tdsTotal : 0,
        net_monthly_receivable: financialSummary ? financialSummary.steadyState.netReceivable : 0,
        tds_policy: financialSummary ? financialSummary.tdsPolicy : null,
        deposit_amount_inr: hasContract ? Number(item.contract?.deposit_amount_inr || 0) : 0,
        escalation_value: escalationStr,
        escalation_frequency: escalationFrequency,
        lock_in_months: lockIn,
        lock_in_end_date: hasContract ? contractMeta.lock_in_end_date || null : null,
        notice_period_months: noticePeriod,
        tenure_label: financialSummary ? financialSummary.tenure.label : null,
      };

      const existing = seenOccupants.get(occ.id);
      if (
        !existing ||
        (!existing.contract_id && formattedTenant.contract_id) ||
        (formattedTenant.lease_status === "Active Lease" && existing.lease_status !== "Active Lease")
      ) {
        seenOccupants.set(occ.id, formattedTenant);
      }
    }

    const formatted = Array.from(seenOccupants.values());

    return NextResponse.json({ success: true, data: formatted });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to fetch tenants", message: err.message },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const { validateCsrfOrResponse } = await import("@/lib/csrf");
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(req);
    const ALLOWED_TENANT_WRITE_ROLES = new Set([
      "owner",
      "org_admin",
      "owner_principal",
      "client_principal",
      "asset_manager",
      "property_manager",
      "leasing_manager",
      "finance_manager",
      "finance_checker",
      "finance_controller",
      "finance",
      "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_TENANT_WRITE_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Role cannot create or modify tenant records" }, { status: 403 });
    }

    const body = await req.json();

    if (!auth.isSuperAdmin && !auth.orgId) {
      return NextResponse.json({ error: "Forbidden: Organization context required" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const requestedPropId = body.property_id ? String(body.property_id) : null;
    const delegatedProp = requestedPropId
      ? scope.delegatedProperties.find((d) => d.propertyId === requestedPropId)
      : undefined;
    const orgId = auth.isSuperAdmin && body.org_id
      ? String(body.org_id)
      : delegatedProp?.ownerOrgId || auth.orgId;
    if (!auth.isSuperAdmin && !scope.authorizedOrgIds.includes(orgId)) {
      return NextResponse.json({ error: "Forbidden: Cross-organization tenant write denied" }, { status: 403 });
    }
    const clientAccountId =
      (auth.isSuperAdmin && body.client_account_id ? String(body.client_account_id) : null) ||
      delegatedProp?.clientAccountId ||
      auth.clientAccountId;

    await ensureTenantOrgRecord(orgId, clientAccountId, auth.userEmail);

    const name = body.tenant_name || body.occupant_name || "New Commercial Tenant";
    const panToTest = (body.pan || body.pan_number || "").trim().toUpperCase();
    const gstToTest = (body.gstin || body.gst_number || "").trim().toUpperCase();
    const tenantEmail = (body.email || "").trim().toLowerCase();
    const userEmail = (auth.userEmail || "").trim().toLowerCase();

    if (panToTest) {
      const panRes = validatePanFormat(panToTest);
      if (!panRes.isValid) {
        return NextResponse.json({ error: panRes.message || "Invalid PAN format." }, { status: 400 });
      }
    }

    const cinToTest = (body.cin_number || body.cin || "").trim().toUpperCase();
    if (cinToTest) {
      const cinRes = validateCinFormat(cinToTest, {
        ownershipType: body.company_type || body.ownership_type,
      });
      if (!cinRes.isValid) {
        return NextResponse.json({ error: cinRes.message || "Invalid CIN / LLPIN format." }, { status: 400 });
      }
    }

    if (gstToTest) {
      const gstRes = validateGstinFormat(gstToTest, panToTest || undefined);
      if (!gstRes.isValid) {
        return NextResponse.json({ error: gstRes.message || "Invalid GSTIN format." }, { status: 400 });
      }
    }

    const phoneToTest = (body.phone || body.mobile || "").trim();
    if (phoneToTest) {
      const phoneRes = validatePhoneFormat(phoneToTest);
      if (!phoneRes.isValid) {
        return NextResponse.json({ error: phoneRes.message || "Invalid mobile number." }, { status: 400 });
      }
    }

    const pinToTest = (body.pincode || body.postal_code || "").trim();
    if (pinToTest) {
      const pinRes = validatePincodeFormat(pinToTest);
      if (!pinRes.isValid) {
        return NextResponse.json({ error: pinRes.message || "Invalid pincode." }, { status: 400 });
      }
    }

    // 1. Strict Counterparty Isolation: Property Owner / Landlord / SPV cannot overlap Tenant on Email, Phone, PAN, or GSTIN
    try {
      const ownerEmails: string[] = [];
      const ownerPhones: string[] = [];
      const ownerPans: string[] = [];
      const ownerGstins: string[] = [];

      if (userEmail) ownerEmails.push(userEmail);

      const [landlordOrg] = await db
        .select()
        .from(organization)
        .where(eq(organization.id, orgId))
        .limit(1);

      if (landlordOrg) {
        let landlordMeta: any = {};
        if (landlordOrg.source_row_id && typeof landlordOrg.source_row_id === "string" && landlordOrg.source_row_id.startsWith("{")) {
          try { landlordMeta = JSON.parse(landlordOrg.source_row_id); } catch { }
        }
        if (landlordMeta.pan) ownerPans.push(landlordMeta.pan);
        if (landlordMeta.gstin) ownerGstins.push(landlordMeta.gstin);
        if (landlordMeta.email) ownerEmails.push(landlordMeta.email);
        if (landlordMeta.contact_email) ownerEmails.push(landlordMeta.contact_email);
        if (landlordMeta.phone) ownerPhones.push(landlordMeta.phone);
        if (landlordMeta.contact_phone) ownerPhones.push(landlordMeta.contact_phone);
        if (landlordMeta.primary_contact_phone) ownerPhones.push(landlordMeta.primary_contact_phone);
      }

      const orgProperties = await db
        .select({ source_row_id: property.source_row_id })
        .from(property)
        .where(and(eq(property.org_id, orgId), sql`${property.deleted_at} IS NULL`));

      for (const propRow of orgProperties) {
        if (propRow.source_row_id && typeof propRow.source_row_id === "string" && propRow.source_row_id.startsWith("{")) {
          try {
            const pMeta = JSON.parse(propRow.source_row_id);
            if (pMeta.contact_phone) ownerPhones.push(pMeta.contact_phone);
            if (pMeta.primary_contact_phone) ownerPhones.push(pMeta.primary_contact_phone);
            if (pMeta.contact_email) ownerEmails.push(pMeta.contact_email);
            if (pMeta.email) ownerEmails.push(pMeta.email);
            if (pMeta.pan) ownerPans.push(pMeta.pan);
            if (pMeta.gstin) ownerGstins.push(pMeta.gstin);
          } catch { }
        }
      }

      const orgBillingEntities = await db
        .select({ gst_number: billingEntity.gst_number })
        .from(billingEntity)
        .where(and(eq(billingEntity.org_id, orgId), sql`${billingEntity.deleted_at} IS NULL`));

      for (const be of orgBillingEntities) {
        if (be.gst_number) ownerGstins.push(be.gst_number);
      }

      const overlap = checkOwnerTenantIdentityOverlap(
        { emails: ownerEmails, phones: ownerPhones, pans: ownerPans, gstins: ownerGstins },
        {
          email: tenantEmail,
          phone: phoneToTest,
          altPhone: body.alt_contact_phone,
          pan: panToTest,
          gstin: gstToTest,
        }
      );

      if (overlap.hasConflict) {
        return NextResponse.json({ error: overlap.message }, { status: 422 });
      }
    } catch (err) {
      console.warn("Landlord self-lease check notice:", err);
    }

    const cleanPhone = phoneToTest ? phoneToTest.replace(/\D/g, "").slice(-10) : "";

    const targetOccupantId = body.id || body.occupant_id || null;

    if (panToTest || gstToTest || (cleanPhone && cleanPhone.length === 10)) {

      // 2. Format validation for PAN and GSTIN independently (no cross-field blocking)
      // Entities, branch offices, and group companies can have differing PAN and GST numbers.

      // 3. Duplicate tenant check with precise field attribution (PAN, GSTIN & Mobile Phone)
      const dupConditions = [];
      if (panToTest) dupConditions.push(eq(occupant.pan_number, panToTest));
      if (gstToTest) dupConditions.push(eq(occupant.gst_number, gstToTest));
      if (cleanPhone && cleanPhone.length === 10) {
        dupConditions.push(
          or(
            sql`RIGHT(REGEXP_REPLACE(COALESCE(${occupant.phone}, ''), '[^0-9]', 'g'), 10) = ${cleanPhone}`,
            sql`COALESCE(${occupant.source_row_id}, '') LIKE ${'%' + cleanPhone + '%'}`
          )!
        );
      }

      const existingDups = await db
        .select({
          id: occupant.id,
          name: occupant.occupant_name,
          code: occupant.occupant_code,
          pan: occupant.pan_number,
          gst: occupant.gst_number,
          phone: occupant.phone,
          sourceRowId: occupant.source_row_id,
        })
        .from(occupant)
        .where(
          and(
            eq(occupant.org_id, orgId),
            targetOccupantId ? ne(occupant.id, targetOccupantId) : sql`1=1`,
            sql`${occupant.deleted_at} IS NULL`,
            or(...dupConditions)!
          )
        );

      if (existingDups.length > 0) {
        const dup = existingDups[0];
        // RR-35: Allow an existing corporate tenant (same PAN) to register a distinct state branch GSTIN on another property
        const isDistinctStateBranch = Boolean(
          gstToTest &&
            panToTest &&
            existingDups.every(
              (d) => (!d.gst || d.gst !== gstToTest) && (!d.pan || d.pan === panToTest)
            )
        );

        if (!isDistinctStateBranch) {
          const dupPhoneClean = (dup.phone || "").replace(/\D/g, "").slice(-10);
          const dupSourcePhoneMatches = Boolean(cleanPhone && (dup.sourceRowId || "").includes(cleanPhone));
          const collidedOnPhone = Boolean(cleanPhone && (dupPhoneClean === cleanPhone || dupSourcePhoneMatches));
          const collidedOnGst = Boolean(gstToTest && dup.gst === gstToTest);
          const collidedOnPan = Boolean(panToTest && dup.pan === panToTest);

          if (collidedOnPhone && !collidedOnGst && !collidedOnPan) {
            return NextResponse.json(
              {
                error: `A tenant with mobile number '${phoneToTest}' is already registered in this organization. Duplicate mobile numbers are not permitted across tenants.`,
              },
              { status: 409 }
            );
          }

          const collisionParts: string[] = [];
          if (collidedOnPhone) collisionParts.push(`Mobile (${phoneToTest})`);
          if (collidedOnPan) collisionParts.push(`PAN (${panToTest})`);
          if (collidedOnGst) collisionParts.push(`GSTIN (${gstToTest})`);
          const collisionLabel = collisionParts.join(" & ");

          return NextResponse.json(
            {
              error: `A tenant with the same ${collisionLabel} already exists in this organization. Select this tenant from Existing Tenant to link another lease, or provide a state-specific branch GSTIN.`,
            },
            { status: 409 }
          );
        }
      }
    }

    const code =
      body.occupant_code ||
      body.tenant_code ||
      `OCC-${name.replace(/[^a-zA-Z0-9]/g, "").slice(0, 5).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;

    let inserted: any = null;

    if (targetOccupantId) {
      const [existingTarget] = await db
        .select({ id: occupant.id, org_id: occupant.org_id })
        .from(occupant)
        .where(eq(occupant.id, targetOccupantId))
        .limit(1);
      if (!existingTarget || (!auth.isSuperAdmin && existingTarget.org_id !== orgId)) {
        return NextResponse.json(
          { error: "Target occupant not found in your authorized organization" },
          { status: 404 }
        );
      }
      const [updated] = await db
        .update(occupant)
        .set({
          occupant_name: name,
          occupant_type: body.occupant_type || "company",
          pan_number: panToTest || null,
          gst_number: gstToTest || null,
          email: body.email || null,
          phone: body.phone || null,
          address: body.billing_address || body.address || null,
          city: body.city || null,
          state: body.state || null,
          postal_code: pinToTest || null,
          industry_sector: body.industry_sector || body.industry || body.industryType || null,
          source_row_id: JSON.stringify({
            property_id: body.property_id || null,
            trade_name: body.trade_name || body.tenant_name || name,
            legal_name: body.company_name || body.legal_name || name,
            cin_number: cinToTest || null,
            signatory_name: body.signatory_name || body.signatory || null,
            signatory_designation: body.signatory_designation || null,
            alt_contact_name: body.alt_contact_name || null,
            alt_contact_phone: body.alt_contact_phone || null,
            city: body.city || null,
            state: body.state || null,
            postal_code: pinToTest || null,
            pincode: pinToTest || null,
            industry_type: body.industry_sector || body.industry || body.industryType || null,
          }),
          updated_by: auth.userId,
          updated_at: new Date(),
        })
        .where(and(eq(occupant.id, targetOccupantId), eq(occupant.org_id, orgId)))
        .returning();
      if (updated) inserted = updated;
    }

    if (!inserted) {
      const [newOcc] = await db
        .insert(occupant)
        .values({
          org_id: orgId,
          client_account_id: clientAccountId || null,
          occupant_code: code,
          occupant_name: name,
          occupant_type: body.occupant_type || "company",
          pan_number: panToTest || null,
          gst_number: gstToTest || null,
          email: body.email || null,
          phone: body.phone || null,
          address: body.billing_address || body.address || null,
          city: body.city || null,
          state: body.state || null,
          postal_code: pinToTest || null,
          industry_sector: body.industry_sector || body.industry || body.industryType || null,
          occupant_status: "active",
          source_row_id: JSON.stringify({
            property_id: body.property_id || null,
            trade_name: body.trade_name || body.tenant_name || name,
            legal_name: body.company_name || body.legal_name || name,
            cin_number: cinToTest || null,
            signatory_name: body.signatory_name || body.signatory || null,
            signatory_designation: body.signatory_designation || null,
            alt_contact_name: body.alt_contact_name || null,
            alt_contact_phone: body.alt_contact_phone || null,
            city: body.city || null,
            state: body.state || null,
            postal_code: pinToTest || null,
            pincode: pinToTest || null,
            industry_type: body.industry_sector || body.industry || body.industryType || null,
          }),
          created_by: auth.userId,
          updated_by: auth.userId,
        })
        .returning();
      inserted = newOcc;
    }

    const ownerSubActive = auth.isSuperAdmin || (await isOwnerSubscriptionActiveServer(req));

    try {
      await writeRentRollAuditLog({
        orgId: auth.orgId,
        actorEmail: auth.userEmail,
        actorRole: auth.role,
        entityName: `Tenant: ${inserted.occupant_name}`,
        action: "TENANT_CREATED",
        newValues: {
          occupantId: inserted.id,
          pan: inserted.pan_number,
          gstin: inserted.gst_number,
          source: "UI Wizard",
        },
      });
    } catch {}

    return NextResponse.json(
      {
        success: true,
        data: {
          id: inserted.id,
          invite_token: createTenantInviteToken(inserted.id, ownerSubActive),
          tenant_name: inserted.occupant_name,
          trade_name: (body.trade_name || body.brand_name || inserted.occupant_name).trim(),
          occupant_code: inserted.occupant_code,
          pan: inserted.pan_number,
          gstin: inserted.gst_number,
          cin: cinToTest || null,
          cin_number: cinToTest || null,
          signatory_name: body.signatory_name || body.signatory || null,
          signatory_designation: body.signatory_designation || null,
          alt_contact_name: body.alt_contact_name || null,
          alt_contact_phone: body.alt_contact_phone || null,
          city: inserted.city,
          state: inserted.state,
          postal_code: inserted.postal_code,
          pincode: inserted.postal_code,
          industry_sector: inserted.industry_sector,
          status: inserted.occupant_status,
          property_id: body.property_id || null,
        },
      },
      { status: 201 }
    );
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to create tenant", message: err.message },
      { status: 500 }
    );
  }
}

export async function PATCH(req: Request) {
  try {
    const { validateCsrf } = await import("@/lib/csrf");
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_TENANT_PATCH_ROLES = new Set([
      "owner", "org_admin", "owner_principal", "asset_manager",
      "property_manager", "leasing_manager", "finance_manager",
      "finance_checker", "finance_controller", "finance", "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_TENANT_PATCH_ROLES.has(auth.role)) {
      return NextResponse.json({ error: `Forbidden: Role '${auth.role}' cannot update tenant records` }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json();
    const id = body.id || body.tenant_id || body.occupant_id;

    if (!id) {
      return NextResponse.json({ error: "Tenant ID is required for update" }, { status: 400 });
    }

    const allowedOrgIds = scope.authorizedOrgIds.length ? scope.authorizedOrgIds : [auth.orgId];
    const [existingOcc] = await db
      .select({
        id: occupant.id,
        org_id: occupant.org_id,
        occupant_name: occupant.occupant_name,
        source_row_id: occupant.source_row_id,
      })
      .from(occupant)
      .where(and(eq(occupant.id, id), sql`${occupant.deleted_at} IS NULL`))
      .limit(1);

    if (
      !existingOcc ||
      (!auth.isSuperAdmin && !allowedOrgIds.includes(existingOcc.org_id)) ||
      (!auth.isSuperAdmin &&
        existingOcc.org_id !== auth.orgId &&
        !scope.canAccessPropertyRecord({ recordOrgId: existingOcc.org_id, occupantName: existingOcc.occupant_name }))
    ) {
      return NextResponse.json({ error: "Tenant not found or unauthorized" }, { status: 404 });
    }

    const updateFields: any = {
      updated_at: new Date(),
      updated_by: auth.userId,
    };

    if (body.tenant_name || body.occupant_name) {
      updateFields.occupant_name = (body.tenant_name || body.occupant_name).trim();
    }
    if (body.email !== undefined) updateFields.email = body.email ? body.email.trim() : null;
    if (body.phone !== undefined) updateFields.phone = body.phone ? body.phone.trim() : null;
    if (body.pan || body.pan_number) updateFields.pan_number = (body.pan || body.pan_number).trim().toUpperCase();
    if (body.gstin || body.gst_number) updateFields.gst_number = (body.gstin || body.gst_number).trim().toUpperCase();
    if (body.billing_address || body.address) updateFields.address = (body.billing_address || body.address).trim();
    // Merge metadata inside source_row_id safely — never overwrite existing JSON metadata with raw property_id
    let mergedMeta: Record<string, any> = {};
    if (existingOcc.source_row_id && typeof existingOcc.source_row_id === "string") {
      if (existingOcc.source_row_id.trim().startsWith("{")) {
        try {
          mergedMeta = JSON.parse(existingOcc.source_row_id);
        } catch {}
      } else {
        mergedMeta.property_id = existingOcc.source_row_id;
      }
    }
    let metaChanged = false;
    if (body.property_id !== undefined) {
      mergedMeta.property_id = body.property_id || null;
      metaChanged = true;
    }
    if (body.trade_name !== undefined || body.brand_name !== undefined) {
      mergedMeta.trade_name = (body.trade_name ?? body.brand_name ?? "").trim() || null;
      metaChanged = true;
    }
    if (body.cin !== undefined || body.cin_number !== undefined) {
      mergedMeta.cin_number = (body.cin ?? body.cin_number ?? "").trim().toUpperCase() || null;
      metaChanged = true;
    }
    if (body.signatory_name !== undefined || body.signatory !== undefined) {
      mergedMeta.signatory_name = (body.signatory_name ?? body.signatory ?? "").trim() || null;
      metaChanged = true;
    }
    if (body.signatory_designation !== undefined) {
      mergedMeta.signatory_designation = String(body.signatory_designation || "").trim() || null;
      metaChanged = true;
    }
    if (body.alt_contact_name !== undefined) {
      mergedMeta.alt_contact_name = String(body.alt_contact_name || "").trim() || null;
      metaChanged = true;
    }
    if (body.alt_contact_phone !== undefined) {
      mergedMeta.alt_contact_phone = String(body.alt_contact_phone || "").trim() || null;
      metaChanged = true;
    }
    if (metaChanged) {
      updateFields.source_row_id = JSON.stringify(mergedMeta);
    }

    // Preserve the existing org_id strictly; never hijack a tenant across organizations.
    const [updated] = await db
      .update(occupant)
      .set(updateFields)
      .where(and(eq(occupant.id, id), eq(occupant.org_id, existingOcc.org_id)))
      .returning();

    if (!updated) {
      return NextResponse.json({ error: "Tenant not found or unauthorized" }, { status: 404 });
    }

    let savedMeta: Record<string, any> = {};
    if (updated.source_row_id && updated.source_row_id.trim().startsWith("{")) {
      try {
        savedMeta = JSON.parse(updated.source_row_id);
      } catch {}
    }

    return NextResponse.json({
      success: true,
      data: {
        id: updated.id,
        tenant_name: updated.occupant_name,
        trade_name: savedMeta.trade_name || updated.occupant_name,
        occupant_code: updated.occupant_code,
        pan: updated.pan_number,
        gstin: updated.gst_number,
        cin: savedMeta.cin_number || null,
        cin_number: savedMeta.cin_number || null,
        signatory_name: savedMeta.signatory_name || null,
        signatory_designation: savedMeta.signatory_designation || null,
        alt_contact_name: savedMeta.alt_contact_name || null,
        alt_contact_phone: savedMeta.alt_contact_phone || null,
        status: updated.occupant_status,
        property_id: savedMeta.property_id || null,
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to update tenant", message: err.message },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request) {
  try {
    const { validateCsrf } = await import("@/lib/csrf");
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_TENANT_DELETE_ROLES = new Set(["owner", "org_admin", "owner_principal", "super_admin"]);
    if (!auth.isSuperAdmin && !ALLOWED_TENANT_DELETE_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Only owners and org admins can delete tenant records" }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json({ error: "Tenant ID is required for deletion" }, { status: 400 });
    }

    const deleted = await db
      .update(occupant)
      .set({ deleted_at: new Date(), updated_by: auth.userId })
      .where(
        and(
          eq(occupant.id, id),
          auth.isSuperAdmin ? sql`1=1` : eq(occupant.org_id, auth.orgId)
        )
      )
      .returning({ id: occupant.id });

    if (!deleted.length) {
      return NextResponse.json({ error: "Tenant not found or unauthorized" }, { status: 404 });
    }

    return NextResponse.json({ success: true, message: "Tenant deleted successfully" });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to delete tenant", message: err.message },
      { status: 500 }
    );
  }
}

