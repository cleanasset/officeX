import { db } from "@/db";
import { alertNotifications } from "@/db/schema";
import {
  building,
  contract,
  occupant,
  property,
  space,
} from "@/db/rent-roll-schema";
import { and, eq } from "drizzle-orm";
import {
  sendBillingDisputeEmail,
  sendDisputeResolutionEmail,
} from "@/lib/email-service";
import { resolveOwnerRecipientEmails } from "@/lib/rent-roll/billing/auto-billing-engine";
import { parsePropertyDelegationMeta } from "@/lib/rent-roll/delegation-access";
import { getTodayYmdIst } from "@/lib/rent-roll/billing/lease-financial-engine";
import { getCanonicalAppUrl } from "@/lib/app-url";

const REASON_LABELS: Record<string, string> = {
  incorrect_rate: "Incorrect Base Rate per sq.ft.",
  incorrect_amount: "Incorrect Quantity / Chargeable Area",
  meter_mismatch: "Meter Reading or Electricity Tariff Mismatch",
  cam_pool_discrepancy: "CAM or Maintenance Pool Overcharge",
  already_paid: "Already Paid / Bank UTR Not Credited",
  service_issue: "Service Downtime / Concession Request",
  tax_mismatch: "GSTIN / TDS Withholding Tax Mismatch",
  other: "Other Commercial Discrepancy",
};

function pmScopeCoversInvoice(params: {
  sourceRowId?: string | null;
  occupantName?: string | null;
  spaceName?: string | null;
  floorName?: string | null;
}): { managerEmail: string; managerName: string } | null {
  const meta = parsePropertyDelegationMeta(params.sourceRowId);
  if (!meta.has_delegated_manager || !meta.manager_email) return null;

  if (meta.delegation_scope === "specific_tenants") {
    const hasTenants = meta.managed_tenant_names.length > 0;
    const hasFloors = meta.managed_floors.length > 0;
    if (hasTenants || hasFloors) {
      const occLower = (params.occupantName || "").trim().toLowerCase();
      const flLower = `${params.floorName || ""} ${params.spaceName || ""}`
        .trim()
        .toLowerCase();
      const tenantMatch =
        hasTenants &&
        Boolean(occLower) &&
        meta.managed_tenant_names.some(
          (t) => occLower.includes(t) || t.includes(occLower)
        );
      const floorMatch =
        hasFloors &&
        Boolean(flLower) &&
        meta.managed_floors.some((f) => flLower.includes(f));
      if (!tenantMatch && !floorMatch) {
        return null;
      }
    }
  }

  return {
    managerEmail: meta.manager_email.trim().toLowerCase(),
    managerName: meta.manager_name || "Delegated Property Manager",
  };
}

/**
 * Resolves property, occupant, Owner & Delegated Third-Party Manager recipients,
 * inserts a persistent critical alert notification, and dispatches real emails.
 */
