import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  contract,
  contractCharge,
  occupant,
  rentStep,
  space,
  building,
  property,
  auditLogs,
  users,
  expenses,
} from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { ensureTenantOrgRecord } from "@/lib/rent-roll/ensure-org";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { eq, and, sql, desc, inArray, or } from "drizzle-orm";
import crypto from "crypto";

export const revalidate = 0;

function parseMeta(raw?: string | null): Record<string, any> {
  if (!raw || typeof raw !== "string" || !raw.trim().startsWith("{")) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function calcMonthlyFromCharge(ch: {
  calc_basis?: string | null;
  rate?: string | null;
  rate_period?: string | null;
  quantity_basis?: string | null;
  is_included?: boolean | null;
}, areaSqft: number): number {
  if (ch.is_included) return 0;
  const rate = parseFloat(ch.rate || "0") || 0;
  const basis = (ch.calc_basis || "").toLowerCase();
  const rawQty = parseFloat(ch.quantity_basis || "0") || 0;
  let qty = rawQty > 0 ? rawQty : 1;
  if (basis === "per_area" || basis === "per_sqft") {
    qty = rawQty > 0 ? rawQty : areaSqft > 0 ? areaSqft : 1;
  } else if (basis === "fixed" || basis === "lump_sum" || basis === "per_slot" || basis === "per_seat") {
    qty = rawQty > 0 ? rawQty : 1;
  }
  return ch.rate_period === "year" ? (rate * qty) / 12 : rate * qty;
}

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_HL_ROLES = new Set([
      "owner",
      "org_admin",
      "owner_principal",
      "client_principal",
      "asset_manager",
      "property_manager",
      "finance_manager",
      "finance_checker",
      "finance_controller",
      "finance",
      "auditor",
      "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_HL_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { searchParams } = new URL(req.url);
    const nowIst = new Date(Date.now() + 330 * 60 * 1000);
    const currentYyyyMm = nowIst.toISOString().slice(0, 7);
    const period = searchParams.get("period") || currentYyyyMm;
    const propertyIdFilter = searchParams.get("property_id") || "";

    const orgScopeFilter = auth.isSuperAdmin
      ? sql`1=1`
      : scope.authorizedOrgIds.length > 0
        ? inArray(property.org_id, scope.authorizedOrgIds)
        : eq(property.org_id, auth.orgId);

    // 1. Authorized properties for operator dropdowns & scope
    const rawProps = await db
      .select()
      .from(property)
      .where(and(orgScopeFilter, sql`${property.deleted_at} IS NULL`))
      .orderBy(desc(property.created_at));

    const scopedProps = rawProps.filter((p) => {
      const pMeta = parseMeta(p.source_row_id);
      if (pMeta.compliance_only === true) return false;
      return scope.canAccessPropertyRecord({ recordOrgId: p.org_id, propertyId: p.id });
    });

    const filteredProps =
      propertyIdFilter && propertyIdFilter !== "all"
        ? scopedProps.filter((p) => p.id === propertyIdFilter)
        : scopedProps;
    const allowedPropIds = new Set(filteredProps.map((p) => p.id));

    // 2. Fetch all spaces under authorized properties for seat capacity & area totals
    const rawSpaces = await db
      .select({
        space,
        building,
        property,
      })
      .from(space)
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(space.org_id, scope.authorizedOrgIds)
              : eq(space.org_id, auth.orgId),
          sql`${space.deleted_at} IS NULL`,
          sql`(${property.id} IS NULL OR ${property.deleted_at} IS NULL)`
        )
      );

    const scopedSpaces = rawSpaces.filter(
      (r) => !r.property?.id || allowedPropIds.has(r.property.id)
    );
    let totalSeatCapacity = 0;
    let totalPortfolioSqft = 0;
    for (const s of scopedSpaces) {
      const spMeta = parseMeta(s.space.source_row_id);
      totalSeatCapacity += Number(spMeta.workstations_count || 0) || 0;
      totalPortfolioSqft += parseFloat(s.space.chargeable_area_sqft || "0") || 0;
    }

    // 3. Fetch all non-terminated, non-deleted contracts in org/scope
    const rawContracts = await db
      .select({
        contract,
        occupant,
        space,
        building,
        property,
      })
      .from(contract)
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          auth.isSuperAdmin
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(contract.org_id, scope.authorizedOrgIds)
              : eq(contract.org_id, auth.orgId),
          sql`${contract.deleted_at} IS NULL`,
          sql`${contract.contract_status} != 'terminated'`,
          sql`(${property.id} IS NULL OR ${property.deleted_at} IS NULL)`
        )
      )
      .orderBy(desc(contract.created_at));

    const scopedContracts = rawContracts.filter((r) => {
      if (r.property?.id && !allowedPropIds.has(r.property.id)) return false;
      return scope.canAccessPropertyRecord({
        recordOrgId: r.contract.org_id,
        propertyId: r.property?.id,
        occupantName: r.occupant?.occupant_name,
        floorName: r.space?.floor_name,
        spaceName: r.space?.space_name,
      });
    });

    const contractIds = scopedContracts.map((r) => r.contract.id);
    const allCharges =
      contractIds.length > 0
        ? await db
            .select()
            .from(contractCharge)
            .where(
              and(
                inArray(contractCharge.contract_id, contractIds),
                sql`${contractCharge.deleted_at} IS NULL`
              )
            )
        : [];
    const chargesByContract = new Map<string, typeof allCharges>();
    for (const ch of allCharges) {
      const list = chargesByContract.get(ch.contract_id) || [];
      list.push(ch);
      chargesByContract.set(ch.contract_id, list);
    }

    const headLeasesRaw = scopedContracts.filter(
      (r) =>
        (r.contract.contract_type as string) === "head_lease" ||
        (r.contract.direction as string) === "payable"
    );
    const memberContractsRaw = scopedContracts.filter(
      (r) =>
        (r.contract.contract_type as string) !== "head_lease" &&
        (r.contract.direction as string) !== "payable"
    );

    // Phase 2: Map linked sub-leases by parent_contract_id for conflict detection (Sim G)
    const subleasesByParentId = new Map<string, typeof memberContractsRaw>();
    for (const row of memberContractsRaw) {
      const parentId = (row.contract as any).parent_contract_id as string | null | undefined;
      if (parentId) {
        const list = subleasesByParentId.get(parentId) || [];
        list.push(row);
        subleasesByParentId.set(parentId, list);
      }
    }

    // Phase 2: Fetch real monthly centre operating expenses for F-23 / F-24 (no hardcoded 0!)
    let centreOpex = 0;
    try {
      const propIdList = Array.from(allowedPropIds);
      if (propIdList.length > 0) {
        const expRows = await db
          .select({
            amount: expenses.amount,
            totalAmount: expenses.totalAmount,
            expenseDate: expenses.expenseDate,
          })
          .from(expenses)
          .where(
            and(
              auth.isSuperAdmin
                ? sql`1=1`
                : scope.authorizedOrgIds.length > 0
                  ? inArray(expenses.orgId, scope.authorizedOrgIds)
                  : eq(expenses.orgId, auth.orgId),
              inArray(expenses.propertyId, propIdList),
              sql`to_char(${expenses.expenseDate}, 'YYYY-MM') = ${period}`
            )
          );
        centreOpex = Math.round(
          expRows.reduce(
            (sum, e) => sum + (parseFloat(String(e.totalAmount || e.amount || 0)) || 0),
            0
          ) * 100
        ) / 100;
      }
    } catch {}

    // Fetch settled head-lease audit trail strictly scoped to authorized orgs
    const settlementLogs = await db
      .select()
      .from(auditLogs)
      .where(sql`${auditLogs.traceId} LIKE 'HEADLEASE-SETTLED-%'`)
      .orderBy(desc(auditLogs.createdAt))
      .limit(200);
    const allowedOrgSet = new Set(scope.authorizedOrgIds.length > 0 ? scope.authorizedOrgIds : (auth.orgId ? [auth.orgId] : []));
    const settlementByPayableId = new Map<string, { ref: string; paidDate: string }>();
    for (const log of settlementLogs) {
      try {
        const parsed = JSON.parse(log.action);
        if (!auth.isSuperAdmin && (!parsed.org_id || !allowedOrgSet.has(parsed.org_id))) {
          continue;
        }
        if (parsed.payable_id && !settlementByPayableId.has(parsed.payable_id)) {
          settlementByPayableId.set(parsed.payable_id, {
            ref: parsed.payment_reference || "RTGS-SETTLED",
            paidDate: parsed.paid_date || "",
          });
        }
      } catch {}
    }

    let headLeaseAreaSqft = 0;
    let headLeaseRentPayable = 0;
    let camPayable = 0;
    const headLeaseItems: any[] = [];
    const payablesSchedule: any[] = [];

    for (const row of headLeasesRaw) {
      const c = row.contract;
      const meta = parseMeta(c.source_row_id);
      const areaSqft =
        Number(meta.head_lease_area_sqft || 0) ||
        parseFloat(row.space?.chargeable_area_sqft || "0") ||
        parseFloat(row.property?.total_leasable_area_sqft || "0") ||
        0;
      const charges = chargesByContract.get(c.id) || [];

      let hlRent = 0;
      let hlCam = 0;
      for (const ch of charges) {
        const monthly = calcMonthlyFromCharge(ch, areaSqft);
        const comp = (ch.component || "").toLowerCase();
        const grp = (ch.invoice_group || "").toLowerCase();
        if (comp === "cam" || grp === "cam") hlCam += monthly;
        else hlRent += monthly;
      }
      if (hlRent === 0 && meta.base_rent_rate) {
        hlRent = Number(meta.base_rent_rate) || 0;
      }

      const hlRentRounded = Math.round(hlRent);
      const hlCamRounded = Math.round(hlCam);
      const depHeld = parseFloat(String(c.deposit_amount_inr || 0)) || 0;
      const masterLandlord =
        meta.master_landlord_name || row.occupant?.occupant_name || "Master Landlord";

      headLeaseAreaSqft += areaSqft;
      headLeaseRentPayable += hlRentRounded;
      camPayable += hlCamRounded;

      const linkedChildren = subleasesByParentId.get(c.id) || [];
      let linkedSubArea = 0;
      let linkedSubRev = 0;
      const expiryConflicts: Array<{ contract_id: string; contract_code: string; occupant: string; sublease_end: string; head_lease_end: string }> = [];
      for (const chRow of linkedChildren) {
        const chArea = parseFloat(chRow.space?.chargeable_area_sqft || "0") || 0;
        linkedSubArea += chArea;
        const chList = chargesByContract.get(chRow.contract.id) || [];
        for (const cc of chList) linkedSubRev += calcMonthlyFromCharge(cc, chArea);
        if (chRow.contract.end_date && c.end_date && chRow.contract.end_date > c.end_date) {
          expiryConflicts.push({
            contract_id: chRow.contract.id,
            contract_code: chRow.contract.contract_code,
            occupant: chRow.occupant?.occupant_name || "Tenant",
            sublease_end: chRow.contract.end_date,
            head_lease_end: c.end_date,
          });
        }
      }
      const areaConflict = areaSqft > 0 && linkedSubArea > areaSqft * 1.001;

      headLeaseItems.push({
        id: c.id,
        contract_code: c.contract_code,
        property_id: row.property?.id || "",
        property_name: row.property?.property_name || "Commercial Centre",
        space_name: row.space?.space_name || "Entire Premises",
        master_landlord: masterLandlord,
        area_sqft: areaSqft,
        monthly_rent_payable: hlRentRounded,
        monthly_cam_payable: hlCamRounded,
        security_deposit_held: depHeld,
        start_date: c.start_date,
        end_date: c.end_date,
        lock_in_end: meta.lock_in_end_date || (c.lock_in_period_days ? `${Math.round(c.lock_in_period_days / 30)} mo lock-in` : "—"),
        escalation_clause: meta.escalation_pct ? `${meta.escalation_pct}% p.a.` : "Fixed Term",
        status: c.contract_status,
        linked_sublease_count: linkedChildren.length,
        linked_sublease_area_sqft: Math.round(linkedSubArea * 100) / 100,
        linked_sublease_revenue: Math.round(linkedSubRev * 100) / 100,
        expiry_conflicts: expiryConflicts,
        area_conflict: areaConflict,
        operator_margin_inr: Math.round((linkedSubRev - (hlRentRounded + hlCamRounded)) * 100) / 100,
      });

      const rentPayableId = `pay-rent-${c.id}-${period}`;
      const rentSettled = settlementByPayableId.get(rentPayableId);
      payablesSchedule.push({
        payable_id: rentPayableId,
        period,
        obligation: `Head-Lease Base Rent (${row.property?.property_name || c.contract_code})`,
        payee: masterLandlord,
        due_date: `${period}-05`,
        amount: hlRentRounded,
        status: rentSettled ? "paid" : "due",
        payment_reference: rentSettled?.ref || null,
        paid_date: rentSettled?.paidDate || null,
      });

      if (hlCamRounded > 0) {
        const camPayableId = `pay-cam-${c.id}-${period}`;
        const camSettled = settlementByPayableId.get(camPayableId);
        payablesSchedule.push({
          payable_id: camPayableId,
          period,
          obligation: `Head-Lease Landlord CAM (${row.property?.property_name || c.contract_code})`,
          payee: masterLandlord,
          due_date: `${period}-05`,
          amount: hlCamRounded,
          status: camSettled ? "paid" : "due",
          payment_reference: camSettled?.ref || null,
          paid_date: camSettled?.paidDate || null,
        });
      }
    }

    // 4. Real receivable sub-lease & member revenues
    let seatAndBaseRevenue = 0;
    let camRecoveryRevenue = 0;
    let parkingAndUtilRevenue = 0;
    let occupiedSeats = 0;
    const memberPlansDetail: any[] = [];

    for (const row of memberContractsRaw) {
      const c = row.contract;
      const areaSqft = parseFloat(row.space?.chargeable_area_sqft || "0") || 0;
      const charges = chargesByContract.get(c.id) || [];

      let cBaseRent = 0;
      let cCam = 0;
      let cOther = 0;
      let cSeats = 0;
      let cSeatRate = 0;

      for (const ch of charges) {
        const monthly = calcMonthlyFromCharge(ch, areaSqft);
        const comp = (ch.component || "").toLowerCase();
        const grp = (ch.invoice_group || "").toLowerCase();
        const basis = (ch.calc_basis || "").toLowerCase();

        if (comp === "base_rent" || grp === "rent") {
          cBaseRent += monthly;
          if (basis === "per_seat") {
            cSeats += parseFloat(ch.quantity_basis || "0") || 0;
            cSeatRate = parseFloat(ch.rate || "0") || 0;
          }
        } else if (comp === "cam" || grp === "cam") {
          cCam += monthly;
        } else {
          cOther += monthly;
        }
      }

      const monthlyAmt = Math.round(cBaseRent + cCam + cOther);
      seatAndBaseRevenue += Math.round(cBaseRent);
      camRecoveryRevenue += Math.round(cCam);
      parkingAndUtilRevenue += Math.round(cOther);
      occupiedSeats += cSeats;

      memberPlansDetail.push({
        contract_id: c.id,
        contract_code: c.contract_code,
        member_name: row.occupant?.occupant_name || "Commercial Tenant",
        property_name: row.property?.property_name || "—",
        space_name: row.space?.space_name || "—",
        plan: c.billing_model === "seats" ? "Dedicated / Flex Seats" : c.billing_model === "fixed" ? "Fixed Suite" : "Leased Area",
        billing_basis: c.billing_model === "seats" ? `Per Seat (${cSeats} desks)` : c.billing_model === "fixed" ? "Fixed Lump-Sum" : `${areaSqft.toLocaleString("en-IN")} sq ft`,
        contracted_seats: cSeats > 0 ? cSeats : null,
        occupied_seats: cSeats,
        rate_per_seat: cSeatRate,
        billable_seats: cSeats,
        monthly_amount: monthlyAmt,
      });
    }

    const totalMemberRevenue = Math.round((seatAndBaseRevenue + camRecoveryRevenue + parkingAndUtilRevenue) * 100) / 100;
    const totalPayables = Math.round((headLeaseRentPayable + camPayable + centreOpex) * 100) / 100;
    const centreContribution = Math.round((totalMemberRevenue - totalPayables) * 100) / 100;
    const contributionMarginPct =
      totalMemberRevenue > 0
        ? parseFloat(((centreContribution / totalMemberRevenue) * 100).toFixed(1))
        : 0;
    const effectiveSeatCap = Math.max(totalSeatCapacity, occupiedSeats);
    const seatOccupancyPct =
      effectiveSeatCap > 0
        ? parseFloat(((occupiedSeats / effectiveSeatCap) * 100).toFixed(1))
        : 0;
    const revpad = effectiveSeatCap > 0 ? Math.round(totalMemberRevenue / effectiveSeatCap) : 0;
    const revPerOccupiedSeat = occupiedSeats > 0 ? Math.round(totalMemberRevenue / occupiedSeats) : 0;
    const revPerOccupiedSeatExact = occupiedSeats > 0 ? totalMemberRevenue / occupiedSeats : 0;
    const breakEvenOccupancyPct =
      revPerOccupiedSeatExact * effectiveSeatCap > 0
        ? parseFloat(((totalPayables / (revPerOccupiedSeatExact * effectiveSeatCap)) * 100).toFixed(1))
        : 0;

    const primaryHl = headLeaseItems[0] || null;
    const primaryProp = filteredProps[0] || scopedProps[0] || null;
    const centreName =
      primaryHl?.property_name || primaryProp?.property_name || "No Commercial Centre Selected";
    const effectiveAreaForPsf = headLeaseAreaSqft > 0 ? headLeaseAreaSqft : totalPortfolioSqft;

    return NextResponse.json({
      success: true,
      has_head_leases: headLeaseItems.length > 0,
      properties: scopedProps.map((p) => ({
        id: p.id,
        name: p.property_name,
        area_sqft: Number(p.total_leasable_area_sqft || 0),
        property_type: p.property_type,
      })),
      head_leases: headLeaseItems,
      data: {
        centre: {
          name: centreName,
          period,
          seat_capacity: effectiveSeatCap,
          occupied_seats: occupiedSeats,
          seat_occupancy_pct: seatOccupancyPct,
          head_lease_area_sqft: effectiveAreaForPsf,
          rent_rate_psf: effectiveAreaForPsf > 0 ? Math.round(headLeaseRentPayable / effectiveAreaForPsf) : 0,
          cam_rate_psf: effectiveAreaForPsf > 0 ? Math.round(camPayable / effectiveAreaForPsf) : 0,
        },
        revenue_breakdown: {
          base_rent_and_seats: seatAndBaseRevenue,
          cam_recoveries: camRecoveryRevenue,
          parking_and_utilities: parkingAndUtilRevenue,
        },
        kpis: {
          total_member_revenue: totalMemberRevenue,
          head_lease_rent: headLeaseRentPayable,
          cam_payable: camPayable,
          centre_opex: centreOpex,
          centre_contribution: centreContribution,
          contribution_margin_pct: contributionMarginPct,
          revpad_inr: revpad,
          rev_per_occupied_seat_inr: revPerOccupiedSeat,
          break_even_occupancy_pct: breakEvenOccupancyPct,
        },
        head_lease_details: primaryHl
          ? {
              master_landlord: primaryHl.master_landlord,
              contract_code: primaryHl.contract_code,
              lock_in_end: primaryHl.lock_in_end,
              lease_expiry: primaryHl.end_date,
              security_deposit_held: primaryHl.security_deposit_held,
              escalation_clause: primaryHl.escalation_clause,
            }
          : null,
        payables_schedule: payablesSchedule,
        member_plans: memberPlansDetail,
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to fetch head leases", message: err.message },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_HL_WRITE_ROLES = new Set([
      "owner",
      "org_admin",
      "owner_principal",
      "client_principal",
      "asset_manager",
      "property_manager",
      "finance_manager",
      "finance_checker",
      "finance_controller",
      "finance",
      "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_HL_WRITE_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json();

    if (body.action === "create_head_lease") {
      const propertyId = String(body.property_id || "").trim();
      const masterLandlord = String(body.master_landlord_name || "").trim();
      const monthlyRent = Number(body.monthly_rent || 0);
      const monthlyCam = Number(body.monthly_cam || 0);
      const areaSqft = Number(body.area_sqft || 0);
      const securityDeposit = Number(body.security_deposit || 0);
      const startDate = String(body.start_date || "").trim();
      const endDate = String(body.end_date || "").trim();
      const escalationPct = Number(body.escalation_pct || 0);

      if (!propertyId || !masterLandlord || monthlyRent <= 0 || !startDate || !endDate) {
        return NextResponse.json(
          { error: "Property, Master Landlord Name, Start/End dates, and positive Monthly Head-Lease Rent are required." },
          { status: 422 }
        );
      }

      const [propRow] = await db
        .select()
        .from(property)
        .where(and(eq(property.id, propertyId), sql`${property.deleted_at} IS NULL`))
        .limit(1);
      if (!propRow) {
        return NextResponse.json({ error: "Property not found" }, { status: 404 });
      }
      if (!auth.isSuperAdmin && !scope.canAccessPropertyRecord({ recordOrgId: propRow.org_id, propertyId: propRow.id })) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }

      const orgId = propRow.org_id;
      const clientAccountId = propRow.client_account_id;
      await ensureTenantOrgRecord(orgId, clientAccountId, auth.userEmail);

      // Find or create a building + space anchor for the head lease on this property
      let [bldg] = await db
        .select()
        .from(building)
        .where(and(eq(building.property_id, propRow.id), sql`${building.deleted_at} IS NULL`))
        .limit(1);
      if (!bldg) {
        [bldg] = await db
          .insert(building)
          .values({
            org_id: orgId,
            client_account_id: clientAccountId,
            property_id: propRow.id,
            building_name: `${propRow.property_name} Main Building`,
            building_code: `BLD-${propRow.property_code}-01`,
            total_area_sqft: propRow.total_leasable_area_sqft,
          })
          .returning();
      }
      let [sp] = await db
        .select()
        .from(space)
        .where(and(eq(space.building_id, bldg.id), sql`${space.deleted_at} IS NULL`))
        .limit(1);
      if (!sp) {
        [sp] = await db
          .insert(space)
          .values({
            org_id: orgId,
            client_account_id: clientAccountId,
            building_id: bldg.id,
            space_name: `${propRow.property_name} Master Premises`,
            space_code: `SP-${propRow.property_code}-HL`,
            chargeable_area_sqft: String(areaSqft || propRow.total_leasable_area_sqft || 0),
            space_type: "entire_building",
            occupancy_status: "vacant",
          })
          .returning();
      }

      // Create/reuse hidden Master Landlord counterparty row (excluded from active Tenant Directory)
      const hlCode = `LL-${crypto.createHash("sha1").update(orgId + "|" + masterLandlord.toLowerCase()).digest("hex").slice(0, 8).toUpperCase()}`;
      let [llOcc] = await db
        .select()
        .from(occupant)
        .where(and(eq(occupant.org_id, orgId), eq(occupant.occupant_code, hlCode)))
        .limit(1);
      if (!llOcc) {
        [llOcc] = await db
          .insert(occupant)
          .values({
            org_id: orgId,
            client_account_id: clientAccountId,
            occupant_code: hlCode,
            occupant_name: masterLandlord,
            occupant_type: "company",
            occupant_status: "inactive",
            source_row_id: JSON.stringify({ is_head_lease_landlord: true, property_id: propRow.id }),
            created_by: auth.userId,
            updated_by: auth.userId,
          })
          .returning();
      }

      const hlContractCode = String(body.contract_code || "").trim() || `HL-${Date.now().toString().slice(-5)}`;
      const hlMeta = {
        master_landlord_name: masterLandlord,
        head_lease_area_sqft: areaSqft || Number(propRow.total_leasable_area_sqft || 0),
        base_rent_rate: monthlyRent,
        escalation_pct: escalationPct,
        escalation_frequency: "Annual",
      };

      const [hlContract] = await db
        .insert(contract)
        .values({
          org_id: orgId,
          client_account_id: clientAccountId,
          space_id: sp.id,
          occupant_id: llOcc.id,
          contract_code: hlContractCode,
          contract_type: "head_lease",
          direction: "payable",
          billing_model: "fixed",
          contract_status: "active",
          approval_status: "approved",
          start_date: startDate,
          end_date: endDate,
          deposit_amount_inr: String(securityDeposit || 0),
          deposit_status: securityDeposit > 0 ? "received" : "pending",
          remarks: `Head-Lease Payable to Master Landlord: ${masterLandlord}`,
          source_row_id: JSON.stringify(hlMeta),
          created_by: auth.userId,
          updated_by: auth.userId,
          version: 1,
        })
        .returning();

      const [rentCharge] = await db
        .insert(contractCharge)
        .values({
          org_id: orgId,
          client_account_id: clientAccountId,
          contract_id: hlContract.id,
          component: "base_rent",
          calc_basis: "fixed",
          rate: String(monthlyRent),
          rate_period: "month",
          quantity_basis: "1",
          invoice_group: "rent",
          start_date: startDate,
          end_date: endDate,
          created_by: auth.userId,
          updated_by: auth.userId,
        })
        .returning();

      if (escalationPct > 0) {
        await db.insert(rentStep).values({
          org_id: orgId,
          client_account_id: clientAccountId,
          contract_charge_id: rentCharge.id,
          step_no: 1,
          effective_date: startDate,
          escalation_type: "percentage",
          rate: String(monthlyRent),
          escalation_value: String(escalationPct),
          status: "applied",
          created_by: auth.userId,
          updated_by: auth.userId,
        });
      }

      if (monthlyCam > 0) {
        await db.insert(contractCharge).values({
          org_id: orgId,
          client_account_id: clientAccountId,
          contract_id: hlContract.id,
          component: "cam",
          calc_basis: "fixed",
          rate: String(monthlyCam),
          rate_period: "month",
          quantity_basis: "1",
          invoice_group: "cam",
          start_date: startDate,
          end_date: endDate,
          created_by: auth.userId,
          updated_by: auth.userId,
        });
      }

      return NextResponse.json({ success: true, data: hlContract }, { status: 201 });
    }

    // Mark payable obligation as settled and persist audit trail (strictly scoped to caller org)
    const { payable_id, payment_reference, paid_date } = body;
    if (!payable_id) {
      return NextResponse.json({ error: "payable_id or create_head_lease action is required" }, { status: 400 });
    }
    const cleanPayableId = String(payable_id).trim();
    const cleanRef = String(payment_reference || "").trim();
    if (!cleanRef) {
      return NextResponse.json({ error: "A valid payment / UTR reference is required to settle a head lease payable." }, { status: 400 });
    }
    // Verify referenced head-lease contract belongs to caller org if payable_id encodes a UUID
    const hlIdMatch = cleanPayableId.match(/^pay-(?:rent|cam)-([0-9a-f-]{36})-/i);
    if (hlIdMatch) {
      const targetContractId = hlIdMatch[1];
      const [hlRow] = await db
        .select({ id: contract.id, org_id: contract.org_id })
        .from(contract)
        .where(and(eq(contract.id, targetContractId), sql`${contract.deleted_at} IS NULL`))
        .limit(1);
      if (!hlRow) {
        return NextResponse.json({ error: "Head lease contract not found" }, { status: 404 });
      }
      if (!auth.isSuperAdmin && hlRow.org_id !== auth.orgId && !scope.authorizedOrgIds.includes(hlRow.org_id)) {
        return NextResponse.json({ error: "Forbidden: Head lease belongs to another organization" }, { status: 403 });
      }
    }
    let actorId: string | null = null;
    try {
      const [uMatch] = await db.select({ id: users.id }).from(users).where(eq(users.id, auth.userId)).limit(1);
      if (uMatch?.id) actorId = uMatch.id;
    } catch {}
    await db.insert(auditLogs).values({
      actorId,
      traceId: `HEADLEASE-SETTLED-${auth.orgId}-${cleanPayableId}-${Date.now()}`,
      module: "Head Leases Payable",
      action: JSON.stringify({
        org_id: auth.orgId,
        payable_id: cleanPayableId,
        payment_reference: cleanRef,
        paid_date: paid_date || new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0],
      }),
      severity: "info",
    });

    return NextResponse.json({
      success: true,
      message: `Payable ${cleanPayableId} marked as settled with reference ${cleanRef}`,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to process head lease request", message: err.message },
      { status: 500 }
    );
  }
}
