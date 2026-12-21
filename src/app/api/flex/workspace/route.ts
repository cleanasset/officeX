import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  property,
  workspace_resource,
  coworking_membership,
  resource_booking,
  seat_count,
  contract,
  contractCharge,
} from "@/db/rent-roll-schema";
import { expenses } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  computeCentreContributionAndBreakEven,
  computeFlexSeatBilling,
  round2,
} from "@/lib/rent-roll/billing/advanced-calculations";
import { and, desc, eq, inArray, sql } from "drizzle-orm";

const READ_ROLES = new Set([
  "owner", "org_admin", "owner_principal", "client_principal", "asset_manager",
  "property_manager", "finance_manager", "finance_checker", "finance_controller", "finance", "auditor", "super_admin",
]);
const WRITE_ROLES = new Set([
  "owner", "org_admin", "owner_principal", "client_principal", "asset_manager",
  "property_manager", "finance_manager", "finance_checker", "finance_controller", "finance", "super_admin",
]);

const VALID_RESOURCE_TYPES = new Set(["hot_desk", "dedicated_desk", "private_cabin", "meeting_room", "virtual_office"]);
const VALID_BILLING_BASES = new Set(["contracted", "occupied", "minimum", "hybrid"]);
const VALID_BOOKING_TYPES = new Set(["day_pass", "meeting_room", "printing", "extra_parking"]);

/**
 * Internal Rent Roll Co-Working / Flex Workspace Engine (Phase 6 — V2.1 §5.10, RR-FLX-01..10).
 * Strictly isolated inside Rent Roll org scope — separate from public Office Marketplace bookings.
 */