export async function notifyPartiesOnDisputeRaised(params: {
  disputeRow: {
    id: string;
    org_id: string;
    dispute_code: string;
    dispute_type: string;
    dispute_reason: string;
    invoice_id: string;
    contract_id: string | null;
    occupant_id: string | null;
  };
  invoiceRow: {
    id: string;
    org_id: string | null;
    invoice_number: string;
    gross_total: string | number | null;
    property_id?: string | null;
    contract_id?: string | null;
    occupant_id?: string | null;
    created_by?: string | null;
  };
  reasonCode?: string;
  description: string;
  disputedAmount?: number | null;
  attachmentName?: string | null;
  slaDeadline?: string;
}): Promise<{
  notificationCreated: boolean;
  emailedRecipients: string[];
  ownerEmails: string[];
  delegatedManagerEmails: string[];
}> {
  const { disputeRow, invoiceRow } = params;
  const orgId = disputeRow.org_id || invoiceRow.org_id || "";
  const contractId = disputeRow.contract_id || invoiceRow.contract_id || null;
  const occId = disputeRow.occupant_id || invoiceRow.occupant_id || null;

  let propRow: {
    id: string;
    property_name: string;
    source_row_id: string | null;
    created_by: string | null;
  } | null = null;
  let contractCreatedBy: string | null = null;
  let spaceName: string | null = null;
  let floorName: string | null = null;

  if (contractId) {
    const [c] = await db
      .select({
        id: contract.id,
        space_id: contract.space_id,
        created_by: contract.created_by,
      })
      .from(contract)
      .where(eq(contract.id, contractId))
      .limit(1);

    if (c) {
      contractCreatedBy = c.created_by;
      if (c.space_id) {
        const [sp] = await db
          .select({
            space_name: space.space_name,
            floor_name: space.floor_name,
            building_id: space.building_id,
          })
          .from(space)
          .where(eq(space.id, c.space_id))
          .limit(1);
        if (sp) {
          spaceName = sp.space_name;
          floorName = sp.floor_name ? String(sp.floor_name) : null;
          if (sp.building_id) {
            const [bld] = await db
              .select({ property_id: building.property_id })
              .from(building)
              .where(eq(building.id, sp.building_id))
              .limit(1);
            if (bld?.property_id) {
              const [p] = await db
                .select({
                  id: property.id,
                  property_name: property.property_name,
                  source_row_id: property.source_row_id,
                  created_by: property.created_by,
                })
                .from(property)
                .where(eq(property.id, bld.property_id))
                .limit(1);
              if (p) propRow = p;
            }
          }
        }
      }
    }
  }

  if (!propRow && invoiceRow.property_id) {
    const [p] = await db
      .select({
        id: property.id,
        property_name: property.property_name,
        source_row_id: property.source_row_id,
        created_by: property.created_by,
      })
      .from(property)
      .where(eq(property.id, invoiceRow.property_id))
      .limit(1);
    if (p) propRow = p;
  }

  let occupantName = "Corporate Tenant";
  if (occId) {
    const [occ] = await db
      .select({ occupant_name: occupant.occupant_name })
      .from(occupant)
      .where(eq(occupant.id, occId))
      .limit(1);
    if (occ?.occupant_name) occupantName = occ.occupant_name;
  }

  const propertyName = propRow?.property_name || "Commercial Property";
  const reasonLabel =
    (params.reasonCode && REASON_LABELS[params.reasonCode]) ||
    REASON_LABELS[disputeRow.dispute_type] ||
    disputeRow.dispute_type.replace(/_/g, " ");

  const amtNum =
    params.disputedAmount && Number.isFinite(Number(params.disputedAmount))
      ? Number(params.disputedAmount)
      : null;
  const invGrossNum = invoiceRow.gross_total ? Number(invoiceRow.gross_total) : null;

  // 1. Persist bell / operational alert notification
  let notificationCreated = false;
  if (orgId) {
    try {
      await db.insert(alertNotifications).values({
        orgId,
        alertType: "dispute",
        title: `Billing Dispute ${disputeRow.dispute_code} · ${invoiceRow.invoice_number}`,
        message: `${occupantName} (${propertyName}) disputed ${invoiceRow.invoice_number}${
          amtNum ? ` for ₹${amtNum.toLocaleString("en-IN")}` : ""
        }: ${reasonLabel}`,
        entityType: "dispute",
        entityId: disputeRow.id,
        severity: "critical",
        isRead: false,
        triggerDate: getTodayYmdIst(),
      });
      notificationCreated = true;
    } catch (alertErr) {
      console.error("[Dispute Notify] Failed to insert alertNotification:", alertErr);
    }
  }

  // 2. Resolve Owner emails + Delegated Third-Party Property Manager emails
  const pmMatch = propRow
    ? pmScopeCoversInvoice({
        sourceRowId: propRow.source_row_id,
        occupantName,
        spaceName,
        floorName,
      })
    : null;

  const ownerResolved = orgId
    ? await resolveOwnerRecipientEmails({
        orgId,
        createdByUserIds: [
          propRow?.created_by,
          contractCreatedBy,
          invoiceRow.created_by,
        ],
      })
    : { emails: [], primaryName: "Property Owner" };

  const ownerEmailSet = new Set(
    ownerResolved.emails.map((e) => e.trim().toLowerCase()).filter(Boolean)
  );
  const pmEmailSet = new Set<string>();
  if (pmMatch?.managerEmail) {
    pmEmailSet.add(pmMatch.managerEmail);
  }

  const reviewUrl = `${getCanonicalAppUrl()}/operate/disputes`;
  const slaDeadline =
    params.slaDeadline ||
    new Date(Date.now() + 7 * 86400000).toISOString().split("T")[0];

  const allRecipients = new Map<
    string,
    { name: string; roleLabel: string }
  >();
  for (const email of ownerEmailSet) {
    allRecipients.set(email, {
      name: ownerResolved.primaryName || "Property Owner",
      roleLabel: "Property Owner",
    });
  }
  for (const email of pmEmailSet) {
    if (!allRecipients.has(email)) {
      allRecipients.set(email, {
        name: pmMatch?.managerName || "Delegated Property Manager",
        roleLabel: "Third-Party Property Manager",
      });
    } else {
      allRecipients.set(email, {
        name: pmMatch?.managerName || ownerResolved.primaryName || "Property Administrator",
        roleLabel: "Owner & Property Manager",
      });
    }
  }

  const emailedRecipients: string[] = [];
  if (allRecipients.size > 0) {
    const results = await Promise.allSettled(
      Array.from(allRecipients.entries()).map(async ([email, info]) => {
        const res = await sendBillingDisputeEmail({
          to: email,
          recipientName: info.name,
          recipientRoleLabel: info.roleLabel,
          disputeCode: disputeRow.dispute_code,
          invoiceNumber: invoiceRow.invoice_number,
          occupantName,
          propertyName,
          disputeTypeLabel: reasonLabel,
          description: params.description,
          disputedAmount: amtNum,
          invoiceGrossTotal: invGrossNum,
          slaDeadline,
          attachmentName: params.attachmentName || null,
          reviewUrl,
        });
        if (res.success && !res.simulated) {
          emailedRecipients.push(email);
        }
      })
    );
    results.forEach((r) => {
      if (r.status === "rejected") {
        console.error("[Dispute Notify] Email send rejection:", r.reason);
      }
    });
  }

  return {
    notificationCreated,
    emailedRecipients,
    ownerEmails: Array.from(ownerEmailSet),
    delegatedManagerEmails: Array.from(pmEmailSet),
  };
}

