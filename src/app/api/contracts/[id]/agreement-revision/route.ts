import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  contract,
  contractCharge,
  rentStep,
  concession,
  occupant,
  space,
  building,
  property,
} from "@/db/schema";
import { validateSpaceOverlap } from "@/db/validation";
import { eq, and, sql, inArray, asc } from "drizzle-orm";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { verifyApiAuth } from "@/lib/api-auth-guard";
import { extractContractFinancialSnapshot } from "@/lib/rent-roll/portal-occupant";
import { parseContractFinancialMeta } from "@/lib/rent-roll/billing/lease-financial-engine";
import {
  applyContractAmendmentWithRecalculation,
  resolveAmendedContractTerms,
} from "@/lib/rent-roll/contract-recalculation";

function isVerifiedSuperAdmin(req: Request, auth: ReturnType<typeof getAuthContext>): boolean {
  const cookieAuth = verifyApiAuth(req);
  if (!cookieAuth.authenticated || !cookieAuth.isAdmin) {
    return false;
  }
  return Boolean(auth.isAuthenticated && auth.isSuperAdmin);
}

function parseRemarksContainer(raw?: string | null): Record<string, any> {
  if (!raw || typeof raw !== "string") return {};
  const trimmed = raw.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === "object" ? parsed : { legacy_notes: raw };
    } catch {
      return { legacy_notes: raw };
    }
  }
  return { legacy_notes: raw };
}

