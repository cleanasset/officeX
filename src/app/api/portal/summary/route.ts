import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  occupant,
  contract,
  space,
  building,
  property,
  invoice,
  dispute,
  contract_charge,
  rent_step,
  concession,
} from "@/db/rent-roll-schema";
import { getAuthContext } from "@/lib/rent-roll/auth-context";
import {
  extractContractFinancialSnapshot,
  getPortalCookieOccupantId,
  isTenantAuthorizedForOccupant,
  resolveLandlordBankDetails,
} from "@/lib/rent-roll/portal-occupant";
import {
  addDaysYmd,
  getTodayYmdIst,
} from "@/lib/rent-roll/billing/lease-financial-engine";
import { releaseExpiredBufferInvoices } from "@/lib/rent-roll/billing/auto-billing-engine";
import { supabase } from "@/lib/supabase";
import { eq, and, sql, desc, asc, or, inArray, ilike } from "drizzle-orm";

export async function GET(req: NextRequest) {
  try {
    const auth = getAuthContext(req);
    if (!auth.isAuthenticated) {
      return NextResponse.json({ error: "Unauthorized: Sign in required." }, { status: 401 });
    }
    const { searchParams } = new URL(req.url);

    // Allow switching occupant for demo/testing or fetch first active occupant in org
    const requestedOccupantId = searchParams.get("occupant_id");
    const requestedEmail = searchParams.get("email");
    const requestedProp = searchParams.get("prop") || searchParams.get("property_name");
    const isTenant = auth.role === "occupant" || auth.role === "tenant";
    const cleanEmail =
      auth.userEmail &&
      auth.userEmail !== "operations@management.com" &&
      auth.userEmail !== "tenant-portal@occupant.local"
        ? auth.userEmail.trim()
        : "";
    const cleanEmailLower = cleanEmail.toLowerCase();
    const cookieOccId = getPortalCookieOccupantId(req);
    const targetOccId = requestedOccupantId || cookieOccId;

    // 1. Find active occupants/tenancies with property metadata across the commercial portfolio
    const occConditions = [sql`${occupant.deleted_at} IS NULL`];
    if (isTenant) {
      occConditions.push(
        or(
          targetOccId ? eq(occupant.id, targetOccId) : sql`FALSE`,
          cleanEmail ? ilike(occupant.email, cleanEmail) : sql`FALSE`,
          auth.userId ? eq(occupant.id, auth.userId) : sql`FALSE`
        )!
      );
    } else {
      occConditions.push(
        or(
          cleanEmail ? ilike(occupant.email, cleanEmail) : sql`FALSE`,
          requestedOccupantId && auth.orgId ? eq(occupant.org_id, auth.orgId) : sql`FALSE`,
          auth.isSuperAdmin ? sql`TRUE` : sql`FALSE`
        )!
      );
    }

    let allOccupants = await db
      .select({
        id: occupant.id,
        org_id: occupant.org_id,
        occupant_name: occupant.occupant_name,
        occupant_code: occupant.occupant_code,
        email: occupant.email,
        phone: occupant.phone,
        gst_number: occupant.gst_number,
        pan_number: occupant.pan_number,
        industry_sector: occupant.industry_sector,
        is_critical_occupant: occupant.is_critical_occupant,
        occupant_status: occupant.occupant_status,
        address: occupant.address,
        city: occupant.city,
        state: occupant.state,
        property_name: property.property_name,
      })
      .from(occupant)
      .leftJoin(contract, and(eq(contract.occupant_id, occupant.id), sql`${contract.deleted_at} IS NULL`, sql`${contract.contract_status} != 'terminated'`))
      .leftJoin(space, and(eq(contract.space_id, space.id), sql`${space.deleted_at} IS NULL`))
      .leftJoin(building, and(eq(space.building_id, building.id), sql`${building.deleted_at} IS NULL`))
      .leftJoin(property, and(eq(building.property_id, property.id), sql`${property.deleted_at} IS NULL`))
      .where(and(...occConditions));

    // Prioritize occupants with issued invoices ONLY when multiple matching occupants exist
    let occIdsWithInvoices = new Set<string>();
    const candidateOccIds = Array.from(new Set(allOccupants.map((o) => o.id).filter(Boolean)));
    if (candidateOccIds.length > 1) {
      try {
        const issuedInvoices = await db
          .select({ occupant_id: invoice.occupant_id })
          .from(invoice)
          .where(
            and(
              inArray(invoice.occupant_id, candidateOccIds),
              sql`${invoice.status}::text NOT IN ('draft', 'cancelled')`
            )
          );
        occIdsWithInvoices = new Set(issuedInvoices.map((i) => i.occupant_id).filter(Boolean) as string[]);
      } catch (e) {}
    }

    // Sort occupants so those with invoices and active contracts come first
    allOccupants.sort((a, b) => {
      const aWeight = occIdsWithInvoices.has(a.id) ? 2 : (a.property_name ? 1 : 0);
      const bWeight = occIdsWithInvoices.has(b.id) ? 2 : (b.property_name ? 1 : 0);
      return bWeight - aWeight;
    });

    // 0. Explicit check if requested occupant was deactivated or their property deleted (authorized only!)
    if (requestedOccupantId && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(requestedOccupantId)) {
      const [specOcc] = await db
        .select({
          id: occupant.id,
          org_id: occupant.org_id,
          email: occupant.email,
          name: occupant.occupant_name,
          deleted_at: occupant.deleted_at,
          status: occupant.occupant_status,
        })
        .from(occupant)
        .where(eq(occupant.id, requestedOccupantId))
        .limit(1);

      const canInspectSpec =
        specOcc &&
        (auth.isSuperAdmin ||
          (isTenant
            ? isTenantAuthorizedForOccupant(req, auth, specOcc)
            : specOcc.org_id === auth.orgId));

      if (specOcc && canInspectSpec) {
        if (specOcc.deleted_at || specOcc.status === "inactive") {
          return NextResponse.json(
            {
              success: false,
              property_deleted: true,
              account_deactivated: true,
              property_name: "Commercial Asset",
              message: "The property owner has deleted or decommissioned this commercial property. Associated leases and your tenant portal session have been deactivated.",
            },
            { status: 410 }
          );
        }

        // Check if all contracts for this occupant belong to deleted properties
        const allOccupantContracts = await db
          .select({
            propName: property.property_name,
            propDeleted: property.deleted_at,
            contractDeleted: contract.deleted_at,
            contractStatus: contract.contract_status,
          })
          .from(contract)
          .leftJoin(space, eq(contract.space_id, space.id))
          .leftJoin(building, eq(space.building_id, building.id))
          .leftJoin(property, eq(building.property_id, property.id))
          .where(eq(contract.occupant_id, requestedOccupantId));

        if (allOccupantContracts.length > 0) {
          const activeContracts = allOccupantContracts.filter(
            (c) => !c.propDeleted && !c.contractDeleted && c.contractStatus !== "terminated"
          );
          if (activeContracts.length === 0) {
            const propName = allOccupantContracts[0]?.propName || "Commercial Asset";
            return NextResponse.json(
              {
                success: false,
                property_deleted: true,
                account_deactivated: true,
                property_name: propName,
                message: `The property owner has deleted or decommissioned this commercial property (${propName}). Associated leases and your tenant portal session have been deactivated.`,
              },
              { status: 410 }
            );
          }
        }
      }
    }

    // Select targeted occupant strictly based on parameters or credentials
    let currentOccupant: any = null;
    if (isTenant) {
      if (requestedOccupantId) {
        currentOccupant = allOccupants.find((o) => o.id === requestedOccupantId);
        if (!currentOccupant || !isTenantAuthorizedForOccupant(req, auth, currentOccupant)) {
          return NextResponse.json({ error: "Access denied to requested occupant record" }, { status: 403 });
        }
      } else {
        const cookieMatch = cookieOccId ? allOccupants.find((o) => o.id === cookieOccId) : null;
        currentOccupant =
          (cookieMatch && isTenantAuthorizedForOccupant(req, auth, cookieMatch) ? cookieMatch : null) ||
          (cleanEmailLower ? allOccupants.find((o) => o.email?.toLowerCase().trim() === cleanEmailLower) : null) ||
          allOccupants[0] ||
          null;
      }
    } else {
      if (requestedOccupantId) {
        currentOccupant = allOccupants.find((o) => o.id === requestedOccupantId);
        if (!currentOccupant && (auth.orgId || cleanEmail || auth.isSuperAdmin)) {
          const [directOcc] = await db
            .select({
              id: occupant.id,
              org_id: occupant.org_id,
              occupant_name: occupant.occupant_name,
              occupant_code: occupant.occupant_code,
              email: occupant.email,
              phone: occupant.phone,
              gst_number: occupant.gst_number,
              pan_number: occupant.pan_number,
              industry_sector: occupant.industry_sector,
              is_critical_occupant: occupant.is_critical_occupant,
              address: occupant.address,
              city: occupant.city,
              state: occupant.state,
              property_name: property.property_name,
            })
            .from(occupant)
            .leftJoin(contract, and(eq(contract.occupant_id, occupant.id), sql`${contract.deleted_at} IS NULL`))
            .leftJoin(space, eq(contract.space_id, space.id))
            .leftJoin(building, eq(space.building_id, building.id))
            .leftJoin(property, eq(building.property_id, property.id))
            .where(
              and(
                eq(occupant.id, requestedOccupantId),
                ...(auth.isSuperAdmin
                  ? []
                  : [
                      or(
                        auth.orgId ? eq(occupant.org_id, auth.orgId) : sql`FALSE`,
                        cleanEmail ? ilike(occupant.email, cleanEmail) : sql`FALSE`
                      )!,
                    ]),
                sql`${occupant.deleted_at} IS NULL`
              )
            );
          if (directOcc) currentOccupant = directOcc;
        }

        // If requested occupant record has no property/contracts, but a duplicate/sibling record with the same name does, prefer the active one!
        if (currentOccupant && !currentOccupant.property_name) {
          const activeSibling = allOccupants.find(
            (o) => o.occupant_name?.toLowerCase().trim() === currentOccupant.occupant_name?.toLowerCase().trim() && o.property_name
          );
          if (activeSibling) currentOccupant = activeSibling;
        }
      } else if (requestedProp) {
        currentOccupant = allOccupants.find(
          (o) => o.property_name && o.property_name.toLowerCase().includes(requestedProp.toLowerCase().trim())
        );
      } else if (requestedEmail) {
        currentOccupant = allOccupants.find(
          (o) => o.email && o.email.toLowerCase().trim() === requestedEmail.toLowerCase().trim()
        );
      }

      // Resolve by verified tenant email (for dual-role or non-tenant cookies) or allow Super Admin preview
      if (!currentOccupant && allOccupants.length > 0) {
        currentOccupant =
          (cleanEmailLower ? allOccupants.find((o) => o.email?.toLowerCase().trim() === cleanEmailLower) : null) ||
          (auth.isSuperAdmin ? allOccupants[0] : null);
      }
    }

    if (!currentOccupant) {
      // Only return 410 Property Deleted if caller specifically queried an occupant/org with deleted property
      if (requestedOccupantId || (auth.orgId && !isTenant)) {
        const deletedConds = [sql`${property.deleted_at} IS NOT NULL`];
        if (auth.orgId && !auth.isSuperAdmin) {
          deletedConds.push(eq(property.org_id, auth.orgId));
        }
        const [lastDeleted] = await db
          .select({ name: property.property_name })
          .from(property)
          .where(and(...deletedConds))
          .orderBy(desc(property.deleted_at))
          .limit(1);

        if (requestedOccupantId && lastDeleted) {
          return NextResponse.json(
            {
              success: false,
              property_deleted: true,
              account_deactivated: true,
              property_name: lastDeleted.name || "Commercial Property",
              message: `The property owner has deleted or decommissioned this commercial property. Associated leases and your tenant portal session have been deactivated.`,
            },
            { status: 410 }
          );
        }
      }

      return NextResponse.json(
        {
          success: true,
          no_tenant_linked: true,
          occupant: null,
          contracts: [],
          recent_invoices: [],
          reminders: [],
          summary: {
            total_outstanding_inr: 0,
            overdue_count: 0,
            next_due_date: null,
            active_contracts_count: 0,
            open_disputes_count: 0,
          },
        },
        { status: 200 }
      );
    }

    // Deduplicate occupants list by name so each tenant appears once in the dropdown switcher
    const seenNames = new Set<string>();
    const filteredOccupantsList: any[] = [];
    for (const o of allOccupants) {
      const nameKey = (o.occupant_name || "").toLowerCase().trim();
      if (nameKey && !seenNames.has(nameKey)) {
        seenNames.add(nameKey);
        filteredOccupantsList.push(o);
      }
    }

    // Mark tenant as active on OfficeX once they first access their portal
    if (currentOccupant?.id && currentOccupant.occupant_status !== "active") {
      try {
        await db
          .update(occupant)
          .set({ occupant_status: "active" as any, updated_at: new Date() })
          .where(eq(occupant.id, currentOccupant.id));
      } catch (e) {}
    }

    // Only release expired 2-hour buffer drafts that were explicitly queued by owner billing runs (RR-42).
    if (currentOccupant?.org_id) {
      await releaseExpiredBufferInvoices({ orgId: currentOccupant.org_id }).catch(() => {});
    }

    // Find all matching occupant IDs strictly within the same landlord organization
    const matchingOccRows = await db
      .select({ id: occupant.id })
      .from(occupant)
      .where(
        and(
          eq(occupant.org_id, currentOccupant.org_id),
          or(
            eq(occupant.id, currentOccupant.id),
            ilike(occupant.occupant_name, currentOccupant.occupant_name.trim())
          ),
          sql`${occupant.deleted_at} IS NULL`
        )
      );
    const matchingOccupantIds = Array.from(new Set([currentOccupant.id, ...matchingOccRows.map((r) => r.id)]));

    // 2. Fetch Active Contracts for this occupant
    const rawContracts = await db
      .select({
        contract_id: contract.id,
        contract_code: contract.contract_code,
        start_date: contract.start_date,
        end_date: contract.end_date,
        commencement_date: contract.commencement_date,
        lock_in_period_days: contract.lock_in_period_days,
        deposit_status: contract.deposit_status,
        source_row_id: contract.source_row_id,
        status: contract.contract_status,
        deposit_held: contract.deposit_amount_inr,
        notice_period_days: contract.notice_period_days,
        space_name: space.space_name,
        space_code: space.space_code,
        chargeable_area_sqft: space.chargeable_area_sqft,
        carpet_area_sqft: space.carpet_area_sqft,
        building_name: building.building_name,
        property_name: property.property_name,
        property_city: property.city,
        property_state: property.state,
      })
      .from(contract)
      .leftJoin(space, and(eq(contract.space_id, space.id), sql`${space.deleted_at} IS NULL`))
      .leftJoin(building, and(eq(space.building_id, building.id), sql`${building.deleted_at} IS NULL`))
      .leftJoin(property, and(eq(building.property_id, property.id), sql`${property.deleted_at} IS NULL`))
      .where(
        and(
          inArray(contract.occupant_id, matchingOccupantIds),
          sql`${contract.deleted_at} IS NULL`,
          sql`${contract.contract_status} != 'terminated'`
        )
      )
      .orderBy(desc(contract.start_date));

    const activeContractIds = rawContracts.map((c) => c.contract_id);
    const contractChargesAll = activeContractIds.length
      ? await db
          .select()
          .from(contract_charge)
          .where(
            and(
              inArray(contract_charge.contract_id, activeContractIds),
              sql`${contract_charge.deleted_at} IS NULL`
            )
          )
      : [];
    const chargeIdsAll = contractChargesAll.map((ch) => ch.id);
    const contractStepsAll = chargeIdsAll.length
      ? await db
          .select()
          .from(rent_step)
          .where(
            and(
              inArray(rent_step.contract_charge_id, chargeIdsAll),
              sql`${rent_step.deleted_at} IS NULL`
            )
          )
          .orderBy(asc(rent_step.step_no))
      : [];
    const contractConcessionsAll = activeContractIds.length
      ? await db
          .select()
          .from(concession)
          .where(
            and(
              inArray(concession.contract_id, activeContractIds),
              sql`${concession.deleted_at} IS NULL`
            )
          )
      : [];

    const contracts = rawContracts.map((c) => {
      const cCharges = contractChargesAll.filter((ch) => ch.contract_id === c.contract_id);
      const cChargeIds = new Set(cCharges.map((ch) => ch.id));
      const cSteps = contractStepsAll.filter((st) => st.contract_charge_id && cChargeIds.has(st.contract_charge_id));
      const cConcs = contractConcessionsAll.filter((co) => co.contract_id === c.contract_id);
      const areaSqft = Number(c.chargeable_area_sqft || c.carpet_area_sqft || 0);
      const snap = extractContractFinancialSnapshot({
        contractRow: c,
        spaceAreaSqft: areaSqft,
        charges: cCharges,
        rentSteps: cSteps,
        concessions: cConcs,
      });
      return {
        ...c,
        monthly_base_rent_inr: snap.monthly_base_rent_inr,
        monthly_cam_inr: snap.monthly_cam_inr,
        escalation_pct: snap.escalation_pct,
        escalation_percent: snap.escalation_pct,
        escalation_frequency: snap.escalation_frequency,
        next_escalation: snap.next_escalation,
        lock_in_months: snap.lock_in_months,
        lock_in_end_date: snap.lock_in_end_date,
        fitout_days: snap.fitout_days,
        fitout_start_date: snap.fitout_start_date,
        fitout_end_date: snap.fitout_end_date,
        rcd_date: snap.rcd_date,
        cam_payable_during_fitout: snap.cam_payable_during_fitout,
        is_fitout_active: snap.is_fitout_active,
        billing_entity_name: snap.billing_entity_name,
      };
    });

    // If no active contracts exist, check if the tenant's property was decommissioned
    if (contracts.length === 0) {
      const [deletedLease] = await db
        .select({ propName: property.property_name })
        .from(contract)
        .leftJoin(space, eq(contract.space_id, space.id))
        .leftJoin(building, eq(space.building_id, building.id))
        .leftJoin(property, eq(building.property_id, property.id))
        .where(
          and(
            inArray(contract.occupant_id, matchingOccupantIds),
            or(
              sql`${property.deleted_at} IS NOT NULL`,
              sql`${contract.deleted_at} IS NOT NULL`,
              eq(contract.contract_status, "terminated")
            )
          )
        )
        .limit(1);

      if (deletedLease) {
        const pName = deletedLease.propName || currentOccupant.property_name || "Commercial Property";
        return NextResponse.json(
          {
            success: false,
            property_deleted: true,
            account_deactivated: true,
            property_name: pName,
            message: `The property owner has deleted or decommissioned this commercial property (${pName}). Associated leases and your tenant portal session have been deactivated.`,
          },
          { status: 410 }
        );
      }
    }

    // 3. Fetch Invoices for this occupant (by occupant ID or contract ID)
    const contractIds = contracts.map((c) => c.contract_id);
    const invoiceConditions = [
      or(
        inArray(invoice.occupant_id, matchingOccupantIds),
        contractIds.length > 0 ? inArray(invoice.contract_id, contractIds) : sql`FALSE`
      )!,
    ];

    const occupantInvoices = await db
      .select()
      .from(invoice)
      .where(
        and(
          ...invoiceConditions,
          sql`${invoice.status}::text NOT IN ('draft', 'cancelled')`
        )
      )
      .orderBy(desc(invoice.invoice_date));

    // 4. Calculate Financial KPIs (IST calendar dates)
    const todayStr = getTodayYmdIst();
    const in7Days = addDaysYmd(todayStr, 7);

    let totalOutstanding = 0;
    let overdueCount = 0;
    let overdueAmount = 0;
    let due7Count = 0;
    let due7Amount = 0;
    let nextDueDate: string | null = null;

    const unpaidInvoices = occupantInvoices.filter((inv) => {
      const bal = Number(inv.balance_due) || 0;
      return bal > 0 && inv.status !== "draft" && inv.status !== "cancelled";
    });

    for (const inv of unpaidInvoices) {
      const bal = Number(inv.balance_due) || 0;
      totalOutstanding += bal;

      const dueDate = inv.due_date ? String(inv.due_date).split("T")[0] : "";
      if (dueDate) {
        if (!nextDueDate || dueDate < nextDueDate) {
          nextDueDate = dueDate;
        }

        if (dueDate < todayStr) {
          overdueCount++;
          overdueAmount += bal;
        } else if (dueDate <= in7Days) {
          due7Count++;
          due7Amount += bal;
        }
      }
    }

    // 5. Open Disputes count
    const openDisputes = await db
      .select({ id: dispute.id })
      .from(dispute)
      .where(
        and(
          eq(dispute.occupant_id, currentOccupant.id),
          or(eq(dispute.dispute_status, "open"), eq(dispute.dispute_status, "under_investigation")),
          sql`${dispute.deleted_at} IS NULL`
        )
      );

    // If no active contracts exist, check if the tenant's property was decommissioned
    if (contracts.length === 0) {
      const [deletedLease] = await db
        .select({ propName: property.property_name })
        .from(contract)
        .leftJoin(space, eq(contract.space_id, space.id))
        .leftJoin(building, eq(space.building_id, building.id))
        .leftJoin(property, eq(building.property_id, property.id))
        .where(
          and(
            inArray(contract.occupant_id, matchingOccupantIds),
            or(
              sql`${property.deleted_at} IS NOT NULL`,
              sql`${contract.deleted_at} IS NOT NULL`,
              eq(contract.contract_status, "terminated")
            )
          )
        )
        .limit(1);

      if (deletedLease) {
        const pName = deletedLease.propName || currentOccupant.property_name || "Commercial Property";
        return NextResponse.json(
          {
            success: false,
            property_deleted: true,
            account_deactivated: true,
            property_name: pName,
            message: `The property owner has deleted or decommissioned this commercial property (${pName}). Associated leases and your tenant portal session have been deactivated.`,
          },
          { status: 410 }
        );
      }
    }

    // 6. Generate Contextual Notices & Live PM Reminders (§T-01)
    const notices: any[] = [];
    let activeReminders: any[] = [];

    try {
      const remindersRes = await db.execute(sql`
        SELECT id, target_name, property_name, invoice_number, amount_inr, sender_name, sender_role, title, message, status, is_read, created_at 
        FROM tenant_reminders 
        WHERE org_id = ${currentOccupant.org_id}
          AND LOWER(TRIM(COALESCE(target_name, ''))) = LOWER(TRIM(${currentOccupant.occupant_name}))
        ORDER BY created_at DESC 
        LIMIT 5
      `);
      activeReminders = remindersRes.rows;
    } catch (e) {
      console.warn("tenant_reminders query error:", e);
    }

    if (activeReminders.length > 0) {
      activeReminders.forEach((r: any) => {
        notices.unshift({
          id: `reminder-${r.id}`,
          type: "urgent",
          title: `⚠️ ${r.title || "Payment Reminder from Property Operations"}`,
          description: r.message,
          link: "/portal/invoices?action=pay",
          sender: r.sender_name || "Property Operations",
          created_at: r.created_at,
          is_active_reminder: true,
        });
      });
    }

    if (overdueCount > 0) {
      notices.push({
        id: "notice-overdue",
        type: "warning",
        title: "Immediate Payment Reminder",
        description: `You have ${overdueCount} overdue invoice${overdueCount > 1 ? "s" : ""} totaling ₹${overdueAmount.toLocaleString("en-IN")}. Please settle promptly to prevent service disruption.`,
        link: "/portal/invoices",
      });
    }

    const primaryContract = contracts[0] || null;
    if (primaryContract?.is_fitout_active) {
      notices.push({
        id: "notice-fitout",
        type: "info",
        title: "Rent-Free Fit-out Period Active",
        description: `Fit-out window active (${primaryContract.fitout_start_date} to ${primaryContract.fitout_end_date}). ${primaryContract.cam_payable_during_fitout ? "CAM charges apply during fit-out." : "Base rent and CAM are waived during fit-out."} Billing begins ${primaryContract.rcd_date || primaryContract.start_date}.`,
        link: "/portal/contract",
      });
    }

    if (primaryContract && Number(primaryContract.escalation_pct || 0) > 0) {
      notices.push({
        id: "notice-escalation",
        type: "info",
        title: "Scheduled Escalation Notice",
        description: `${primaryContract.escalation_frequency || "Annual"} contractual rate revision (+${primaryContract.escalation_pct}%) is scheduled per lease terms.${primaryContract.next_escalation?.effective_date ? ` Next effective: ${primaryContract.next_escalation.effective_date}.` : ""}`,
        link: "/portal/contract",
      });
    }

    notices.push({
      id: "notice-insurance",
      type: "info",
      title: "Annual Compliance Verification",
      description: "Please upload your updated Tenant Fire & Public Liability Insurance certificate when required by building management.",
      link: "/portal/documents",
    });

    // Query official landlord SPV bank coordinates strictly scoped to this occupant's org
    const landlordBank = await resolveLandlordBankDetails(
      currentOccupant.org_id,
      primaryContract?.billing_entity_name || null
    );

    // Scope owner subscription check strictly to THIS occupant's landlord organization (never global!)
    let isOwnerSubscribed = false;
    try {
      const nowIso = new Date().toISOString();
      const orgIdToCheck = currentOccupant.org_id;
      const memberRows = orgIdToCheck
        ? await db.execute(sql`
            SELECT DISTINCT LOWER(u.email) AS email, m.user_id
            FROM organization_memberships m
            LEFT JOIN users u ON u.id = m.user_id
            WHERE m.organization_id = ${orgIdToCheck}
              AND m.role IN ('owner', 'org_admin', 'owner_principal', 'client_principal')
          `).catch(() => ({ rows: [] as any[] }))
        : { rows: [] as any[] };
      const ownerEmails = new Set<string>(
        (memberRows.rows || []).map((r: any) => String(r.email || "").toLowerCase()).filter(Boolean)
      );

      if (ownerEmails.size > 0) {
        const emailList = Array.from(ownerEmails);
        const { data: subData } = await supabase
          .from("user_subscriptions")
          .select("id, user_email, status, ends_at")
          .eq("status", "active")
          .in("user_email", emailList)
          .gt("ends_at", nowIso)
          .limit(1);

        if (subData && subData.length > 0) {
          isOwnerSubscribed = true;
        } else {
          const { data: kvData } = await supabase
            .from("system_kv_store")
            .select("data")
            .eq("key", "officex_user_subscriptions")
            .maybeSingle();

          const subsMap = (kvData?.data as Record<string, any>) || {};
          isOwnerSubscribed = emailList.some((em) => subsMap[em]?.status === "active");
        }
      }
    } catch (e) {
      console.warn("Portal summary subscription check error:", e);
    }

    return NextResponse.json({
      success: true,
      owner_subscribed: isOwnerSubscribed,
      owner_subscription_message: isOwnerSubscribed
        ? ""
        : "Rent roll is not yet subscribed by the property owner",
      occupant: currentOccupant,
      contracts: contracts,
      landlord_bank_details: landlordBank,
      summary: {
          total_outstanding_inr: Math.round(totalOutstanding * 100) / 100,
          next_due_date: nextDueDate || null,
          overdue_count: overdueCount,
          overdue_amount_inr: Math.round(overdueAmount * 100) / 100,
          due_7_days_count: due7Count,
          due_7_days_amount_inr: Math.round(due7Amount * 100) / 100,
          current_cycle_amount_inr: unpaidInvoices.length > 0 ? Number(unpaidInvoices[0].gross_total || totalOutstanding) : 0,
          current_cycle_due_date: nextDueDate || null,
          security_deposit_held_inr: Number(contracts[0]?.deposit_held || 0),
          breakdown: unpaidInvoices.length > 0 ? {
            base_rent_inr: Number(unpaidInvoices[0].base_rent || 0),
            cam_charges_inr: Number(unpaidInvoices[0].cam_charges || 0),
            utility_charges_inr: Number(unpaidInvoices[0].utility_charges || 0),
            gst_amount_inr: Number(unpaidInvoices[0].gst_amount || 0),
            gross_total_inr: Number(unpaidInvoices[0].gross_total || 0),
          } : null,
          open_disputes_count: openDisputes.length,
        },
        recent_invoices: occupantInvoices.slice(0, 5),
        notices,
        reminders: activeReminders,
      });
  } catch (err: any) {
    console.error("GET /api/portal/summary error:", err);
    return NextResponse.json({ error: err?.message || "Internal server error" }, { status: 500 });
  }
}