/**
 * Marks matching dispute bell notifications as read on resolution/rejection
 * and notifies the corporate occupant by email when their email is on file.
 */
export async function notifyOnDisputeUpdated(params: {
  disputeId: string;
  disputeCode: string;
  invoiceNumber: string;
  occupantId: string | null;
  newStatus: string;
  resolution?: string | null;
}) {
  if (params.newStatus === "resolved" || params.newStatus === "rejected") {
    try {
      await db
        .update(alertNotifications)
        .set({ isRead: true })
        .where(
          and(
            eq(alertNotifications.entityType, "dispute"),
            eq(alertNotifications.entityId, params.disputeId)
          )
        );
    } catch (err) {
      console.warn("[Dispute Notify] Failed to mark alert notification read:", err);
    }
  }

  if (
    params.occupantId &&
    (params.newStatus === "resolved" ||
      params.newStatus === "rejected" ||
      params.newStatus === "under_investigation")
  ) {
    try {
      const [occ] = await db
        .select({
          occupant_name: occupant.occupant_name,
          email: occupant.email,
        })
        .from(occupant)
        .where(eq(occupant.id, params.occupantId))
        .limit(1);

      if (occ?.email && occ.email.includes("@")) {
        await sendDisputeResolutionEmail({
          to: occ.email.trim(),
          occupantName: occ.occupant_name || "Corporate Tenant",
          disputeCode: params.disputeCode,
          invoiceNumber: params.invoiceNumber,
          newStatus: params.newStatus,
          resolution: params.resolution,
          portalUrl: `${getCanonicalAppUrl()}/portal/disputes`,
        });
      }
    } catch (err) {
      console.warn("[Dispute Notify] Failed to email occupant update:", err);
    }
  }
}
