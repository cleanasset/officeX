import { NextResponse } from "next/server";
import { db } from "@/db";
import { property, contract, invoice, alertNotifications } from "@/db/schema";
import { vcVisits, vcVisitors } from "@/db/visitor-compliance-schema";
import { canAccessVisitForRole, getOrgVcSettings } from "@/lib/vc-visitor-helpers";
import {
  collectComplianceAlertsForOrg,
  triggerOpportunisticComplianceReminders,
} from "@/lib/cm-reminder-engine";
import { dispute, occupant, payment } from "@/db/rent-roll-schema";
import {
  marketplaceListings,
  marketplaceOwners,
  marketplaceSiteVisits,
  marketplaceEnquiries,
  marketplaceDeals,
  marketplaceRequirements,
  marketplaceBookings,
  brokerApplications,
} from "@/db/marketplace-schema";
import { eq, and, desc, sql, inArray, or } from "drizzle-orm";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  resolveWorkspaceDelegationScope,
  resolveScopedAccessTargets,
} from "@/lib/rent-roll/delegation-access";
import { releaseExpiredBufferInvoices } from "@/lib/rent-roll/billing/auto-billing-engine";
import { supabase } from "@/lib/supabase";

function formatRelativeTime(dateInput?: string | Date | null): string {
  if (!dateInput) return "Recently";
  const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  if (diffMs < 0) return "Just now";
  const diffMinutes = Math.floor(diffMs / (1000 * 60));
  if (diffMinutes < 1) return "Just now";
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString("en-IN", { month: "short", day: "numeric" });
}