/**
 * Commercial Agreement Customization & Admin Approval Workflow
 * - Property Owners submit contract date, commercial term, & clause revisions
 * - Saved revisions wait in `pending_admin_approval` without modifying live contracts
 * - Only OfficeX Super Admin can approve/reject, triggering full cascade recalculation
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json(
        { error: "Authentication required to load contract revision" },
        { status: 401 }
      );
    }

    const auth = getAuthContext(req);
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const [c] = await db
      .select()
      .from(contract)
      .where(and(eq(contract.id, id), sql`${contract.deleted_at} IS NULL`))
      .limit(1);

    if (!c) {
      return NextResponse.json({ error: "Contract not found" }, { status: 404 });
    }

    const isSuper = isVerifiedSuperAdmin(req, auth);
    let isAllowed = isSuper || c.org_id === auth.orgId;
    if (!isAllowed && (auth.role === "occupant" || auth.role === "tenant") && c.occupant_id) {
      const [occ] = await db
        .select({ email: occupant.email })
        .from(occupant)
        .where(eq(occupant.id, c.occupant_id))
        .limit(1);
      if (occ?.email && auth.userEmail && occ.email.toLowerCase() === auth.userEmail.toLowerCase()) {
        isAllowed = true;
      }
    }
    if (!isAllowed && c.space_id) {
      const scope = await resolveWorkspaceDelegationScope(auth);
      if (scope.hasDelegatedAccess) {
        const [propCtx] = await db
          .select({
            propertyId: property.id,
            floorName: space.floor_name,
            spaceName: space.space_name,
          })
          .from(space)
          .leftJoin(building, eq(space.building_id, building.id))
          .leftJoin(property, eq(building.property_id, property.id))
          .where(eq(space.id, c.space_id))
          .limit(1);
        const [occCtx] = c.occupant_id
          ? await db
              .select({ occupantName: occupant.occupant_name })
              .from(occupant)
              .where(eq(occupant.id, c.occupant_id))
              .limit(1)
          : [];
        isAllowed = scope.canAccessPropertyRecord({
          recordOrgId: c.org_id,
          propertyId: propCtx?.propertyId,
          occupantName: occCtx?.occupantName,
          floorName: propCtx?.floorName,
          spaceName: propCtx?.spaceName,
        });
      }
    }

    if (!isAllowed) {
      return NextResponse.json({ error: "Access denied to this contract" }, { status: 403 });
    }

    const [charges, concs, spRows] = await Promise.all([
      db
        .select()
        .from(contractCharge)
        .where(and(eq(contractCharge.contract_id, c.id), sql`${contractCharge.deleted_at} IS NULL`)),
      db
        .select()
        .from(concession)
        .where(and(eq(concession.contract_id, c.id), sql`${concession.deleted_at} IS NULL`)),
      c.space_id
        ? db.select().from(space).where(eq(space.id, c.space_id)).limit(1)
        : Promise.resolve([]),
    ]);

    const chargeIds = charges.map((ch) => ch.id);
    const steps =
      chargeIds.length > 0
        ? await db
            .select()
            .from(rentStep)
            .where(and(inArray(rentStep.contract_charge_id, chargeIds), sql`${rentStep.deleted_at} IS NULL`))
            .orderBy(asc(rentStep.step_no))
        : [];

    const positiveStep = steps.find((s) => Number(s.escalation_value || 0) > 0) || null;
    const resolved = resolveAmendedContractTerms({
      existingContract: {
        start_date: c.start_date,
        end_date: c.end_date,
        commencement_date: c.commencement_date,
        lock_in_period_days: c.lock_in_period_days,
        notice_period_days: c.notice_period_days,
        contract_status: c.contract_status,
        version: c.version,
        source_row_id: c.source_row_id,
      },
      existingPositiveStep: positiveStep,
    });

    const sp = spRows[0];
    const areaSqft = Number(sp?.chargeable_area_sqft || sp?.carpet_area_sqft || 0);
    const snapshot = extractContractFinancialSnapshot({
      contractRow: c as any,
      spaceAreaSqft: areaSqft,
      charges,
      rentSteps: steps,
      concessions: concs,
    });
    const finMeta = parseContractFinancialMeta(c.source_row_id);

    const parsedRemarks = parseRemarksContainer(c.remarks);
    const revision = parsedRemarks.agreement_revision || null;
    const legacyRemarks = parsedRemarks.notes || parsedRemarks.legacy_notes || "";

    return NextResponse.json({
      success: true,
      contractId: id,
      contractCode: c.contract_code,
      contractStatus: c.contract_status,
      approvalStatus: c.approval_status,
      version: c.version || 1,
      currentTerms: resolved.ok ? resolved.previous : null,
      financialContext: {
        area_sqft: areaSqft,
        monthly_base_rent: snapshot.monthly_base_rent_inr,
        monthly_cam: snapshot.monthly_cam_inr,
        monthly_parking: snapshot.monthly_parking_inr,
        monthly_utility: snapshot.monthly_utility_inr,
        security_deposit: Number(c.deposit_amount_inr || 0),
        tds_policy: finMeta.tds_policy || null,
      },
      revision: revision || {
        status: "none",
        customClauses: [],
        terms: {},
      },
      legacyRemarks,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to fetch agreement revision", message: err.message },
      { status: 500 }
    );
  }
}

/**
 * Property Owner submits Contract Date / Term / Agreement Amendment for OfficeX Admin approval.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json(
        { error: "Authentication required to submit contract revision" },
        { status: 401 }
      );
    }

    const auth = getAuthContext(req);
    if (auth.role === "occupant" || auth.role === "tenant" || auth.role === "auditor") {
      return NextResponse.json(
        { error: "Forbidden: Tenants cannot submit contract amendments" },
        { status: 403 }
      );
    }

    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json();

    const [existing] = await db
      .select()
      .from(contract)
      .where(and(eq(contract.id, id), sql`${contract.deleted_at} IS NULL`))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ error: "Contract not found" }, { status: 404 });
    }

    const isSuper = isVerifiedSuperAdmin(req, auth);
    let canSubmitAmendment = isSuper || existing.org_id === auth.orgId;
    if (!canSubmitAmendment && existing.space_id) {
      const scope = await resolveWorkspaceDelegationScope(auth);
      if (scope.hasDelegatedAccess) {
        const [propCtx] = await db
          .select({
            propertyId: property.id,
            floorName: space.floor_name,
            spaceName: space.space_name,
          })
          .from(space)
          .leftJoin(building, eq(space.building_id, building.id))
          .leftJoin(property, eq(building.property_id, property.id))
          .where(eq(space.id, existing.space_id))
          .limit(1);
        const [occCtx] = existing.occupant_id
          ? await db
              .select({ occupantName: occupant.occupant_name })
              .from(occupant)
              .where(eq(occupant.id, existing.occupant_id))
              .limit(1)
          : [];
        canSubmitAmendment = scope.canAccessPropertyRecord({
          recordOrgId: existing.org_id,
          propertyId: propCtx?.propertyId,
          occupantName: occCtx?.occupantName,
          floorName: propCtx?.floorName,
          spaceName: propCtx?.spaceName,
        });
      }
    }

    if (!canSubmitAmendment) {
      return NextResponse.json(
        { error: "Access denied: Cannot amend contracts belonging to another organization" },
        { status: 403 }
      );
    }

    // Fetch existing rent steps for exact snapshot baseline & validation
    const charges = await db
      .select({ id: contractCharge.id })
      .from(contractCharge)
      .where(and(eq(contractCharge.contract_id, id), sql`${contractCharge.deleted_at} IS NULL`));
    const chargeIds = charges.map((ch) => ch.id);
    const steps =
      chargeIds.length > 0
        ? await db
            .select({
              escalation_value: rentStep.escalation_value,
              cycle_months: rentStep.cycle_months,
            })
            .from(rentStep)
            .where(and(inArray(rentStep.contract_charge_id, chargeIds), sql`${rentStep.deleted_at} IS NULL`))
        : [];
    const positiveStep = steps.find((s) => Number(s.escalation_value || 0) > 0) || null;

    const resolved = resolveAmendedContractTerms({
      existingContract: {
        start_date: existing.start_date,
        end_date: existing.end_date,
        commencement_date: existing.commencement_date,
        lock_in_period_days: existing.lock_in_period_days,
        notice_period_days: existing.notice_period_days,
        contract_status: existing.contract_status,
        version: existing.version,
        source_row_id: existing.source_row_id,
      },
      existingPositiveStep: positiveStep,
      amendment: {
        start_date: body.startDate ?? body.start_date,
        end_date: body.endDate ?? body.end_date,
        commencement_date: body.commencementDate ?? body.commencement_date,
        fitout_days: body.fitoutPeriodDays ?? body.fitout_days,
        cam_payable_during_fitout:
          body.camPayableDuringFitout ?? body.cam_payable_during_fitout,
        lock_in_months: body.lockInMonths ?? body.lock_in_months,
        lock_in_commencement: body.lockInCommencement ?? body.lock_in_commencement,
        notice_period_days: body.noticePeriodDays ?? body.notice_period_days,
        escalation_pct: body.escalationPct ?? body.escalation_pct,
        escalation_frequency: body.escalationFrequency ?? body.escalation_frequency,
        escalation_anchor: body.escalationAnchor ?? body.escalation_anchor,
        payment_terms: body.paymentDueDate ?? body.payment_terms,
        stamp_duty_sharing: body.stampDutySharing ?? body.stamp_duty_sharing,
        car_parking_slots: body.carParkingSlots ?? body.car_parking_slots,
        two_wheeler_slots: body.twoWheelerSlots ?? body.two_wheeler_slots,
      },
    });

    if (!resolved.ok) {
      return NextResponse.json(
        { error: resolved.error, details: resolved.details },
        { status: resolved.status }
      );
    }

    // Verify space does not overlap with another lease on proposed dates
    if (existing.space_id) {
      const others = await db
        .select({
          id: contract.id,
          contract_code: contract.contract_code,
          start_date: contract.start_date,
          end_date: contract.end_date,
          contract_status: contract.contract_status,
        })
        .from(contract)
        .where(
          and(
            eq(contract.org_id, existing.org_id),
            eq(contract.space_id, existing.space_id),
            sql`${contract.deleted_at} IS NULL`
          )
        );
      const overlap = validateSpaceOverlap(others, {
        id: existing.id,
        start_date: resolved.next.start_date,
        end_date: resolved.next.end_date,
      });
      if (!overlap.isValid) {
        return NextResponse.json(
          { error: overlap.errors.map((e) => e.message).join("; "), details: overlap.errors },
          { status: 409 }
        );
      }
    }

    const currentData = parseRemarksContainer(existing.remarks);
    const { previous, next } = resolved;

    const revisionPayload = {
      status: "pending_admin_approval",
      submittedAt: new Date().toISOString(),
      submittedBy: auth.userEmail || body.submittedBy || "Property Owner",
      executionCity: body.executionCity || "Ahmedabad",
      executionState: body.executionState || "Gujarat",
      lessorBoardResolution: body.lessorBoardResolution || "",
      lesseeBoardResolution: body.lesseeBoardResolution || "",
      startDate: next.start_date,
      endDate: next.end_date,
      commencementDate: next.commencement_date,
      fitoutPeriodDays: next.fitout_days,
      camPayableDuringFitout: next.cam_payable_during_fitout,
      lockInMonths: next.lock_in_months,
      lockInCommencement: next.lock_in_commencement,
      lockInEndDate: next.lock_in_end_date,
      noticePeriodDays: next.notice_period_days,
      escalationPct: next.escalation_pct,
      escalationFrequency: next.escalation_frequency,
      escalationAnchor: next.escalation_anchor,
      penalInterestPct: body.penalInterestPct !== undefined ? Number(body.penalInterestPct) : 18,
      paymentDueDate: next.payment_terms,
      stampDutySharing: next.stamp_duty_sharing,
      carParkingSlots: next.car_parking_slots,
      twoWheelerSlots: next.two_wheeler_slots,
      eStampReserveSpace: Boolean(body.eStampReserveSpace),
      customClauses: Array.isArray(body.customClauses) ? body.customClauses : [],
      specialConditions: body.specialConditions || "",
      summaryNotes: body.summaryNotes || "Owner requested contract date / term amendment",
      previousTerms: previous,
      proposedTerms: next,
    };

    currentData.agreement_revision = revisionPayload;

    // Persist ONLY the pending revision draft in `remarks` — live contract remains untouched until Admin approves
    await db
      .update(contract)
      .set({
        remarks: JSON.stringify(currentData),
        updated_at: new Date(),
      })
      .where(eq(contract.id, id));

    return NextResponse.json({
      success: true,
      message: "Amendment request submitted successfully. Live contract remains locked until OfficeX Admin approves.",
      revision: revisionPayload,
      previousTerms: previous,
      proposedTerms: next,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to submit agreement revision", message: err.message },
      { status: 500 }
    );
  }
}

/**
 * OfficeX Super Admin Approves or Rejects Contract Amendment & Triggers Full Cascade Recalculation.
 */