export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!auth.isSuperAdmin && !READ_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const propertyId = searchParams.get("property_id") || "";
    const period = searchParams.get("period") || new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 7);

    const propCond = [
      auth.isSuperAdmin ? sql`1=1` : eq(workspace_resource.org_id, auth.orgId),
      sql`${workspace_resource.deleted_at} IS NULL`,
      propertyId && propertyId !== "all" ? eq(workspace_resource.property_id, propertyId) : undefined,
    ];
    const resources = await db.select().from(workspace_resource).where(and(...propCond)).orderBy(desc(workspace_resource.created_at));

    const memCond = [
      auth.isSuperAdmin ? sql`1=1` : eq(coworking_membership.org_id, auth.orgId),
      sql`${coworking_membership.deleted_at} IS NULL`,
      propertyId && propertyId !== "all" ? eq(coworking_membership.property_id, propertyId) : undefined,
    ];
    const memberships = await db.select().from(coworking_membership).where(and(...memCond)).orderBy(desc(coworking_membership.created_at));

    const bookCond = [
      auth.isSuperAdmin ? sql`1=1` : eq(resource_booking.org_id, auth.orgId),
      eq(resource_booking.period, period),
      propertyId && propertyId !== "all" ? eq(resource_booking.property_id, propertyId) : undefined,
    ];
    const bookings = await db.select().from(resource_booking).where(and(...bookCond)).orderBy(desc(resource_booking.booking_date));

    const seats = await db
      .select()
      .from(seat_count)
      .where(
        and(
          auth.isSuperAdmin ? sql`1=1` : eq(seat_count.org_id, auth.orgId),
          eq(seat_count.period, period),
          propertyId && propertyId !== "all" ? eq(seat_count.property_id, propertyId) : undefined
        )
      );

    // Map resource hourly rate and bookings per membership
    const resourceById = new Map(resources.map((r) => [r.id, r]));
    const meetingHrsByMem = new Map<string, number>();
    let standaloneBookingRev = 0;
    for (const b of bookings) {
      if (b.booking_type === "meeting_room" && b.membership_id) {
        meetingHrsByMem.set(b.membership_id, (meetingHrsByMem.get(b.membership_id) || 0) + (parseFloat(String(b.quantity || 0)) || 0));
      } else {
        standaloneBookingRev = round2(standaloneBookingRev + (parseFloat(String(b.billable_amount || 0)) || 0));
      }
    }

    const totalSeatCap = resources
      .filter((r) => r.resource_type !== "meeting_room" && r.resource_type !== "virtual_office")
      .reduce((s, r) => s + (Number(r.capacity) || 0), 0);

    let totalOccupiedSeats = 0;
    let totalMemberRevenue = standaloneBookingRev;

    const membershipBillingPreview = memberships.map((m) => {
      const seatRow = seats.find(
        (sc) =>
          (m.contract_id && sc.contract_id === m.contract_id) ||
          (m.occupant_id && sc.occupant_id === m.occupant_id)
      );
      const occupiedSeats = seatRow ? Number(seatRow.occupied_seats) || 0 : Number(m.contracted_seats) || 0;
      const resObj = m.resource_id ? resourceById.get(m.resource_id) : undefined;
      const meetingRate = resObj ? parseFloat(String(resObj.hourly_rate || 0)) || 0 : 0;
      const bookedMeetingHrs = meetingHrsByMem.get(m.id) || 0;
      const calc = computeFlexSeatBilling({
        billing_basis: m.billing_basis,
        contracted_seats: Number(m.contracted_seats) || 0,
        minimum_seats: Number(m.minimum_seats) || 0,
        occupied_seats: occupiedSeats,
        seat_rate: parseFloat(String(m.seat_rate || 0)) || 0,
        base_package_amount: parseFloat(String(m.base_package_amount || 0)) || 0,
        booked_meeting_hours: bookedMeetingHrs,
        included_meeting_hours: parseFloat(String(m.included_meeting_hours || 0)) || 0,
        meeting_room_hourly_rate: meetingRate,
      });
      if (m.resource_id && resourceById.get(m.resource_id)?.resource_type === "virtual_office") {
        // Virtual office clients do not occupy physical desks in F-16 seat occupancy
      } else if (!m.plan_name.toLowerCase().includes("virtual")) {
        totalOccupiedSeats += occupiedSeats;
      }
      totalMemberRevenue = round2(totalMemberRevenue + calc.total_amount);
      return {
        membership_id: m.id,
        member_name: m.member_name,
        plan_name: m.plan_name,
        billing_basis: m.billing_basis,
        inclusions_bundled: m.inclusions_bundled,
        contracted_seats: m.contracted_seats,
        minimum_seats: m.minimum_seats,
        occupied_seats: occupiedSeats,
        booked_meeting_hours: bookedMeetingHrs,
        included_meeting_hours: parseFloat(String(m.included_meeting_hours || 0)) || 0,
        ...calc,
      };
    });

    // Pull real head-lease rent + CAM payable + real monthly expenses for F-23 / F-24
    let headLeaseRent = 0;
    let camPayable = 0;
    let centreOpex = 0;
    try {
      const hlContracts = await db
        .select({ id: contract.id })
        .from(contract)
        .where(
          and(
            auth.isSuperAdmin ? sql`1=1` : eq(contract.org_id, auth.orgId),
            sql`${contract.deleted_at} IS NULL`,
            sql`(${contract.contract_type}::text = 'head_lease' OR ${contract.direction}::text = 'payable')`
          )
        );
      if (hlContracts.length > 0) {
        const hlCharges = await db
          .select()
          .from(contractCharge)
          .where(and(inArray(contractCharge.contract_id, hlContracts.map((h) => h.id)), sql`${contractCharge.deleted_at} IS NULL`));
        for (const ch of hlCharges) {
          if (ch.is_included) continue;
          const r = parseFloat(String(ch.rate || 0)) || 0;
          const q = ch.calc_basis === "fixed" ? 1 : (parseFloat(String(ch.quantity_basis || 1)) || 1);
          const amt = ch.rate_period === "year" ? (r * q) / 12 : r * q;
          if (String(ch.component || "").toLowerCase() === "cam" || String(ch.invoice_group || "").toLowerCase() === "cam") {
            camPayable += amt;
          } else {
            headLeaseRent += amt;
          }
        }
      }
      const expRows = await db
        .select({ amount: expenses.amount, totalAmount: expenses.totalAmount })
        .from(expenses)
        .where(
          and(
            auth.isSuperAdmin ? sql`1=1` : eq(expenses.orgId, auth.orgId),
            propertyId && propertyId !== "all" ? eq(expenses.propertyId, propertyId) : undefined,
            sql`to_char(${expenses.expenseDate}, 'YYYY-MM') = ${period}`
          )
        );
      centreOpex = round2(expRows.reduce((s, e) => s + (parseFloat(String(e.totalAmount || e.amount || 0)) || 0), 0));
    } catch {}

    const centrePnl = computeCentreContributionAndBreakEven({
      total_member_revenue: totalMemberRevenue,
      head_lease_rent_payable: headLeaseRent,
      cam_payable: camPayable,
      centre_opex: centreOpex,
      occupied_seats: totalOccupiedSeats,
      seat_capacity: totalSeatCap,
    });

    return NextResponse.json({
      success: true,
      period,
      resources,
      memberships,
      bookings,
      billing_preview: membershipBillingPreview,
      centre_pnl: {
        total_member_revenue: totalMemberRevenue,
        standalone_booking_revenue: standaloneBookingRev,
        head_lease_rent_payable: round2(headLeaseRent),
        cam_payable: round2(camPayable),
        centre_opex: centreOpex,
        seat_capacity: totalSeatCap,
        occupied_seats: totalOccupiedSeats,
        ...centrePnl,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to load flex workspace data", message: err?.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!auth.isSuperAdmin && !WRITE_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const action = String(body.action || "").trim();
    const propertyId = String(body.property_id || "").trim();

    if (!propertyId) {
      return NextResponse.json({ error: "property_id is required." }, { status: 400 });
    }
    const [propRow] = await db
      .select({ id: property.id, org_id: property.org_id })
      .from(property)
      .where(and(eq(property.id, propertyId), auth.isSuperAdmin ? sql`1=1` : eq(property.org_id, auth.orgId), sql`${property.deleted_at} IS NULL`))
      .limit(1);
    if (!propRow) {
      return NextResponse.json({ error: "Property not found or access denied." }, { status: 404 });
    }

    if (action === "create_resource") {
      const rType = String(body.resource_type || "").trim();
      const name = String(body.name || "").trim();
      if (!VALID_RESOURCE_TYPES.has(rType) || !name) {
        return NextResponse.json({ error: "Valid resource_type and name are required." }, { status: 400 });
      }
      const [created] = await db
        .insert(workspace_resource)
        .values({
          org_id: propRow.org_id,
          property_id: propRow.id,
          space_id: body.space_id || null,
          resource_type: rType,
          name,
          capacity: Math.max(1, Number(body.capacity) || 1),
          hourly_rate: String(Math.max(0, Number(body.hourly_rate) || 0)),
          daily_rate: String(Math.max(0, Number(body.daily_rate) || 0)),
          monthly_rate: String(Math.max(0, Number(body.monthly_rate) || 0)),
          included_credits_per_seat: String(Math.max(0, Number(body.included_credits_per_seat) || 0)),
          status: "active",
          created_by: auth.userId,
        })
        .returning();
      return NextResponse.json({ success: true, resource: created }, { status: 201 });
    }

    if (action === "create_membership") {
      const memberName = String(body.member_name || "").trim();
      const planName = String(body.plan_name || "").trim();
      const basis = String(body.billing_basis || "contracted").trim().toLowerCase();
      const startDate = String(body.start_date || "").trim() || new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
      if (!memberName || !planName || !VALID_BILLING_BASES.has(basis)) {
        return NextResponse.json({ error: "member_name, plan_name, and valid billing_basis are required." }, { status: 400 });
      }
      const [created] = await db
        .insert(coworking_membership)
        .values({
          org_id: propRow.org_id,
          property_id: propRow.id,
          contract_id: body.contract_id || null,
          occupant_id: body.occupant_id || null,
          resource_id: body.resource_id || null,
          member_name: memberName,
          plan_name: planName,
          billing_basis: basis,
          contracted_seats: Math.max(0, Number(body.contracted_seats) || 0),
          minimum_seats: Math.max(0, Number(body.minimum_seats) || 0),
          base_package_amount: String(Math.max(0, Number(body.base_package_amount) || 0)),
          seat_rate: String(Math.max(0, Number(body.seat_rate) || 0)),
          included_meeting_hours: String(Math.max(0, Number(body.included_meeting_hours) || 0)),
          inclusions_bundled: body.inclusions_bundled !== false,
          notice_days: Math.max(0, Number(body.notice_days) || 30),
          rolling_monthly: Boolean(body.rolling_monthly),
          start_date: startDate,
          end_date: body.end_date || null,
          status: "active",
          created_by: auth.userId,
        })
        .returning();
      return NextResponse.json({ success: true, membership: created }, { status: 201 });
    }

    if (action === "log_booking") {
      const bType = String(body.booking_type || "").trim();
      const guestName = String(body.guest_or_member_name || "").trim();
      const bDate = String(body.booking_date || "").trim() || new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
      const qty = Number(body.quantity ?? 1);
      const unitRate = Number(body.unit_rate ?? 0);
      if (!VALID_BOOKING_TYPES.has(bType) || !guestName || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(unitRate) || unitRate < 0) {
        return NextResponse.json({ error: "Valid booking_type, guest_or_member_name, positive quantity, and non-negative unit_rate are required." }, { status: 400 });
      }
      const period = String(body.period || bDate.slice(0, 7));
      const [created] = await db
        .insert(resource_booking)
        .values({
          org_id: propRow.org_id,
          property_id: propRow.id,
          resource_id: body.resource_id || null,
          occupant_id: body.occupant_id || null,
          membership_id: body.membership_id || null,
          guest_or_member_name: guestName,
          booking_type: bType,
          booking_date: bDate,
          period,
          quantity: String(round2(qty)),
          unit_rate: String(round2(unitRate)),
          billable_amount: String(round2(qty * unitRate)),
          source: ["manual", "csv", "api"].includes(String(body.source || "")) ? String(body.source) : "manual",
          status: "logged",
          notes: body.notes ? String(body.notes).slice(0, 250) : null,
          created_by: auth.userId,
        })
        .returning();
      return NextResponse.json({ success: true, booking: created }, { status: 201 });
    }

    return NextResponse.json({ error: "Invalid action. Use create_resource, create_membership, or log_booking." }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to process flex workspace request", message: err?.message }, { status: 500 });
  }
}