export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const scope = await resolveWorkspaceDelegationScope(auth);
    const notifications: any[] = [];

    const isPlatformAdmin = Boolean(auth.isSuperAdmin);
    const moduleFilter = (new URL(req.url).searchParams.get("module") || "all").toLowerCase().trim();
    const includeRentRollAlerts =
      moduleFilter === "all" || moduleFilter === "rent_roll" || moduleFilter === "operate";
    const includeMarketplaceAlerts =
      moduleFilter === "all" || moduleFilter === "marketplace" || moduleFilter === "admin";
    const includeVisitorAlerts =
      moduleFilter === "all" || moduleFilter === "visitor" || moduleFilter === "vc";
    const includeComplianceAlerts =
      moduleFilter === "all" || moduleFilter === "compliance" || moduleFilter === "cm";

    // =========================================================================
    // FLOW 0: SUPER ADMIN — OFFICE MARKETPLACE NOTIFICATIONS
    // =========================================================================
    if (includeMarketplaceAlerts && isPlatformAdmin) {
      try {
        const pendingSpaces = await db
          .select({
            id: marketplaceListings.id,
            name: marketplaceListings.name,
            city: marketplaceListings.city,
            status: marketplaceListings.status,
            updatedAt: marketplaceListings.updatedAt,
          })
          .from(marketplaceListings)
          .where(inArray(marketplaceListings.status, ["pending_review", "resubmitted"]))
          .orderBy(desc(marketplaceListings.updatedAt))
          .limit(10);

        for (const s of pendingSpaces) {
          const isResub = s.status === "resubmitted";
          notifications.push({
            id: `admin-mp-space-${s.id}`,
            title: `${isResub ? "Resubmitted Space" : "Space Pending Approval"}: ${s.name}`,
            message: `${s.city || "NCR"} listing awaiting Admin verification & publish decision.`,
            tag: "SPACE APPROVAL",
            route: "/admin?tab=marketplace&sub=approvals",
            time: formatRelativeTime(s.updatedAt),
            unread: true,
            severity: "warning",
            timestamp: s.updatedAt || new Date().toISOString(),
          });
        }
      } catch (e) {
        console.warn("Error fetching marketplace pending space notifications:", e);
      }

      try {
        const newEnquiries = await db
          .select({
            id: marketplaceEnquiries.id,
            seekerName: marketplaceEnquiries.seekerName,
            listingName: marketplaceEnquiries.listingName,
            city: marketplaceEnquiries.city,
            createdAt: marketplaceEnquiries.createdAt,
          })
          .from(marketplaceEnquiries)
          .where(eq(marketplaceEnquiries.status, "new"))
          .orderBy(desc(marketplaceEnquiries.createdAt))
          .limit(5);

        for (const enq of newEnquiries) {
          notifications.push({
            id: `admin-mp-enq-${enq.id}`,
            title: `New Seeker Lead: ${enq.seekerName}`,
            message: `${enq.listingName || "Marketplace Space"}${enq.city ? ` · ${enq.city}` : ""}`,
            tag: "LEAD",
            route: "/admin?tab=marketplace&sub=enquiries",
            time: formatRelativeTime(enq.createdAt),
            unread: true,
            severity: "info",
            timestamp: enq.createdAt || new Date().toISOString(),
          });
        }
      } catch (e) {
        console.warn("Error fetching marketplace enquiry notifications:", e);
      }

      try {
        const newReqs = await db
          .select({
            id: marketplaceRequirements.id,
            companyName: marketplaceRequirements.companyName,
            targetCity: marketplaceRequirements.targetCity,
            createdAt: marketplaceRequirements.createdAt,
          })
          .from(marketplaceRequirements)
          .where(eq(marketplaceRequirements.status, "submitted"))
          .orderBy(desc(marketplaceRequirements.createdAt))
          .limit(5);

        for (const reqRow of newReqs) {
          notifications.push({
            id: `admin-mp-req-${reqRow.id}`,
            title: `New Requirement: ${reqRow.companyName || "Enterprise Seeker"}`,
            message: `Custom requirement submitted${reqRow.targetCity ? ` for ${reqRow.targetCity}` : ""}.`,
            tag: "REQUIREMENT",
            route: "/admin?tab=marketplace&sub=requirements",
            time: formatRelativeTime(reqRow.createdAt),
            unread: true,
            severity: "info",
            timestamp: reqRow.createdAt || new Date().toISOString(),
          });
        }
      } catch (e) {
        console.warn("Error fetching marketplace requirement notifications:", e);
      }

      try {
        const pendingBrokers = await db
          .select({
            id: brokerApplications.id,
            companyName: brokerApplications.companyName,
            contactPerson: brokerApplications.contactPerson,
            createdAt: brokerApplications.createdAt,
          })
          .from(brokerApplications)
          .where(eq(brokerApplications.kycStatus, "pending_review"))
          .orderBy(desc(brokerApplications.createdAt))
          .limit(5);

        for (const br of pendingBrokers) {
          notifications.push({
            id: `admin-mp-broker-${br.id}`,
            title: `Broker KYC Pending: ${br.companyName || br.contactPerson || "Partner"}`,
            message: "Review RERA / PAN documents and approve or reject.",
            tag: "BROKER KYC",
            route: "/admin/kyc",
            time: formatRelativeTime(br.createdAt),
            unread: true,
            severity: "warning",
            timestamp: br.createdAt || new Date().toISOString(),
          });
        }
      } catch (e) {
        console.warn("Error fetching pending broker KYC notifications:", e);
      }

      try {
        const paidBookings = await db
          .select({
            id: marketplaceBookings.id,
            bookingCode: marketplaceBookings.bookingCode,
            seekerName: marketplaceBookings.seekerName,
            totalInr: marketplaceBookings.totalInr,
            createdAt: marketplaceBookings.createdAt,
          })
          .from(marketplaceBookings)
          .where(eq(marketplaceBookings.paymentStatus, "paid"))
          .orderBy(desc(marketplaceBookings.createdAt))
          .limit(3);

        for (const bk of paidBookings) {
          notifications.push({
            id: `admin-mp-booking-${bk.id}`,
            title: `Paid Booking: ${bk.bookingCode || "Pass"}`,
            message: `${bk.seekerName || "Guest"} · ₹${Math.round(Number(bk.totalInr || 0)).toLocaleString("en-IN")}`,
            tag: "BOOKING",
            route: "/admin?tab=marketplace&sub=bookings",
            time: formatRelativeTime(bk.createdAt),
            unread: true,
            severity: "info",
            timestamp: bk.createdAt || new Date().toISOString(),
          });
        }
      } catch (e) {
        console.warn("Error fetching marketplace booking notifications:", e);
      }
    }

    // =========================================================================
    // FLOW 0B: BROKER NOTIFICATIONS (Assigned Leads & Brokerage Payouts)
    // =========================================================================
    const cleanBrokerEmail = (auth.userEmail || "").trim().toLowerCase();
    if (
      cleanBrokerEmail &&
      (moduleFilter === "broker" || (!isPlatformAdmin && includeMarketplaceAlerts))
    ) {
      try {
        const assignedEnqs = await db
          .select({
            id: marketplaceEnquiries.id,
            companyName: marketplaceEnquiries.companyName,
            seekerName: marketplaceEnquiries.seekerName,
            listingName: marketplaceEnquiries.listingName,
            city: marketplaceEnquiries.city,
            updatedAt: marketplaceEnquiries.updatedAt,
          })
          .from(marketplaceEnquiries)
          .where(eq(marketplaceEnquiries.brokerEmail, cleanBrokerEmail))
          .orderBy(desc(marketplaceEnquiries.updatedAt))
          .limit(8);

        for (const enq of assignedEnqs) {
          notifications.push({
            id: `broker-lead-${enq.id}`,
            title: `Lead Assigned: ${enq.companyName || enq.seekerName}`,
            message: `${enq.listingName || "Marketplace Requirement"}${enq.city ? ` · ${enq.city}` : ""} — open Client Leads to coordinate.`,
            tag: "LEAD ASSIGNED",
            route: "/broker?tab=leads",
            time: formatRelativeTime(enq.updatedAt),
            unread: true,
            severity: "info",
            timestamp: enq.updatedAt || new Date().toISOString(),
          });
        }
      } catch (e) {
        console.warn("Error fetching broker lead notifications:", e);
      }

      try {
        const paidDeals = await db
          .select({
            id: marketplaceDeals.id,
            clientName: marketplaceDeals.clientName,
            commissionAmount: marketplaceDeals.commissionAmount,
            commissionTxId: marketplaceDeals.commissionTxId,
            updatedAt: marketplaceDeals.updatedAt,
          })
          .from(marketplaceDeals)
          .where(
            and(
              eq(marketplaceDeals.brokerEmail, cleanBrokerEmail),
              eq(marketplaceDeals.commissionPayoutStatus, "paid")
            )
          )
          .orderBy(desc(marketplaceDeals.updatedAt))
          .limit(5);

        for (const d of paidDeals) {
          notifications.push({
            id: `broker-comm-paid-${d.id}`,
            title: `Commission Paid: ₹${Math.round(Number(d.commissionAmount || 0)).toLocaleString("en-IN")}`,
            message: `${d.clientName}${d.commissionTxId ? ` · TX ${d.commissionTxId}` : ""}`,
            tag: "COMMISSION PAID",
            route: "/broker?tab=commissions",
            time: formatRelativeTime(d.updatedAt),
            unread: true,
            severity: "info",
            timestamp: d.updatedAt || new Date().toISOString(),
          });
        }
      } catch (e) {
        console.warn("Error fetching broker commission notifications:", e);
      }
    }

    // =========================================================================
    // FLOW 0C: 1-DAY-BEFORE SITE VISIT REMINDERS (Owner, Broker, Visitor, Admin)
    // =========================================================================
    const currentEmail = (auth.userEmail || "").trim().toLowerCase();
    if (currentEmail && (includeMarketplaceAlerts || moduleFilter === "broker" || moduleFilter === "visits")) {
      try {
        const nowIstMs = Date.now() + 330 * 60 * 1000;
        const todayIst = new Date(nowIstMs).toISOString().split("T")[0];
        const tomorrowIst = new Date(nowIstMs + 86400000).toISOString().split("T")[0];

        // Resolve listings owned by this user so Owners see reminders for their properties
        let ownedListingIds: string[] = [];
        try {
          const myOwners = await db
            .select({ id: marketplaceOwners.id })
            .from(marketplaceOwners)
            .where(eq(marketplaceOwners.email, currentEmail));
          if (myOwners.length > 0) {
            const myListings = await db
              .select({ id: marketplaceListings.id })
              .from(marketplaceListings)
              .where(inArray(marketplaceListings.marketplaceOwnerId, myOwners.map((o) => o.id)));
            ownedListingIds = myListings.map((l) => l.id);
          }
        } catch {}

        const upcomingVisits = await db
          .select({
            id: marketplaceSiteVisits.id,
            listingId: marketplaceSiteVisits.listingId,
            visitorName: marketplaceSiteVisits.visitorName,
            visitorEmail: marketplaceSiteVisits.visitorEmail,
            brokerEmail: marketplaceSiteVisits.brokerEmail,
            hostName: marketplaceSiteVisits.hostName,
            scheduledDate: marketplaceSiteVisits.scheduledDate,
            scheduledTime: marketplaceSiteVisits.scheduledTime,
            status: marketplaceSiteVisits.status,
          })
          .from(marketplaceSiteVisits)
          .where(
            and(
              inArray(marketplaceSiteVisits.scheduledDate, [todayIst, tomorrowIst]),
              inArray(marketplaceSiteVisits.status, ["requested", "scheduled", "confirmed"])
            )
          )
          .limit(30);

        for (const v of upcomingVisits) {
          const isOwner = Boolean(v.listingId && ownedListingIds.includes(v.listingId));
          const isBroker = Boolean(v.brokerEmail && v.brokerEmail.trim().toLowerCase() === currentEmail);
          const isVisitor = Boolean(v.visitorEmail && v.visitorEmail.trim().toLowerCase() === currentEmail);
          if (!isPlatformAdmin && !isOwner && !isBroker && !isVisitor) continue;

          const isTomorrow = v.scheduledDate === tomorrowIst;
          const label = isTomorrow ? "VISIT TOMORROW" : "VISIT TODAY";
          const route = isOwner
            ? "/marketplace/dashboard"
            : isBroker
            ? "/broker?tab=visits"
            : isVisitor
            ? "/marketplace/my-requests"
            : "/admin?tab=marketplace&sub=visits";

          notifications.push({
            id: `visit-rem-${v.id}-${v.scheduledDate}`,
            title: `${label}: ${v.visitorName} · ${v.scheduledTime}`,
            message: `${v.hostName || "Property Tour"} on ${v.scheduledDate} (${v.status === "confirmed" ? "Confirmed" : "Pending Confirmation"}).`,
            tag: label,
            route,
            time: isTomorrow ? "In 1 day" : "Today",
            unread: true,
            severity: isTomorrow ? "warning" : "critical",
            timestamp: new Date().toISOString(),
          });
        }
      } catch (e) {
        console.warn("Error fetching site visit reminder notifications:", e);
      }
    }

    // =========================================================================
    // FLOW 1: SUPER ADMIN NOTIFICATIONS (Approval Tasks & Platform Governance)
    // =========================================================================
    if (includeRentRollAlerts && isPlatformAdmin) {
      // 1. Pending Property Deletions across all client portfolios
      try {
        const pendingProps = await db
          .select({
            id: property.id,
            name: property.property_name,
            source_row_id: property.source_row_id,
            updated_at: property.updated_at,
            total_area: property.total_leasable_area_sqft,
          })
          .from(property)
          .where(sql`${property.deleted_at} IS NULL`);

        for (const p of pendingProps) {
          let meta: any = {};
          if (p.source_row_id && typeof p.source_row_id === "string" && p.source_row_id.startsWith("{")) {
            try { meta = JSON.parse(p.source_row_id); } catch {}
          }
          if (meta.pending_deletion) {
            notifications.push({
              id: `admin-prop-del-${p.id}`,
              title: `Pending Deletion Approval: ${p.name}`,
              message: `${meta.requested_by ? `User ${meta.requested_by} requested deletion. ` : ""}${meta.reason || "Property marked for deletion"}. Requires Super Admin review.`,
              tag: "APPROVAL",
              route: "/admin?tab=saas&module=rent_roll&sub=pending_deletions",
              time: formatRelativeTime(meta.requested_at || p.updated_at),
              unread: true,
              severity: "critical",
              timestamp: meta.requested_at || p.updated_at || new Date().toISOString(),
            });
          }
        }
      } catch (e) {
        console.warn("Error fetching admin pending property deletion notifications:", e);
      }

      // 2. Pending Lease Contracts (Maker-Checker Governance)
      try {
        const pendingContracts = await db
          .select({
            id: contract.id,
            code: contract.contract_code,
            status: contract.approval_status,
            created_at: contract.created_at,
          })
          .from(contract)
          .where(
            and(
              sql`${contract.deleted_at} IS NULL`,
              eq(contract.approval_status, "submitted")
            )
          )
          .limit(10);

        for (const c of pendingContracts) {
          notifications.push({
            id: `admin-contract-${c.id}`,
            title: `Rent Roll Contract Pending: ${c.code || "Commercial Lease"}`,
            message: `Rent Roll agreement submitted for Maker-Checker sign-off.`,
            tag: "RENT ROLL",
            route: "/admin?tab=saas&module=rent_roll&sub=contracts",
            time: formatRelativeTime(c.created_at),
            unread: true,
            severity: "warning",
            timestamp: c.created_at || new Date().toISOString(),
          });
        }
      } catch (e) {
        console.warn("Error fetching contract notifications for admin:", e);
      }
    }

    // =========================================================================
    // FLOW 2: PROPERTY OWNER & REGULAR USER NOTIFICATIONS
    // (Decisions from Admin, Tenant updates, and Subscription Alerts)
    // =========================================================================
    if (includeRentRollAlerts && !isPlatformAdmin) {
      // 1. Check if an admin recently REJECTED a deletion request for this user's properties
      try {
        const userProps = await db
          .select({
            id: property.id,
            name: property.property_name,
            source_row_id: property.source_row_id,
            updated_at: property.updated_at,
          })
          .from(property)
          .where(
            and(
              eq(property.org_id, auth.orgId),
              sql`${property.deleted_at} IS NULL`
            )
          );

        for (const p of userProps) {
          let meta: any = {};
          if (p.source_row_id && typeof p.source_row_id === "string" && p.source_row_id.startsWith("{")) {
            try { meta = JSON.parse(p.source_row_id); } catch {}
          }
          if (meta.deletion_rejected_at) {
            const rejectedDate = new Date(meta.deletion_rejected_at);
            const daysAgo = (Date.now() - rejectedDate.getTime()) / (1000 * 60 * 60 * 24);
            if (daysAgo <= 7) {
              notifications.push({
                id: `user-prop-rejected-${p.id}`,
                title: `Deletion Request Rejected: ${p.name}`,
                message: `The Super Admin reviewed and rejected the deletion request. Property remains active in your registry.`,
                tag: "GOVERNANCE",
                route: "/properties/registry",
                time: formatRelativeTime(meta.deletion_rejected_at),
                unread: true,
                severity: "info",
                timestamp: meta.deletion_rejected_at,
              });
            }
          }
        }
      } catch (e) {
        console.warn("Error fetching user property decision notifications:", e);
      }

      // 2. Subscription Expiry & Days Countdown Warning
      if (auth.userEmail) {
        try {
          const { data: subRow } = await supabase
            .from("user_subscriptions")
            .select("ends_at, status, plan_id, metadata")
            .eq("email", auth.userEmail.toLowerCase())
            .order("ends_at", { ascending: false })
            .limit(1)
            .maybeSingle();

          if (subRow && subRow.ends_at) {
            const endDate = new Date(subRow.ends_at);
            const now = new Date();
            const diffMs = endDate.getTime() - now.getTime();
            const daysLeft = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

            if (daysLeft <= 5 && daysLeft >= 0) {
              notifications.push({
                id: `sub-expiring-${daysLeft}`,
                title: `Subscription Expiring in ${daysLeft} Day${daysLeft === 1 ? "" : "s"}!`,
                message: `Your commercial plan expires on ${endDate.toLocaleDateString("en-IN", { month: "short", day: "numeric", year: "numeric" })}. Renew now to avoid interruption.`,
                tag: "SUBSCRIPTION",
                route: "/pricing",
                time: "Critical Alert",
                unread: true,
                severity: "critical",
                timestamp: new Date().toISOString(),
              });
            } else if (daysLeft < 0) {
              notifications.push({
                id: "sub-expired-notice",
                title: "Subscription Has Expired",
                message: `Your subscription lapsed on ${endDate.toLocaleDateString("en-IN")}. Please renew to maintain portfolio access.`,
                tag: "BILLING",
                route: "/pricing",
                time: "Expired",
                unread: true,
                severity: "critical",
                timestamp: new Date().toISOString(),
              });
            }
          }
        } catch (e) {
          console.warn("Error fetching subscription status for notification:", e);
        }
      }
    }

    // Only release explicitly queued 2-hour buffer drafts whose safety window expired; never auto-create new draft invoices on notification reads (RR-42).
    if (
      includeRentRollAlerts &&
      !isPlatformAdmin &&
      isAuthenticated(req) &&
      auth.role !== "occupant" &&
      auth.role !== "tenant"
    ) {
      await releaseExpiredBufferInvoices({
        orgIds: scope.authorizedOrgIds.length > 0 ? scope.authorizedOrgIds : [auth.orgId],
      }).catch(() => {});
    }

    // 4. Database Alert Notifications (Alerts from alertNotifications table, strictly org + delegation scoped)
    if (includeRentRollAlerts) {
      try {
      const dbAlerts = await db
        .select()
        .from(alertNotifications)
        .where(
          and(
            !isPlatformAdmin && scope.authorizedOrgIds.length > 0
              ? inArray(alertNotifications.orgId, scope.authorizedOrgIds)
              : eq(alertNotifications.orgId, auth.orgId),
            eq(alertNotifications.isRead, false)
          )
        )
        .orderBy(desc(alertNotifications.createdAt))
        .limit(30);

      let scopedAlerts = dbAlerts;
      let sharedAccessible: Awaited<ReturnType<typeof resolveScopedAccessTargets>> | null = null;
      if (!isPlatformAdmin && scope.hasDelegatedAccess) {
        const accessible = await resolveScopedAccessTargets(scope, false);
        sharedAccessible = accessible;
        const invEntityIds = Array.from(
          new Set(
            dbAlerts
              .filter(
                (a) =>
                  a.orgId !== scope.ownOrgId &&
                  (a.entityType === "invoice" || a.entityType === "dispute") &&
                  Boolean(a.entityId)
              )
              .map((a) => a.entityId as string)
          )
        );
        const allowedInvoiceIds = new Set<string>();
        if (invEntityIds.length > 0) {
          const invRows = await db
            .select({
              id: invoice.id,
              contract_id: invoice.contract_id,
              property_id: invoice.property_id,
            })
            .from(invoice)
            .where(inArray(invoice.id, invEntityIds));
          for (const ir of invRows) {
            const ok = ir.contract_id
              ? accessible.contractIds.has(ir.contract_id)
              : Boolean(ir.property_id && accessible.propertyIds.has(ir.property_id));
            if (ok) allowedInvoiceIds.add(ir.id);
          }
        }

        const disputeEntityIds = Array.from(
          new Set(
            dbAlerts
              .filter(
                (a) =>
                  a.orgId !== scope.ownOrgId &&
                  a.entityType === "dispute" &&
                  Boolean(a.entityId)
              )
              .map((a) => a.entityId as string)
          )
        );
        const allowedDisputeIds = new Set<string>();
        if (disputeEntityIds.length > 0) {
          const dispRows = await db
            .select({
              id: dispute.id,
              contract_id: dispute.contract_id,
              occupant_id: dispute.occupant_id,
            })
            .from(dispute)
            .where(inArray(dispute.id, disputeEntityIds));
          for (const dr of dispRows) {
            const ok =
              (dr.contract_id && accessible.contractIds.has(dr.contract_id)) ||
              (dr.occupant_id && accessible.occupantIds.has(dr.occupant_id));
            if (ok) allowedDisputeIds.add(dr.id);
          }
        }

        const paymentEntityIds = Array.from(
          new Set(
            dbAlerts
              .filter(
                (a) =>
                  a.orgId !== scope.ownOrgId &&
                  a.entityType === "payment" &&
                  Boolean(a.entityId)
              )
              .map((a) => a.entityId as string)
          )
        );
        const allowedPaymentIds = new Set<string>();
        if (paymentEntityIds.length > 0) {
          const payRows = await db
            .select({
              id: payment.id,
              contract_id: payment.contract_id,
              occupant_id: payment.occupant_id,
            })
            .from(payment)
            .where(inArray(payment.id, paymentEntityIds));
          for (const pr of payRows) {
            const ok =
              (pr.contract_id && accessible.contractIds.has(pr.contract_id)) ||
              (pr.occupant_id && accessible.occupantIds.has(pr.occupant_id));
            if (ok) allowedPaymentIds.add(pr.id);
          }
        }

        scopedAlerts = dbAlerts.filter((a) => {
          if (scope.ownOrgId && a.orgId === scope.ownOrgId) return true;
          if (!a.entityId) return false;
          if (a.entityType === "lease") return accessible.contractIds.has(a.entityId);
          if (a.entityType === "property") return accessible.propertyIds.has(a.entityId);
          if (a.entityType === "invoice") return allowedInvoiceIds.has(a.entityId);
          if (a.entityType === "dispute") {
            return allowedDisputeIds.has(a.entityId) || allowedInvoiceIds.has(a.entityId);
          }
          if (a.entityType === "payment") {
            return allowedPaymentIds.has(a.entityId);
          }
          return false;
        });
      }

      const existingAlertEntityIds = new Set(
        dbAlerts
          .filter((a) => a.entityType === "dispute" && a.entityId)
          .map((a) => String(a.entityId))
      );

      const isPmRole = auth.role === "property_manager";
      for (const a of scopedAlerts.slice(0, 15)) {
        notifications.push({
          id: `db-${a.id}`,
          title: a.title,
          message: a.message,
          tag: a.alertType ? a.alertType.toUpperCase() : "ALERT",
          route:
            a.entityType === "bank_setup" || a.alertType === "bank_setup"
              ? "/dashboard/owner/banking"
              : a.entityType === "payment" || a.alertType === "utr_verification"
              ? "/operate/payments"
              : a.entityType === "dispute" || a.alertType === "dispute"
              ? "/operate/disputes"
              : a.entityType === "lease"
              ? isPmRole
                ? "/contracts"
                : "/properties/rent-roll?tab=contracts"
              : a.entityType === "invoice"
                ? "/operate/invoices"
                : isPmRole
                  ? "/dashboard/pm"
                  : "/dashboard",
          time: formatRelativeTime(a.createdAt),
          unread: !a.isRead,
          severity: a.severity || "info",
          timestamp: a.createdAt || new Date().toISOString(),
        });
      }

      // Live open tenant billing disputes fallback (ensures Owner & Delegated PM always see active disputes)
      if (!auth.role?.startsWith("tenant")) {
        const dispConditions: any[] = [
          inArray(dispute.dispute_status, ["open", "under_investigation"]),
          sql`${dispute.deleted_at} IS NULL`,
        ];
        if (!isPlatformAdmin) {
          dispConditions.push(
            scope.authorizedOrgIds.length > 0
              ? inArray(dispute.org_id, scope.authorizedOrgIds)
              : eq(dispute.org_id, auth.orgId)
          );
        }
        const liveOpenDisputes = await db
          .select({
            id: dispute.id,
            org_id: dispute.org_id,
            dispute_code: dispute.dispute_code,
            dispute_type: dispute.dispute_type,
            dispute_reason: dispute.dispute_reason,
            contract_id: dispute.contract_id,
            occupant_id: dispute.occupant_id,
            invoice_id: dispute.invoice_id,
            invoice_number: invoice.invoice_number,
            occupant_name: occupant.occupant_name,
            created_at: dispute.created_at,
          })
          .from(dispute)
          .leftJoin(invoice, eq(dispute.invoice_id, invoice.id))
          .leftJoin(occupant, eq(dispute.occupant_id, occupant.id))
          .where(and(...dispConditions))
          .orderBy(desc(dispute.created_at))
          .limit(10);

        for (const d of liveOpenDisputes) {
          if (existingAlertEntityIds.has(d.id) || existingAlertEntityIds.has(d.invoice_id)) {
            continue;
          }
          if (!isPlatformAdmin && scope.hasDelegatedAccess && !(scope.ownOrgId && d.org_id === scope.ownOrgId)) {
            const accessible = sharedAccessible || (await resolveScopedAccessTargets(scope, false));
            const ok =
              (d.contract_id && accessible.contractIds.has(d.contract_id)) ||
              (d.occupant_id && accessible.occupantIds.has(d.occupant_id));
            if (!ok) continue;
          }
          notifications.push({
            id: `dispute-${d.id}`,
            title: `Billing Dispute ${d.dispute_code} · ${d.invoice_number || "Invoice"}`,
            message: `${d.occupant_name || "Tenant"}: ${d.dispute_reason}`,
            tag: "DISPUTE",
            route: "/operate/disputes",
            time: formatRelativeTime(d.created_at),
            unread: true,
            severity: "critical",
            timestamp: d.created_at || new Date().toISOString(),
          });
        }
      }
    } catch (e) {
      console.warn("DB alert notifications query notice:", e);
    }
    }

    // Sort notifications so critical / newest appear first
    // =========================================================================
    // FLOW 5: VISITOR MANAGEMENT REAL-TIME ALERTS (Approvals, Overstays, Arrivals)
    // =========================================================================
    if (includeVisitorAlerts) {
      try {
      if (auth.orgId) {
        const vcSettings = await getOrgVcSettings(auth.orgId);
        const overstayGraceMs = (vcSettings.approvalRules.overstay_grace_minutes ?? 15) * 60 * 1000;

        if (vcSettings.badgeTemplate.emergency_active) {
          notifications.push({
            id: `vc-emergency-${auth.orgId}`,
            title: "EMERGENCY EVACUATION ACTIVE",
            message: "Emergency roll-call protocol is active. Account for all visitors inside.",
            tag: "VISITOR EMERGENCY",
            route: "/vc/visitors/emergency",
            time: formatRelativeTime(vcSettings.badgeTemplate.emergency_declared_at || new Date()),
            unread: true,
            severity: "critical",
            timestamp: vcSettings.badgeTemplate.emergency_declared_at || new Date().toISOString(),
          });
        }

        const recentVisits = await db
          .select({
            id: vcVisits.id,
            visitorName: vcVisitors.name,
            company: vcVisitors.company,
            hostUserId: vcVisits.hostUserId,
            hostEmail: vcVisits.hostEmail,
            hostName: vcVisits.hostName,
            tenantId: vcVisits.tenantId,
            floor: vcVisits.floor,
            status: vcVisits.status,
            approvalStatus: vcVisits.approvalStatus,
            riskLevel: vcVisits.riskLevel,
            visitEnd: vcVisits.visitEnd,
            checkinAt: vcVisits.checkinAt,
            checkoutAt: vcVisits.checkoutAt,
            createdAt: vcVisits.createdAt,
          })
          .from(vcVisits)
          .innerJoin(vcVisitors, eq(vcVisits.visitorId, vcVisitors.id))
          .where(eq(vcVisits.orgId, auth.orgId))
          .orderBy(desc(vcVisits.createdAt))
          .limit(20);

        const nowMs = Date.now();
        for (const v of recentVisits) {
          if (!canAccessVisitForRole(auth, v)) continue;
          const isOverstay =
            (v.status === "checked_in" || v.status === "overstay") &&
            Boolean(v.checkinAt) &&
            !v.checkoutAt &&
            nowMs > new Date(v.visitEnd).getTime() + overstayGraceMs;

          if (isOverstay) {
            notifications.push({
              id: `vc-overstay-${v.id}`,
              title: `Visitor Overstay: ${v.visitorName}`,
              message: `Exceeded validity window (${v.floor || "Lobby"}). Host: ${v.hostName || "Desk"}.`,
              tag: "OVERSTAY",
              route: "/vc/visitors/live",
              time: formatRelativeTime(v.visitEnd),
              unread: true,
              severity: "critical",
              timestamp: v.visitEnd.toISOString(),
            });
          } else if (v.approvalStatus === "pending") {
            notifications.push({
              id: `vc-approval-${v.id}`,
              title: v.riskLevel === "critical" ? `Watchlist Alert: ${v.visitorName}` : `Visitor Approval Pending: ${v.visitorName}`,
              message: `${v.company || "Guest"} awaiting approval for ${v.hostName || "Host"}.`,
              tag: v.riskLevel === "critical" ? "WATCHLIST" : "VISITOR APPROVAL",
              route: "/vc/visitors/approvals",
              time: formatRelativeTime(v.createdAt),
              unread: true,
              severity: v.riskLevel === "critical" ? "critical" : "warning",
              timestamp: v.createdAt.toISOString(),
            });
          } else if (v.status === "checked_in" && v.checkinAt && nowMs - new Date(v.checkinAt).getTime() < 24 * 60 * 60 * 1000) {
            notifications.push({
              id: `vc-arrived-${v.id}`,
              title: `Visitor Checked In: ${v.visitorName}`,
              message: `Arrived for ${v.hostName || "Host"} (${v.floor || "Lobby"}).`,
              tag: "VISITOR",
              route: "/vc/visitors/live",
              time: formatRelativeTime(v.checkinAt),
              unread: false,
              severity: "info",
              timestamp: new Date(v.checkinAt).toISOString(),
            });
          }
        }
      }
    } catch (e) {
      console.warn("Visitor notifications error:", e);
    }
    }

    // ---------------------------------------------------------
    // 6. Real-Time Statutory Compliance Alerts (Obligations, Certificates, Permits, CAPA)
    // ---------------------------------------------------------
    if (includeComplianceAlerts) {
      try {
        if (auth.orgId && auth.role !== "tenant" && auth.role !== "occupant") {
          const vcCfg = await getOrgVcSettings(auth.orgId);
          const leadDays = Number((vcCfg?.approvalRules as any)?.compliance_reminder_days ?? 30) || 30;
          const cmAlerts = await collectComplianceAlertsForOrg(auth.orgId, leadDays);

          for (const al of cmAlerts) {
            notifications.push({
              id: al.id,
              title: al.title,
              message: al.message,
              tag: al.tag,
              route: al.route,
              time: al.dueDate,
              unread: true,
              severity: al.severity,
              timestamp: al.timestamp,
            });
          }

          if (moduleFilter === "compliance" || moduleFilter === "cm") {
            triggerOpportunisticComplianceReminders(auth.orgId, auth.userEmail ?? undefined);
          }
        }
      } catch (e) {
        console.warn("Compliance notifications error:", e);
      }
    }

    notifications.sort((a, b) => {
      if (a.severity === "critical" && b.severity !== "critical") return -1;
      if (b.severity === "critical" && a.severity !== "critical") return 1;
      return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
    });

    const unreadCount = notifications.filter((n) => n.unread).length;

    return NextResponse.json({
      success: true,
      count: notifications.length,
      unread_count: unreadCount,
      data: notifications,
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to fetch notifications", message: err.message }, { status: 500 });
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
    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json().catch(() => ({}));

    const resolveAllowedEntityIdsForDelegatedPm = async () => {
      const accessible = await resolveScopedAccessTargets(scope, false);
      const propAndContractIds = [
        ...Array.from(accessible.contractIds),
        ...Array.from(accessible.propertyIds),
      ];
      let invIds: string[] = [];
      if (accessible.contractIds.size > 0 || accessible.propertyIds.size > 0) {
        const invConditions = [
          scope.authorizedOrgIds.length > 0
            ? inArray(invoice.org_id, scope.authorizedOrgIds)
            : eq(invoice.org_id, auth.orgId),
        ];
        const invRows = await db
          .select({ id: invoice.id, contract_id: invoice.contract_id, property_id: invoice.property_id })
          .from(invoice)
          .where(and(...invConditions));
        invIds = invRows
          .filter((ir) =>
            ir.contract_id
              ? accessible.contractIds.has(ir.contract_id)
              : Boolean(ir.property_id && accessible.propertyIds.has(ir.property_id))
          )
          .map((ir) => ir.id);
      }
      return Array.from(new Set([...propAndContractIds, ...invIds]));
    };

    // Action: Mark all read
    if (body.markAllRead) {
      try {
        await db
          .update(alertNotifications)
          .set({ isRead: true })
          .where(eq(alertNotifications.orgId, auth.orgId));

        if (!auth.isSuperAdmin && scope.hasDelegatedAccess) {
          const allowedEntityIds = await resolveAllowedEntityIdsForDelegatedPm();
          if (allowedEntityIds.length > 0 && scope.authorizedOrgIds.length > 0) {
            await db
              .update(alertNotifications)
              .set({ isRead: true })
              .where(
                and(
                  inArray(alertNotifications.orgId, scope.authorizedOrgIds),
                  inArray(alertNotifications.entityId, allowedEntityIds)
                )
              );
          }
        }
      } catch {}
      return NextResponse.json({ success: true, message: "All notifications marked as read." });
    }

    // Action: Mark single notification read
    if (body.id && body.id.startsWith("db-")) {
      const realId = body.id.replace("db-", "");
      try {
        const orgScopeCond =
          !auth.isSuperAdmin && scope.authorizedOrgIds.length > 0
            ? inArray(alertNotifications.orgId, scope.authorizedOrgIds)
            : eq(alertNotifications.orgId, auth.orgId);

        if (!auth.isSuperAdmin && scope.hasDelegatedAccess) {
          const allowedEntityIds = await resolveAllowedEntityIdsForDelegatedPm();
          const [targetAlert] = await db
            .select()
            .from(alertNotifications)
            .where(and(eq(alertNotifications.id, realId), orgScopeCond))
            .limit(1);
          const isOwnAlert = Boolean(scope.ownOrgId && targetAlert?.orgId === scope.ownOrgId);
          const isAllowedEntity = Boolean(
            targetAlert?.entityId && allowedEntityIds.includes(targetAlert.entityId)
          );
          if (targetAlert && (isOwnAlert || isAllowedEntity)) {
            await db
              .update(alertNotifications)
              .set({ isRead: true })
              .where(eq(alertNotifications.id, realId));
          }
        } else {
          await db
            .update(alertNotifications)
            .set({ isRead: true })
            .where(and(eq(alertNotifications.id, realId), orgScopeCond));
        }
      } catch {}
      return NextResponse.json({ success: true, message: "Notification marked as read." });
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to update notification", message: err.message }, { status: 500 });
  }
}