export async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json(
        { error: "Authentication required" },
        { status: 401 }
      );
    }

    const auth = getAuthContext(req);
    if (!isVerifiedSuperAdmin(req, auth)) {
      return NextResponse.json(
        { error: "Forbidden: Only OfficeX Super Admin can approve or reject saved contract revisions." },
        { status: 403 }
      );
    }

    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json();
    const action = body.action === "reject" ? "reject" : "approve";
    const rejectionReason =
      body.rejectionReason || "Revisions did not meet compliance requirements";

    const [existing] = await db
      .select()
      .from(contract)
      .where(and(eq(contract.id, id), sql`${contract.deleted_at} IS NULL`))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ error: "Contract not found" }, { status: 404 });
    }

    const currentData = parseRemarksContainer(existing.remarks);
    const rev = currentData.agreement_revision;
    if (!rev || rev.status === "none") {
      return NextResponse.json(
        { error: "No pending contract revision found for this contract." },
        { status: 404 }
      );
    }

    const reviewerEmail =
      auth.userEmail || verifyApiAuth(req).userEmail || "OfficeX Super Admin";

    if (action === "approve") {
      const updatedRev = {
        ...rev,
        status: "approved",
        reviewedAt: new Date().toISOString(),
        reviewedBy: reviewerEmail,
      };
      currentData.agreement_revision = updatedRev;

      const applied = await applyContractAmendmentWithRecalculation({
        contractId: id,
        amendment: {
          start_date: rev.startDate ?? rev.start_date,
          end_date: rev.endDate ?? rev.end_date,
          commencement_date: rev.commencementDate ?? rev.commencement_date,
          fitout_days: rev.fitoutPeriodDays ?? rev.fitout_days,
          cam_payable_during_fitout:
            rev.camPayableDuringFitout ?? rev.cam_payable_during_fitout,
          lock_in_months: rev.lockInMonths ?? rev.lock_in_months,
          lock_in_commencement: rev.lockInCommencement ?? rev.lock_in_commencement,
          notice_period_days: rev.noticePeriodDays ?? rev.notice_period_days,
          escalation_pct: rev.escalationPct ?? rev.escalation_pct,
          escalation_frequency: rev.escalationFrequency ?? rev.escalation_frequency,
          escalation_anchor: rev.escalationAnchor ?? rev.escalation_anchor,
          payment_terms: rev.paymentDueDate ?? rev.payment_terms,
          stamp_duty_sharing: rev.stampDutySharing ?? rev.stamp_duty_sharing,
          car_parking_slots: rev.carParkingSlots ?? rev.car_parking_slots,
          two_wheeler_slots: rev.twoWheelerSlots ?? rev.two_wheeler_slots,
          remarks: JSON.stringify(currentData),
        },
        actorUserId: auth.userId || null,
        approvedByLabel: reviewerEmail,
        ipAddress: req.headers.get("x-forwarded-for"),
      });

      if (!applied.ok) {
        return NextResponse.json(
          { error: applied.error, details: "details" in applied ? applied.details : undefined },
          { status: applied.status }
        );
      }

      return NextResponse.json({
        success: true,
        status: "approved",
        message: "Contract revision approved by Super Admin. Lease dates, fit-out schedule, charges, and escalation steps recalculated.",
        revision: updatedRev,
        previous: applied.previous,
        next: applied.next,
        cascaded: applied.cascaded,
        contract: applied.contract,
      });
    } else {
      const updatedRev = {
        ...rev,
        status: "rejected",
        rejectionReason,
        reviewedAt: new Date().toISOString(),
        reviewedBy: reviewerEmail,
      };
      currentData.agreement_revision = updatedRev;

      await db
        .update(contract)
        .set({
          remarks: JSON.stringify(currentData),
          updated_at: new Date(),
        })
        .where(eq(contract.id, id));

      return NextResponse.json({
        success: true,
        status: "rejected",
        message: "Contract revision rejected. Live contract calculations remain unchanged.",
        revision: updatedRev,
      });
    }
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to process contract revision", message: err.message },
      { status: 500 }
    );
  }
}
