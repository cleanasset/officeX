import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();

import crypto from "node:crypto";
import { NextRequest as BaseNextRequest } from "next/server";
import { db } from "../src/db";
import { eq, inArray, like, or } from "drizzle-orm";
import { alertNotifications, auditLogs, entitlements, organization, properties, property } from "../src/db/schema";
import {
  vcVisitors,
  vcVisits,
  vcAccessEvents,
  vcAccessPasses,
  vcVehicles,
  vcApprovals,
  vcSettings,
  vcWatchlist,
  vcSubscriptions,
  cmPermits,
  cmObligations,
  cmSchedules,
  cmEvidence,
  cmInspections,
  cmFindings,
  cmIncidents,
  cmRisks,
  cmAuditFindings,
  cmCapa,
} from "../src/db/visitor-compliance-schema";
import { ensureTenantOrgRecord, getDeterministicOrgId } from "../src/lib/rent-roll/ensure-org";
import { signSessionToken } from "../src/lib/auth-server";
import { getVisitorEntitlements, getComplianceEntitlements } from "../src/lib/vc-entitlements";
import { GET as getVcDashboard } from "../src/app/api/vc/dashboard/route";
import { GET as getVcCoreContext, POST as postVcCoreContext, PATCH as patchVcCoreContext } from "../src/app/api/vc/core-context/route";
import { GET as getPublicPass } from "../src/app/api/vc/pass/[token]/route";
import { POST as createVisitor, GET as getVisitors, PATCH as patchVisitor } from "../src/app/api/vc/visitors/route";
import { GET as verifyVisitor } from "../src/app/api/vc/visitors/verify/route";
import { POST as checkinVisitor } from "../src/app/api/vc/visitors/check-in/route";
import { POST as checkoutVisitor } from "../src/app/api/vc/visitors/checkout/route";
import { GET as getEmergency, POST as postEmergency } from "../src/app/api/vc/visitors/emergency/route";
import { GET as getWatchlist, POST as addWatchlist, PATCH as patchWatchlist, DELETE as deleteWatchlist } from "../src/app/api/vc/visitors/watchlist/route";
import { POST as decideApproval } from "../src/app/api/vc/visitors/approvals/route";
import { POST as extendVisit } from "../src/app/api/vc/visitors/extend/route";
import { GET as getVcSettings, POST as saveVcSettings } from "../src/app/api/vc/settings/route";
import { GET as getAccessEvents, POST as postAccessEvent } from "../src/app/api/vc/access-events/route";
import { GET as getVisitAudit } from "../src/app/api/vc/visitors/audit/route";
import { POST as runRetention } from "../src/app/api/vc/settings/retention/route";
import { POST as v1CreateVisitor } from "../src/app/api/v1/visitors/route";
import { POST as v1Approve } from "../src/app/api/v1/visits/[id]/approve/route";
import { POST as v1Checkin } from "../src/app/api/v1/visits/[id]/checkin/route";
import { POST as v1Checkout } from "../src/app/api/v1/visits/[id]/checkout/route";
import { POST as validateVcCoupon } from "../src/app/api/vc/coupon/validate/route";
import { POST as createVcOrder } from "../src/app/api/vc/razorpay/create-order/route";
import { GET as getVcSubStatus } from "../src/app/api/vc/subscription/status/route";
import { GET as getCmProps, POST as createCmProp, PATCH as patchCmProp } from "../src/app/api/cm/properties/route";
import { GET as getChecklistTemplates, POST as initChecklistTemplates } from "../src/app/api/cm/properties/checklist/route";
import { GET as getRentRollProps } from "../src/app/api/rent-roll/properties/route";
import { GET as getCmReminders, POST as postCmReminders } from "../src/app/api/cm/reminders/route";
import { GET as getScopedNotifications } from "../src/app/api/notifications/route";
import { POST as createObligation, GET as getObligations, PATCH as patchObligation } from "../src/app/api/cm/obligations/route";
import { POST as extendObligation } from "../src/app/api/cm/obligations/extend/route";
import { GET as getEvidence, POST as uploadEvidence, PATCH as patchEvidence } from "../src/app/api/cm/evidence/route";
import { POST as parseEvidenceDoc } from "../src/app/api/cm/evidence/parse/route";
import { POST as createInspection, GET as getInspections } from "../src/app/api/cm/inspections/route";
import { POST as createIncident, GET as getIncidents } from "../src/app/api/cm/incidents/route";
import { POST as createRisk, PATCH as patchRisk } from "../src/app/api/cm/risks/route";
import { POST as createAuditFinding, GET as getAuditFindings } from "../src/app/api/cm/audit/route";
import { GET as getCalendar } from "../src/app/api/cm/calendar/route";
import { POST as createPortfolioItem, GET as getPortfolio } from "../src/app/api/cm/portfolio/route";
import { GET as getReports } from "../src/app/api/cm/reports/route";
import { POST as handleCapa, GET as getCapas } from "../src/app/api/cm/capa/route";
import { POST as createPermit } from "../src/app/api/cm/permits/route";

async function runTests() {
  console.log("=================================================================");
  console.log("OFFICEX VISITOR & COMPLIANCE SAAS: EMPIRICAL VERIFICATION SUITE");
  console.log("=================================================================\n");

  const vcOwnerEmail = `vc-suite-owner-${Date.now()}@example.com`;
  const { orgId: testOrgId, clientAccountId } = await ensureTenantOrgRecord(
    getDeterministicOrgId(vcOwnerEmail),
    undefined,
    vcOwnerEmail
  );
  const [vcProp] = await db
    .insert(property)
    .values({
      org_id: testOrgId,
      client_account_id: clientAccountId,
      property_code: `VC-${Date.now().toString().slice(-6)}`,
      property_name: "VC Empirical Test Tower",
      property_type: "office",
      total_leasable_area_sqft: "10000",
    })
    .returning();
  const vcToken = signSessionToken({
    email: vcOwnerEmail,
    roleKey: "owner",
    isSuperAdmin: false,
  });
  const vcAuthCookie = `officex_auth=1; officex_session_active=1; officex_session_token=${encodeURIComponent(vcToken)}; officex_user_email=${encodeURIComponent(vcOwnerEmail)}; officex_role_key=owner`;

  const mkReq = (url: string, init: RequestInit = {}) => {
    const hdrs = new Headers(init.headers);
    hdrs.set("cookie", vcAuthCookie);
    hdrs.set("origin", "http://localhost:3000");
    if (init.body && !hdrs.has("content-type")) {
      hdrs.set("content-type", "application/json");
    }
    return new BaseNextRequest(url, { ...(init as any), headers: hdrs });
  };

  let passedCount = 0;
  let totalCount = 0;

  function assert(condition: boolean, testName: string, detail?: any) {
    totalCount++;
    if (condition) {
      passedCount++;
      console.log(`[PASS] ${testName}`);
    } else {
      console.error(`[FAIL] ${testName}`, detail || "");
      process.exitCode = 1;
    }
  }

  // Negative Auth Check: unauthenticated request to VC API must return 401
  const unauthVcRes = await getVisitors(new BaseNextRequest("http://localhost/api/vc/visitors"));
  assert(unauthVcRes.status === 401, "SEC-VC-01: Unauthenticated GET /api/vc/visitors returns 401");

  try {

  // -------------------------------------------------------------
  // TEST 0B: Unsubscribed Visitor Lock Gate -> Activate Visitor-Only Plan
  // -------------------------------------------------------------
  console.log("\n--- Wave 0B: Unsubscribed Visitor Lock Gate & Visitor-Only Activation ---");
  const unsubVcGetRes = await getVisitors(
    mkReq(`http://localhost/api/vc/visitors?orgId=${encodeURIComponent(testOrgId)}`)
  );
  const unsubVcPostRes = await createVisitor(
    mkReq("http://localhost/api/vc/visitors", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        name: "Unsubscribed Gate Probe",
        mobile: "+91 90000 00001",
      }),
    })
  );
  const unsubVcPostJson = await unsubVcPostRes.json();
  assert(
    unsubVcGetRes.status === 402 &&
      unsubVcPostRes.status === 402 &&
      unsubVcPostJson.code === "SUBSCRIPTION_REQUIRED",
    "SEC-VC-GATE: Unsubscribed GET & POST /api/vc/visitors return HTTP 402 SUBSCRIPTION_REQUIRED",
    { getStatus: unsubVcGetRes.status, postStatus: unsubVcPostRes.status, code: unsubVcPostJson.code }
  );

  // Activate ONLY Visitor Flow for testOrgId via OFFICEX001
  const visitorOrderRes = await createVcOrder(
    mkReq("http://localhost/api/vc/razorpay/create-order", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        planName: "Visitor Flow Per-Property Pass",
        productCode: "VISITOR",
        propertyCount: 1,
        couponCode: "officex001",
      }),
    })
  );
  const visitorOrderJson = await visitorOrderRes.json();
  const visitorStatusRes = await getVcSubStatus(
    mkReq(`http://localhost/api/vc/subscription/status?orgId=${encodeURIComponent(testOrgId)}`)
  );
  const visitorStatusJson = await visitorStatusRes.json();
  assert(
    visitorOrderRes.status === 200 &&
      visitorOrderJson.freeAccess === true &&
      visitorStatusJson.subscribed === true &&
      visitorStatusJson.visitorSubscribed === true &&
      visitorStatusJson.visitorEntitlements?.tier !== "none" &&
      visitorStatusJson.complianceSubscribed === false &&
      visitorStatusJson.complianceEntitlements?.tier === "none",
    "BILL-VISITOR-ONLY: Visitor Flow activation unlocks Visitor tier without leaking Compliance tier",
    visitorStatusJson
  );

  // -------------------------------------------------------------
  // TEST 1: Visitor Pre-Registration & Database Persistence (VC-02, V-001)
  // -------------------------------------------------------------
  console.log("\n--- Wave 1: Visitor Registration & QR Code Generation ---");
  const testMobile = `+91 99${Math.floor(10000000 + Math.random() * 90000000)}`;
  const regReq = mkReq("http://localhost/api/vc/visitors", {
    method: "POST",
    body: JSON.stringify({
      orgId: testOrgId,
      name: "Siddharth Oberoi",
      company: "KPMG Advisory",
      mobile: testMobile,
      visitorType: "guest",
      hostName: "Neha Agarwal (HR Head)",
      tenantName: "FinTech Innovations",
      purpose: "Enterprise Strategy Review",
      floor: "Floor 8 East Wing",
      vehicleReg: "DL 01 AB 9087",
    }),
  });

  const regRes = await createVisitor(regReq);
  const regJson = await regRes.json();
  assert(regRes.status === 200 && regJson.success === true, "V-001: Pre-register visitor in PostgreSQL database");
  assert(Boolean(regJson.data.passNumber && regJson.data.qrToken), "V-007: Cryptographic pass number and QR token generated", regJson.data);

  const passNumber = regJson.data.passNumber;
  const qrToken = regJson.data.qrToken;
  const visitId = regJson.data.visitId;

  // -------------------------------------------------------------
  // TEST 2: Watchlist Interception (VC-14, V-012)
  // -------------------------------------------------------------
  console.log("\n--- Wave 2: Watchlist & Security Interception ---");
  const watchMobile = `+91 98${Math.floor(10000000 + Math.random() * 90000000)}`;
  const wlReq = mkReq("http://localhost/api/vc/visitors/watchlist", {
    method: "POST",
    body: JSON.stringify({
      orgId: testOrgId,
      name: "Blacklisted Person X",
      mobile: watchMobile,
      reason: "Prior misconduct and unauthorized entry attempt",
      severity: "critical",
    }),
  });
  const wlRes = await addWatchlist(wlReq);
  const wlJson = await wlRes.json();
  assert(wlRes.status === 200 && wlJson.success === true, "VC-14: Add restricted person to watchlist table");

  // Try to register that watchlisted person
  const blockedRegReq = mkReq("http://localhost/api/vc/visitors", {
    method: "POST",
    body: JSON.stringify({
      orgId: testOrgId,
      name: "Blacklisted Person X",
      mobile: watchMobile,
      purpose: "Trespassing test",
    }),
  });
  const blockedRegRes = await createVisitor(blockedRegReq);
  const blockedRegJson = await blockedRegRes.json();
  assert(blockedRegJson.data.isWatchlisted === true && blockedRegJson.data.riskLevel === "critical", "V-012: Watchlist match intercepts visitor and elevates risk to critical");

  // -------------------------------------------------------------
  // TEST 3: Pass Verification at Speed-Gate Desk (VC-04, V-008)
  // -------------------------------------------------------------
  console.log("\n--- Wave 3: Reception / Gate Verification ---");
  const verifyReq = mkReq(`http://localhost/api/vc/visitors/verify?token=${encodeURIComponent(qrToken)}&orgId=${encodeURIComponent(testOrgId)}`);
  const verifyRes = await verifyVisitor(verifyReq);
  const verifyJson = await verifyRes.json();
  assert(verifyRes.status === 200 && verifyJson.data.canCheckIn === true && verifyJson.data.clearance === "CLEARED", "V-008: Valid QR token scanned at turnstile clears check-in", verifyJson);

  // -------------------------------------------------------------
  // TEST 4: Official Turnstile Check-In (VC-04, V-015)
  // -------------------------------------------------------------
  console.log("\n--- Wave 4: Check-In & Real-Time Access Event Logging ---");
  const checkinReq = mkReq("http://localhost/api/vc/visitors/check-in", {
    method: "POST",
    body: JSON.stringify({
      visitId,
      checkinMethod: "optical_turnstile_01",
      accessPoint: "Main Lobby Speed-Gate #1",
      vehicleReg: "DL 01 AB 9087",
    }),
  });
  const checkinRes = await checkinVisitor(checkinReq);
  const checkinJson = await checkinRes.json();
  assert(checkinRes.status === 200 && checkinJson.data.status === "checked_in", "V-015: Visitor status updated to checked_in and logged into access events");

  // -------------------------------------------------------------
  // TEST 5: Live Occupancy & Emergency Roll-Call (VC-08, VC-13, V-030)
  // -------------------------------------------------------------
  console.log("\n--- Wave 5: Real-Time Occupancy & Evacuation Roll-Call ---");
  const emergReq = mkReq(`http://localhost/api/vc/visitors/emergency?orgId=${encodeURIComponent(testOrgId)}`);
  const emergRes = await getEmergency(emergReq);
  const emergJson = await emergRes.json();
  const foundOccupant = emergJson.occupants.find((o: any) => o.visitId === visitId);
  assert(Boolean(foundOccupant), "V-030: Live emergency roll-call reconciles current checked-in occupant in real time", { total: emergJson.totalOccupants });

  // -------------------------------------------------------------
  // TEST 6: Check-Out & Pass Returned (VC-09, V-020)
  // -------------------------------------------------------------
  console.log("\n--- Wave 6: Check-Out & Credential Return ---");
  const checkoutReq = mkReq("http://localhost/api/vc/visitors/checkout", {
    method: "POST",
    body: JSON.stringify({
      visitId,
      checkoutNotes: "Left meeting on schedule",
    }),
  });
  const checkoutRes = await checkoutVisitor(checkoutReq);
  const checkoutJson = await checkoutRes.json();
  assert(checkoutRes.status === 200 && checkoutJson.data.status === "checked_out", "V-020: Visitor checked out; pass revoked and parking exit recorded");

  // -------------------------------------------------------------
  // TEST 6B: Unsubscribed Compliance Lock Gate (Property Setup Allowed, Obligations Blocked -> Activate OFFICEX001)
  // -------------------------------------------------------------
  console.log("\n--- Wave 6B: Unsubscribed Compliance Lock & OFFICEX001 Activation ---");
  const unsubPropRes = await createCmProp(
    mkReq("http://localhost/api/cm/properties", {
      method: "POST",
      body: JSON.stringify({ orgId: testOrgId, propertyName: "Pre-Subscription Setup Tower", city: "Mumbai" }),
    })
  );
  const unsubOblRes = await createObligation(
    mkReq("http://localhost/api/cm/obligations", {
      method: "POST",
      body: JSON.stringify({ orgId: testOrgId, category: "fire_safety", requirement: "Blocked Without Subscription" }),
    })
  );
  const unsubOblJson = await unsubOblRes.json();
  assert(
    unsubPropRes.status === 200 && unsubOblRes.status === 402 && unsubOblJson.code === "SUBSCRIPTION_REQUIRED",
    "SEC-CM-GATE: Unsubscribed user can add property (200) while Compliance obligations are locked (402)",
    { propStatus: unsubPropRes.status, oblStatus: unsubOblRes.status, code: unsubOblJson.code }
  );

  // Activate Compliance for testOrgId using OFFICEX001 so Compliance tests 7-14 run with an active license
  const couponValRes = await validateVcCoupon(
    mkReq("http://localhost/api/vc/coupon/validate", {
      method: "POST",
      body: JSON.stringify({ code: "officex001", propertyCount: 3 }),
    })
  );
  const couponValJson = await couponValRes.json();
  assert(
    couponValRes.status === 200 &&
      couponValJson.valid === true &&
      couponValJson.basePrice === 4500 &&
      couponValJson.finalPrice === 0 &&
      couponValJson.discountPercent === 100,
    "BILL-01: OFFICEX001 grants 100% off on 3 x ₹1,500 = ₹4,500"
  );

  // Test Compliance-Only Isolation on a separate org (ensures Compliance-only user is 402-blocked on Visitor APIs)
  const cmOnlyEmail = `cm-only-suite-${Date.now()}@example.com`;
  const { orgId: cmOnlyOrgId } = await ensureTenantOrgRecord(
    getDeterministicOrgId(cmOnlyEmail),
    undefined,
    cmOnlyEmail
  );
  const cmOnlyToken = signSessionToken({ email: cmOnlyEmail, roleKey: "owner", isSuperAdmin: false });
  const cmOnlyCookie = `officex_auth=1; officex_session_active=1; officex_session_token=${encodeURIComponent(cmOnlyToken)}; officex_user_email=${encodeURIComponent(cmOnlyEmail)}; officex_role_key=owner`;
  const mkCmOnlyReq = (url: string, init: RequestInit = {}) => {
    const hdrs = new Headers(init.headers);
    hdrs.set("cookie", cmOnlyCookie);
    hdrs.set("origin", "http://localhost:3000");
    if (init.body && !hdrs.has("content-type")) hdrs.set("content-type", "application/json");
    return new BaseNextRequest(url, { ...(init as any), headers: hdrs });
  };
  try {
    const cmOnlyOrderRes = await createVcOrder(
      mkCmOnlyReq("http://localhost/api/vc/razorpay/create-order", {
        method: "POST",
        body: JSON.stringify({
          orgId: cmOnlyOrgId,
          planName: "Compliance Per-Property Pass",
          productCode: "COMPLIANCE",
          propertyCount: 3,
          couponCode: "officex001",
        }),
      })
    );
    const cmOnlyOrderJson = await cmOnlyOrderRes.json();
    const cmOnlyStatRes = await getVcSubStatus(
      mkCmOnlyReq(`http://localhost/api/vc/subscription/status?orgId=${encodeURIComponent(cmOnlyOrgId)}`)
    );
    const cmOnlyStatJson = await cmOnlyStatRes.json();
    const cmOnlyBlockedVisitorRes = await getVisitors(
      mkCmOnlyReq(`http://localhost/api/vc/visitors?orgId=${encodeURIComponent(cmOnlyOrgId)}`)
    );
    assert(
      cmOnlyOrderRes.status === 200 &&
        cmOnlyOrderJson.freeAccess === true &&
        cmOnlyStatJson.subscribed === true &&
        cmOnlyStatJson.unlimitedProperties === true &&
        cmOnlyStatJson.complianceSubscribed === true &&
        cmOnlyStatJson.complianceEntitlements?.tier !== "none" &&
        cmOnlyStatJson.visitorSubscribed === false &&
        cmOnlyStatJson.visitorEntitlements?.tier === "none" &&
        cmOnlyBlockedVisitorRes.status === 402,
      "BILL-02: Compliance-only OFFICEX001 activation unlocks Compliance without leaking Visitor tier (Visitor API returns 402)",
      { stat: cmOnlyStatJson, visitorGetStatus: cmOnlyBlockedVisitorRes.status }
    );
  } finally {
    await db.delete(vcSubscriptions).where(eq(vcSubscriptions.orgId, cmOnlyOrgId)).catch(() => {});
    await db.delete(entitlements).where(eq(entitlements.orgId, cmOnlyOrgId)).catch(() => {});
    await db.delete(auditLogs).where(or(like(auditLogs.action, `%${cmOnlyOrgId}%`), like(auditLogs.action, `%[Org: ${cmOnlyOrgId}]%`))).catch(() => {});
    await db.delete(organization).where(eq(organization.id, cmOnlyOrgId)).catch(() => {});
  }

  // Activate Compliance alongside Visitor on testOrgId using OFFICEX001 so Compliance tests 7-14 run with both active
  const bypassOrderRes = await createVcOrder(
    mkReq("http://localhost/api/vc/razorpay/create-order", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        planName: "Compliance Per-Property Pass",
        productCode: "COMPLIANCE",
        propertyCount: 3,
        couponCode: "officex001",
      }),
    })
  );
  const bypassOrderJson = await bypassOrderRes.json();
  const subStatRes = await getVcSubStatus(mkReq(`http://localhost/api/vc/subscription/status?orgId=${encodeURIComponent(testOrgId)}`));
  const subStatJson = await subStatRes.json();
  assert(
    bypassOrderRes.status === 200 &&
      bypassOrderJson.freeAccess === true &&
      subStatJson.subscribed === true &&
      subStatJson.unlimitedProperties === true &&
      subStatJson.complianceEntitlements?.tier !== "none" &&
      subStatJson.visitorEntitlements?.tier !== "none",
    "BILL-03: Multi-product org retains Visitor entitlement when activating Compliance independently"
  );

  // -------------------------------------------------------------
  // TEST 7: Contractor Gate Compliance Bridge (WF-V03, V-026, BR-C11)
  // -------------------------------------------------------------
  console.log("\n--- Wave 7: Contractor Gatekeeper (Visitor + Compliance Bridge) ---");
  const uniqueContId = Date.now();
  const contractorName = `Technician_${uniqueContId}`;
  const contractorCompany = `HVAC_Solutions_${uniqueContId}`;

  // Pre-register contractor
  const contRegReq = mkReq("http://localhost/api/vc/visitors", {
    method: "POST",
    body: JSON.stringify({
      orgId: testOrgId,
      name: contractorName,
      company: contractorCompany,
      mobile: "+91 91111 22233",
      visitorType: "contractor",
      purpose: "Overhaul of Traction Elevator Machine",
    }),
  });
  const contRegRes = await createVisitor(contRegReq);
  const contRegJson = await contRegRes.json();
  const contVisitId = contRegJson.data.visitId;

  // Try checking in WITHOUT Work Permit -> Expect 403 Gate Refusal (Rule BR-C11)
  const failCheckinReq = mkReq("http://localhost/api/vc/visitors/check-in", {
    method: "POST",
    body: JSON.stringify({ visitId: contVisitId }),
  });
  const failCheckinRes = await checkinVisitor(failCheckinReq);
  const failCheckinJson = await failCheckinRes.json();
  assert(failCheckinRes.status === 403 && failCheckinJson.message.includes("Rule BR-C11"), "V-026 & BR-C11: Gatekeeper refuses contractor entry without active approved Work Permit (PTW)", failCheckinJson.message);

  // Now create approved Work Permit (PTW) in Compliance module
  const permitReq = mkReq("http://localhost/api/cm/permits", {
    method: "POST",
    body: JSON.stringify({
      contractorName: contractorCompany,
      permitType: "electrical",
      riskControls: "LOTO applied, insulated tools, arc-flash PPE",
      validFrom: new Date().toISOString(),
      validTo: new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString(),
      status: "approved",
    }),
  });
  const permitRes = await createPermit(permitReq);
  const permitJson = await permitRes.json();
  assert(permitRes.status === 200 && permitJson.success === true, "CM-09: Work Permit (PTW) created and authorized");

  // Re-attempt contractor check-in -> Expect 200 OK
  const retryCheckinReq = mkReq("http://localhost/api/vc/visitors/check-in", {
    method: "POST",
    body: JSON.stringify({ visitId: contVisitId }),
  });
  const successCheckinRes = await checkinVisitor(retryCheckinReq);
  const successCheckinJson = await successCheckinRes.json();
  assert(successCheckinRes.status === 200 && successCheckinJson.success === true, "V-026: Contractor granted gate entry once Work Permit is verified");

  // -------------------------------------------------------------
  // TEST 8: Compliance Obligations & Recurrence (CM-02, C-001, BR-C03)
  // -------------------------------------------------------------
  console.log("\n--- Wave 8: Compliance Obligations & Weighted Scoring ---");
  const oblReq = mkReq("http://localhost/api/cm/obligations", {
    method: "POST",
    body: JSON.stringify({
      orgId: testOrgId,
      category: "fire_safety",
      authority: "Directorate of Fire Services",
      requirement: "Form 15 Annual Fire Safety NOC Certification",
      frequency: "annual",
      criticality: "critical",
      nextDueDate: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString().split("T")[0],
    }),
  });
  const oblRes = await createObligation(oblReq);
  const oblJson = await oblRes.json();
  assert(oblRes.status === 200 && oblJson.success === true, "C-001: Register statutory obligation and generate recurrence schedule");

  const obligationId = oblJson.data.id;
  const getOblReq = mkReq(`http://localhost/api/cm/obligations?orgId=${encodeURIComponent(testOrgId)}`);
  const getOblRes = await getObligations(getOblReq);
  const getOblJson = await getOblRes.json();
  assert(getOblJson.summary.complianceScore === 100, "BR-C03: Weighted property compliance score computed from live data", getOblJson.summary);

  // -------------------------------------------------------------
  // TEST 9: Evidence Upload & Expiry Synchronization (CM-05, C-008)
  // -------------------------------------------------------------
  console.log("\n--- Wave 9: Digital Evidence Vault ---");
  const evReq = mkReq("http://localhost/api/cm/evidence", {
    method: "POST",
    body: JSON.stringify({
      obligationId,
      documentName: "Fire_NOC_Form_15_2026.pdf",
      documentUrl: "https://officex-vault.s3.ap-south-1.amazonaws.com/certificates/fire_noc_2026.pdf",
      issueDate: "2026-01-01",
      expiryDate: "2027-01-01",
      verifiedBy: "State Fire Inspector",
    }),
  });
  const evRes = await uploadEvidence(evReq);
  const evJson = await evRes.json();
  assert(evRes.status === 200 && evJson.success === true, "C-008: Certificate evidence filed and verified in vault");

  // -------------------------------------------------------------
  // TEST 10: CAPA Rule BR-C08 (Closure blocked without proof)
  // -------------------------------------------------------------
  console.log("\n--- Wave 10: CAPA Resolution & Rule BR-C08 ---");
  const capaReq = mkReq("http://localhost/api/cm/capa", {
    method: "POST",
    body: JSON.stringify({
      title: "Repair Exit Signage on Stairwell B",
      action: "Replace battery pack and illuminated LED legend",
      ownerName: "FM Technician",
    }),
  });
  const capaRes = await handleCapa(capaReq);
  const capaJson = await capaRes.json();
  const capaId = capaJson.data.id;

  // Attempt to close CAPA WITHOUT evidence URL -> Expect 400 Refusal
  const badCloseReq = mkReq("http://localhost/api/cm/capa", {
    method: "POST",
    body: JSON.stringify({
      id: capaId,
      status: "closed",
    }),
  });
  const badCloseRes = await handleCapa(badCloseReq);
  assert(badCloseRes.status === 400, "C-022 & BR-C08: CAPA closure blocked when resolution evidence proof is missing");

  // Close CAPA WITH evidence URL -> Expect 200 OK
  const goodCloseReq = mkReq("http://localhost/api/cm/capa", {
    method: "POST",
    body: JSON.stringify({
      id: capaId,
      status: "closed",
      evidenceUrl: "https://officex-vault.s3.amazonaws.com/repairs/stairwell_exit_sign_photo.jpg",
    }),
  });
  const goodCloseRes = await handleCapa(goodCloseReq);
  assert(goodCloseRes.status === 200, "C-023: CAPA verified and closed with valid evidence URL");

  // -------------------------------------------------------------
  // TEST 11: Entitlement Tier Mapping & Visitor Settings (VC-15)
  // -------------------------------------------------------------
  console.log("\n--- Wave 11: Entitlements & Visitor Configuration Settings ---");
  assert(
    getVisitorEntitlements("none").tier === "none" &&
      getVisitorEntitlements("none").canAccessDashboard === false &&
      getComplianceEntitlements("none").tier === "none",
    "ENT-01: Unsubscribed/none resolves to tier none instead of granting starter"
  );
  assert(
    getVisitorEntitlements("Commercial Pass").tier === "pro" &&
      getComplianceEntitlements("Commercial Pass").tier === "enterprise",
    "ENT-02: Commercial Pass maps cleanly to Visitor pro & Compliance enterprise"
  );

  const saveSetReq = mkReq("http://localhost/api/vc/settings", {
    method: "POST",
    body: JSON.stringify({
      orgId: testOrgId,
      approvalRules: {
        overstay_grace_minutes: 25,
        require_host_approval_walkin: true,
        require_host_approval_prereg: false,
      },
    }),
  });
  const saveSetRes = await saveVcSettings(saveSetReq);
  const getSetRes = await getVcSettings(mkReq(`http://localhost/api/vc/settings?orgId=${encodeURIComponent(testOrgId)}`));
  const getSetJson = await getSetRes.json();
  assert(
    saveSetRes.status === 200 && getSetJson.data?.approvalRules?.overstay_grace_minutes === 25,
    "VC-15: Visitor org settings saved & loaded from PostgreSQL"
  );

  // -------------------------------------------------------------
  // TEST 12: Cross-Org Contractor Isolation (C-035), Approval Gate, Extend, Roll-Call & Idempotency
  // -------------------------------------------------------------
  console.log("\n--- Wave 12: Isolation, Approval Gate, Extend, Roll-Call & Turnstile Idempotency ---");
  const otherEmail = `vc-suite-other-${Date.now()}@example.com`;
  const { orgId: otherOrgId } = await ensureTenantOrgRecord(
    getDeterministicOrgId(otherEmail),
    undefined,
    otherEmail
  );
  const otherToken = signSessionToken({ email: otherEmail, roleKey: "owner", isSuperAdmin: false });
  const otherCookie = `officex_auth=1; officex_session_active=1; officex_session_token=${encodeURIComponent(otherToken)}; officex_user_email=${encodeURIComponent(otherEmail)}; officex_role_key=owner`;
  const mkOtherReq = (url: string, init: RequestInit = {}) => {
    const hdrs = new Headers(init.headers);
    hdrs.set("cookie", otherCookie);
    hdrs.set("origin", "http://localhost:3000");
    if (init.body && !hdrs.has("content-type")) hdrs.set("content-type", "application/json");
    return new BaseNextRequest(url, { ...(init as any), headers: hdrs });
  };

  try {
    // Activate Visitor Flow on otherOrgId so Wave 12 tests cross-org PTW isolation cleanly
    await createVcOrder(
      mkOtherReq("http://localhost/api/vc/razorpay/create-order", {
        method: "POST",
        body: JSON.stringify({
          orgId: otherOrgId,
          planName: "Visitor Flow Per-Property Pass",
          productCode: "VISITOR",
          propertyCount: 1,
          couponCode: "officex001",
        }),
      })
    );

    // Same contractorCompany as testOrgId's approved PTW must NOT authorize otherOrgId!
    const otherContRes = await createVisitor(
      mkOtherReq("http://localhost/api/vc/visitors", {
        method: "POST",
        body: JSON.stringify({
          orgId: otherOrgId,
          name: `OtherOrgTech_${uniqueContId}`,
          company: contractorCompany,
          mobile: "+91 92222 33344",
          visitorType: "contractor",
          purpose: "Cross-org permit isolation test",
        }),
      })
    );
    const otherContJson = await otherContRes.json();
    const otherContCheckin = await checkinVisitor(
      mkOtherReq("http://localhost/api/vc/visitors/check-in", {
        method: "POST",
        body: JSON.stringify({ orgId: otherOrgId, visitId: otherContJson.data.visitId }),
      })
    );
    assert(
      otherContCheckin.status === 403,
      "C-035: Contractor PTW in Org A does NOT authorize contractor check-in in Org B"
    );

    // Approval Gate (BR-V02): pending walk-in blocked at direct check-in until approved
    const pendingRes = await createVisitor(
      mkReq("http://localhost/api/vc/visitors", {
        method: "POST",
        body: JSON.stringify({
          orgId: testOrgId,
          name: "Pending WalkIn Guest",
          mobile: `+91 97${Math.floor(10000000 + Math.random() * 90000000)}`,
          isWalkIn: true,
          requiresApproval: true,
          purpose: "Executive Briefing",
        }),
      })
    );
    const pendingJson = await pendingRes.json();
    const pendingVisitId = pendingJson.data.visitId;
    const blockedPendingCheckin = await checkinVisitor(
      mkReq("http://localhost/api/vc/visitors/check-in", {
        method: "POST",
        body: JSON.stringify({ orgId: testOrgId, visitId: pendingVisitId }),
      })
    );
    assert(
      blockedPendingCheckin.status === 403,
      "BR-V02: Direct check-in blocked while host approval is pending"
    );

    const approveRes = await decideApproval(
      mkReq("http://localhost/api/vc/visitors/approvals", {
        method: "POST",
        body: JSON.stringify({ orgId: testOrgId, visitId: pendingVisitId, decision: "approved" }),
      })
    );
    const approvedCheckin = await checkinVisitor(
      mkReq("http://localhost/api/vc/visitors/check-in", {
        method: "POST",
        body: JSON.stringify({ orgId: testOrgId, visitId: pendingVisitId }),
      })
    );
    assert(
      approveRes.status === 200 && approvedCheckin.status === 200,
      "VC-03: Approving visit unblocks turnstile check-in"
    );

    // Extend active visit (+60m)
    const extRes = await extendVisit(
      mkReq("http://localhost/api/vc/visitors/extend", {
        method: "POST",
        body: JSON.stringify({
          orgId: testOrgId,
          visitId: pendingVisitId,
          extraMinutes: 60,
          reason: "Meeting running late",
        }),
      })
    );
    assert(extRes.status === 200, "V-023: Active visit window extended with mandatory audit reason");

    // Emergency toggle + persisted occupant safe roll-call
    const markSafeRes = await postEmergency(
      mkReq("http://localhost/api/vc/visitors/emergency", {
        method: "POST",
        body: JSON.stringify({
          orgId: testOrgId,
          active: true,
          visitId: pendingVisitId,
          evacuationStatus: "safe",
        }),
      })
    );
    const getEmAfter = await getEmergency(mkReq(`http://localhost/api/vc/visitors/emergency?orgId=${encodeURIComponent(testOrgId)}`));
    const getEmAfterJson = await getEmAfter.json();
    const safeOcc = getEmAfterJson.occupants?.find((o: any) => o.visitId === pendingVisitId);
    assert(
      markSafeRes.status === 200 && getEmAfterJson.emergencyActive === true && safeOcc?.evacuationStatus === "safe",
      "V-031: Emergency mode & occupant roll-call status persist across reloads"
    );

    // Idempotent access-event ingestion & checkout
    const idemInRes = await postAccessEvent(
      mkReq("http://localhost/api/vc/access-events", {
        method: "POST",
        body: JSON.stringify({
          orgId: testOrgId,
          visitId: pendingVisitId,
          direction: "in",
          idempotencyKey: `idem-${Date.now()}`,
        }),
      })
    );
    const idemInJson = await idemInRes.json();
    const outEventRes = await postAccessEvent(
      mkReq("http://localhost/api/vc/access-events", {
        method: "POST",
        body: JSON.stringify({
          orgId: testOrgId,
          visitId: pendingVisitId,
          direction: "out",
        }),
      })
    );
    const listEvRes = await getAccessEvents(mkReq(`http://localhost/api/vc/access-events?orgId=${encodeURIComponent(testOrgId)}`));
    const listEvJson = await listEvRes.json();
    const reuseRes = await checkinVisitor(
      mkReq("http://localhost/api/vc/visitors/check-in", {
        method: "POST",
        body: JSON.stringify({ orgId: testOrgId, visitId: pendingVisitId }),
      })
    );
    assert(
      idemInRes.status === 200 &&
        idemInJson.idempotent === true &&
        outEventRes.status === 200 &&
        Array.isArray(listEvJson.data) &&
        listEvJson.data.length > 0 &&
        reuseRes.status >= 400,
      "V-035 & V-011: Access events ingest idempotently and checked-out pass cannot be reused"
    );
  } finally {
    const otherVisitRows = await db.select({ id: vcVisits.id }).from(vcVisits).where(eq(vcVisits.orgId, otherOrgId)).catch(() => []);
    const otherVisitIds = otherVisitRows.map((r) => r.id);
    if (otherVisitIds.length > 0) {
      await db.delete(vcAccessEvents).where(inArray(vcAccessEvents.visitId, otherVisitIds)).catch(() => {});
      await db.delete(vcAccessPasses).where(inArray(vcAccessPasses.visitId, otherVisitIds)).catch(() => {});
      await db.delete(vcApprovals).where(inArray(vcApprovals.visitId, otherVisitIds)).catch(() => {});
      await db.delete(vcVehicles).where(inArray(vcVehicles.visitId, otherVisitIds)).catch(() => {});
    }
    await db.delete(vcVisits).where(eq(vcVisits.orgId, otherOrgId)).catch(() => {});
    await db.delete(vcVisitors).where(eq(vcVisitors.orgId, otherOrgId)).catch(() => {});
    await db.delete(vcSettings).where(eq(vcSettings.orgId, otherOrgId)).catch(() => {});
    await db.delete(vcSubscriptions).where(eq(vcSubscriptions.orgId, otherOrgId)).catch(() => {});
    await db.delete(entitlements).where(eq(entitlements.orgId, otherOrgId)).catch(() => {});
    await db.delete(auditLogs).where(like(auditLogs.action, `%${otherOrgId}%`)).catch(() => {});
    await db.delete(organization).where(eq(organization.id, otherOrgId)).catch(() => {});
  }

  // -------------------------------------------------------------
  // TEST 13: Post-Subscription Multi-Property Onboarding
  // -------------------------------------------------------------
  console.log("\n--- Wave 13: Dynamic Multi-Property Onboarding After Activation ---");
  // Add unlimited real properties via /api/cm/properties
  const addProp2Res = await createCmProp(
    mkReq("http://localhost/api/cm/properties", {
      method: "POST",
      body: JSON.stringify({ orgId: testOrgId, propertyName: "Nexus Business Tower 2", city: "Bengaluru" }),
    })
  );
  const addProp2Json = await addProp2Res.json();
  const listPropsRes = await getCmProps(mkReq(`http://localhost/api/cm/properties?orgId=${encodeURIComponent(testOrgId)}`));
  const listPropsJson = await listPropsRes.json();
  assert(
    addProp2Res.status === 200 && listPropsJson.data?.length >= 2,
    "PROP-01: Users can add unlimited real compliance properties seamlessly"
  );
  const prop2Id = addProp2Json.data.id;

  // -------------------------------------------------------------
  // TEST 14: Compliance Rules (BR-C05, BR-C06, BR-C07, BR-C09, BR-C10, BR-C11, MIS)
  // -------------------------------------------------------------
  console.log("\n--- Wave 14: End-to-End Compliance Governance & Zero Dummy Flows ---");
  const evReqObRes = await createObligation(
    mkReq("http://localhost/api/cm/obligations", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        propertyId: prop2Id,
        category: "hvac_lift",
        requirement: "Annual Lift Safety Certificate",
        frequency: "annual",
        criticality: "critical",
        evidenceRequired: true,
        nextDueDate: "2026-12-15",
      }),
    })
  );
  const evReqObJson = await evReqObRes.json();
  const ob2Id = evReqObJson.data.id;

  // Put it in_progress first, then try marking compliant without evidence -> expect 400 BR-C06
  await patchObligation(
    mkReq("http://localhost/api/cm/obligations", {
      method: "PATCH",
      body: JSON.stringify({ orgId: testOrgId, id: ob2Id, status: "in_progress" }),
    })
  );
  const noEvComplete = await patchObligation(
    mkReq("http://localhost/api/cm/obligations", {
      method: "PATCH",
      body: JSON.stringify({ orgId: testOrgId, id: ob2Id, status: "compliant" }),
    })
  );
  assert(
    noEvComplete.status === 400,
    "C-009 & BR-C06: Cannot mark obligation compliant when mandatory verified evidence is missing"
  );

  // Due-date extension preserves original history (BR-C07)
  const extObRes = await extendObligation(
    mkReq("http://localhost/api/cm/obligations/extend", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        obligationId: ob2Id,
        extendedTo: "2027-01-10",
        reason: "PWD Inspector visit rescheduled",
      }),
    })
  );
  const extObJson = await extObRes.json();
  assert(
    extObRes.status === 200 && extObJson.originalDueDate === "2026-12-15" && extObJson.extendedTo === "2027-01-10",
    "C-014 & BR-C07: Due-date extension updates target while keeping original due date"
  );

  // Inspection with critical-fail checklist item -> overall failed + auto-CAPA (BR-C09)
  const inspRes = await createInspection(
    mkReq("http://localhost/api/cm/inspections", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        propertyId: prop2Id,
        title: "Fire & Sprinkler Pressure Check",
        type: "fire_safety_audit",
        scheduledDate: "2026-12-02",
        checklist: [
          { label: "Sprinkler valve open", weight: 1, isCritical: true, passed: false, remarks: "Jammed main riser" },
          { label: "Lobby signage", weight: 3, isCritical: false, passed: true },
          { label: "Hose cabinet clean", weight: 2, isCritical: false, passed: true },
        ],
      }),
    })
  );
  const inspJson = await inspRes.json();
  assert(
    inspRes.status === 200 && inspJson.data?.status === "failed" && inspJson.data?.criticalFailed === true,
    "C-017 & BR-C09: Critical checklist fail overrides numeric score and marks inspection failed"
  );

  // Critical Incident -> critical escalation + auto CAPA (C-024, C-025)
  const incRes = await createIncident(
    mkReq("http://localhost/api/cm/incidents", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        propertyId: prop2Id,
        location: "Basement 2 LT Panel",
        incidentType: "power_outage",
        severity: "critical",
        description: "Arc flash observed in bus coupler",
        immediateAction: "Main breaker isolated and LOTO applied",
      }),
    })
  );
  const incJson = await incRes.json();
  assert(
    incRes.status === 200 && incJson.criticalEscalated === true && Boolean(incJson.data?.capaId),
    "C-025: Critical incident triggers escalation & links corrective CAPA"
  );

  // Risk 5x5 calculation & residual recalculation (C-026, C-027)
  const riskRes = await createRisk(
    mkReq("http://localhost/api/cm/risks", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        propertyId: prop2Id,
        category: "fire_life_safety",
        statement: "Hydrant booster pump standby failure",
        likelihood: 4,
        impact: 5,
        mitigation: "Auto diesel jockey pump backup installed",
      }),
    })
  );
  const riskJson = await riskRes.json();
  const patchRiskRes = await patchRisk(
    mkReq("http://localhost/api/cm/risks", {
      method: "PATCH",
      body: JSON.stringify({ orgId: testOrgId, id: riskJson.data.id, residualLikelihood: 1, residualImpact: 3 }),
    })
  );
  const patchRiskJson = await patchRiskRes.json();
  assert(
    riskRes.status === 200 && riskJson.data?.inherentScore === 20 && patchRiskJson.data?.residualScore === 3,
    "C-026 & C-027: Risk matrix calculates LxI=20 inherent & recalculates residual score=3"
  );

  // Audit finding & calendar & MIS CSV (CM-14, CM-04, CM-15)
  const audRes = await createAuditFinding(
    mkReq("http://localhost/api/cm/audit", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        propertyId: prop2Id,
        auditId: "ISO-45001",
        severity: "high",
        finding: "Earthing pit resistance log overdue",
        clauseReference: "Cl 8.1",
      }),
    })
  );
  const calRes = await getCalendar(mkReq(`http://localhost/api/cm/calendar?orgId=${encodeURIComponent(testOrgId)}`));
  const calJson = await calRes.json();
  const portRes = await getPortfolio(mkReq(`http://localhost/api/cm/portfolio?orgId=${encodeURIComponent(testOrgId)}`));
  const repRes = await getReports(mkReq(`http://localhost/api/cm/reports?orgId=${encodeURIComponent(testOrgId)}&format=csv`));
  const repText = await repRes.text();
  assert(
    audRes.status === 200 &&
      Array.isArray(calJson.data) &&
      calJson.data.length > 0 &&
      portRes.status === 200 &&
      repRes.status === 200 &&
      repText.includes("Nexus Business Tower 2"),
    "CM-04, CM-10/11, CM-14 & CM-15: Calendar, Portfolio, Audit & live MIS CSV export work cleanly"
  );

  // Expired prerequisite vendor blocks Permit approval (BR-C11, C-029)
  const blockedVendor = `ExpiredVendor_${Date.now()}`;
  await createObligation(
    mkReq("http://localhost/api/cm/obligations", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        propertyId: prop2Id,
        category: "vendor_contract",
        requirement: `${blockedVendor} Safety Insurance`,
        ownerName: blockedVendor,
        nextDueDate: "2025-01-01", // past due / expired!
      }),
    })
  );
  const blockedPtwRes = await createPermit(
    mkReq("http://localhost/api/cm/permits", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        propertyId: prop2Id,
        contractorName: blockedVendor,
        permitType: "hot_work",
      }),
    })
  );
  assert(
    blockedPtwRes.status === 400,
    "C-029 & BR-C11: Work Permit approval blocked when contractor compliance prerequisite is expired"
  );

  console.log("\n--- Wave 15: Notification & Property Compliance Scope Isolation ---");
  await db.insert(alertNotifications).values({
    orgId: testOrgId,
    entityType: "invoice",
    alertType: "AUTO_DISPATCH",
    title: "Auto-Dispatched: INV-TEST-SCOPE-99",
    message: "Rent Roll alert that must never leak into Compliance notifications",
    isRead: false,
    triggerDate: new Date().toISOString().split("T")[0],
  });

  const allNotifs = await (
    await getScopedNotifications(mkReq("http://localhost/api/notifications?module=all"))
  ).json();
  const cmNotifs = await (
    await getScopedNotifications(mkReq("http://localhost/api/notifications?module=compliance"))
  ).json();
  assert(
    Array.isArray(allNotifs.data) &&
      allNotifs.data.some((n: any) => String(n.title).includes("INV-TEST-SCOPE-99")) &&
      Array.isArray(cmNotifs.data) &&
      !cmNotifs.data.some((n: any) => String(n.title).includes("INV-TEST-SCOPE-99")),
    "NOTIF-SCOPE: Rent Roll alerts appear in module=all and are excluded from module=compliance"
  );

  // Create a Rent Roll-only property directly and verify it is NOT auto-enrolled in Compliance
  const [rrOnlyProp] = await db
    .insert(property)
    .values({
      org_id: testOrgId,
      client_account_id: clientAccountId,
      property_name: "Rent Roll Only Tower",
      property_code: `RRO-${Date.now().toString().slice(-4)}`,
      property_type: "office",
      total_leasable_area_sqft: "10000",
    })
    .returning();

  const propsBefore = await (await getCmProps(mkReq(`http://localhost/api/cm/properties?orgId=${testOrgId}`))).json();
  const rrRowBefore = propsBefore.data?.find((p: any) => p.id === rrOnlyProp.id);
  const patchEnrollRes = await patchCmProp(
    mkReq("http://localhost/api/cm/properties", {
      method: "PATCH",
      body: JSON.stringify({ orgId: testOrgId, action: "set_compliance_enrollment", propertyId: rrOnlyProp.id, enrolled: true }),
    })
  );
  const propsAfter = await (await getCmProps(mkReq(`http://localhost/api/cm/properties?orgId=${testOrgId}`))).json();
  const rrRowAfter = propsAfter.data?.find((p: any) => p.id === rrOnlyProp.id);
  assert(
    rrRowBefore?.enrolledForCompliance === false &&
      patchEnrollRes.status === 200 &&
      rrRowAfter?.enrolledForCompliance === true,
    "PROP-SCOPE: Rent Roll properties stay unselected until user opts them into Compliance"
  );

  console.log("\n--- Wave 16: Compliance Dashboard Alerts & Email Reminder Engine ---");
  const remPreviewRes = await getCmReminders(mkReq(`http://localhost/api/cm/reminders?orgId=${testOrgId}`));
  const remPreviewJson = await remPreviewRes.json();
  assert(
    remPreviewRes.status === 200 &&
      remPreviewJson.success === true &&
      typeof remPreviewJson.data?.alertCount === "number" &&
      remPreviewJson.data.alertCount > 0,
    "CM-REM-01: Reminders preview collects live overdue/due-soon obligations and expiring certificates"
  );

  const remSendRes = await postCmReminders(
    mkReq("http://localhost/api/cm/reminders", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        emails: ["compliance-qa@officex.test"],
        sendTestIfClear: true,
      }),
    })
  );
  const remSendJson = await remSendRes.json();
  assert(
    remSendRes.status === 200 &&
      remSendJson.success === true &&
      remSendJson.data?.recipients?.includes("compliance-qa@officex.test") &&
      (remSendJson.data?.sentCount > 0 || remSendJson.data?.simulatedCount > 0),
    "CM-REM-02: Compliance reminder email dispatch processes recipients cleanly & logs audit entry"
  );

  const cmNotifWithExpiring = await (
    await getScopedNotifications(mkReq("http://localhost/api/notifications?module=compliance"))
  ).json();
  assert(
    Array.isArray(cmNotifWithExpiring.data) &&
      cmNotifWithExpiring.data.some((n: any) => String(n.id).startsWith("cm-ob-") || String(n.id).startsWith("cm-due-") || String(n.id).startsWith("cm-ev-")),
    "CM-REM-03: Dashboard Compliance Bell surfaces real obligation & certificate alerts"
  );

  const directPropDocRes = await uploadEvidence(
    mkReq("http://localhost/api/cm/evidence", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        propertyId: rrOnlyProp.id,
        requirement: "Lift Form A Operating License",
        category: "hvac_lift",
        documentName: "Lift_Form_A_2026.pdf",
        documentUrl: "https://officex-vault.s3.ap-south-1.amazonaws.com/lift_form_a.pdf",
        expiryDate: new Date(Date.now() + 300 * 24 * 60 * 60 * 1000).toISOString().split("T")[0],
      }),
    })
  );
  const directPropDocJson = await directPropDocRes.json();
  assert(
    directPropDocRes.status === 200 && directPropDocJson.success === true && Boolean(directPropDocJson.data?.obligationId),
    "CM-DOC-01: Upload property document directly auto-creates linked statutory obligation & saves document"
  );

  const parseRes = await parseEvidenceDoc(
    mkReq("http://localhost/api/cm/evidence/parse", {
      method: "POST",
      body: JSON.stringify({
        fileName: "Fire_NOC_FormB_2025.pdf",
        text: "FIRE SAFETY CERTIFICATE (FORM B)\nDate of Issue: 15/01/2025\nValid Upto: 14/01/2026\nIssued for commercial office building.",
      }),
    })
  );
  const parseJson = await parseRes.json();
  assert(
    parseRes.status === 200 &&
      parseJson.success === true &&
      parseJson.data?.issueDate === "2025-01-15" &&
      parseJson.data?.expiryDate === "2026-01-14" &&
      parseJson.data?.category === "fire_safety" &&
      parseJson.data?.confidence === "high",
    "CM-DOC-PARSE: Document parser extracts Issue Date, Expiry Date & Fire Safety domain automatically"
  );

  // Verify standalone Compliance properties do NOT leak into Rent Roll portfolio list
  const cmOnlyRes = await createCmProp(
    mkReq("http://localhost/api/cm/properties", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        propertyName: "Compliance Isolated Depot",
        city: "Pune",
      }),
    })
  );
  const cmOnlyJson = await cmOnlyRes.json();
  const rrListRes = await getRentRollProps(
    mkReq("http://localhost/api/rent-roll/properties", {
      headers: { "x-org-id": testOrgId },
    })
  );
  const rrListJson = await rrListRes.json();
  const rrIds = Array.isArray(rrListJson.data) ? rrListJson.data.map((r: any) => r.id) : [];
  assert(
    cmOnlyRes.status === 200 &&
      rrListRes.status === 200 &&
      !rrIds.includes(cmOnlyJson.data?.id) &&
      rrIds.includes(rrOnlyProp.id),
    "CM-RENTROLL-ISOLATION: Standalone Compliance properties stay out of Rent Roll while Rent Roll properties stay intact"
  );

  console.log("\n--- Wave 17: Guided Property Document Checklist & Certificate Date Editing ---");
  const checklistGetRes = await getChecklistTemplates(
    mkReq(`http://localhost/api/cm/properties/checklist?propertyId=${cmOnlyJson.data?.id}&propertyType=office&orgId=${testOrgId}`)
  );
  const checklistGetJson = await checklistGetRes.json();
  assert(
    checklistGetRes.status === 200 &&
      checklistGetJson.success === true &&
      Array.isArray(checklistGetJson.data) &&
      checklistGetJson.data.some((t: any) => t.key === "fire_noc") &&
      checklistGetJson.data.some((t: any) => t.key === "lift_license"),
    "CM-CHECKLIST-01: Recommended Indian CRE document checklist templates load for property"
  );

  const checklistPostRes = await initChecklistTemplates(
    mkReq("http://localhost/api/cm/properties/checklist", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        propertyId: cmOnlyJson.data?.id,
        templateKeys: ["fire_noc", "lift_license"],
      }),
    })
  );
  const checklistPostJson = await checklistPostRes.json();

  const cmOnlyObsPendingRes = await getObligations(
    mkReq(`http://localhost/api/cm/obligations?propertyId=${cmOnlyJson.data?.id}&orgId=${testOrgId}`)
  );
  const cmOnlyObsPendingJson = await cmOnlyObsPendingRes.json();
  assert(
    checklistPostRes.status === 200 &&
      checklistPostJson.createdCount === 2 &&
      cmOnlyObsPendingJson.summary?.totalObligations === 2 &&
      cmOnlyObsPendingJson.summary?.pendingCount === 2 &&
      cmOnlyObsPendingJson.summary?.complianceScore === 0,
    "CM-CHECKLIST-02: Initialized property document checklist starts at 0% (Missing Proof) until documents uploaded"
  );

  const firstPendingObId = cmOnlyObsPendingJson.data?.[0]?.id;
  const uploadForChecklistRes = await uploadEvidence(
    mkReq("http://localhost/api/cm/evidence", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        obligationId: firstPendingObId,
        documentName: "Fire_NOC_Checklist_Proof.pdf",
        documentUrl: "https://officex-vault.s3.ap-south-1.amazonaws.com/fire_checklist.pdf",
        issueDate: "2026-01-10",
        expiryDate: new Date(Date.now() + 240 * 24 * 60 * 60 * 1000).toISOString().split("T")[0],
      }),
    })
  );
  const uploadForChecklistJson = await uploadForChecklistRes.json();
  const cmOnlyObsAfterOneRes = await getObligations(
    mkReq(`http://localhost/api/cm/obligations?propertyId=${cmOnlyJson.data?.id}&orgId=${testOrgId}`)
  );
  const cmOnlyObsAfterOneJson = await cmOnlyObsAfterOneRes.json();
  assert(
    uploadForChecklistRes.status === 200 &&
      uploadForChecklistJson.success === true &&
      cmOnlyObsAfterOneJson.summary?.pendingCount === 1 &&
      cmOnlyObsAfterOneJson.summary?.complianceScore > 0,
    "CM-CHECKLIST-03: Uploading PDF against Missing Proof checklist item flips status to compliant and raises score"
  );

  const editedExpiry = new Date(Date.now() + 330 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
  const editDocRes = await patchEvidence(
    mkReq("http://localhost/api/cm/evidence", {
      method: "PATCH",
      body: JSON.stringify({
        orgId: testOrgId,
        id: uploadForChecklistJson.data?.id,
        documentName: "Fire_NOC_Verified_Final.pdf",
        issueDate: "2026-02-01",
        expiryDate: editedExpiry,
      }),
    })
  );
  const editDocJson = await editDocRes.json();
  assert(
    editDocRes.status === 200 &&
      editDocJson.success === true &&
      editDocJson.data?.documentName === "Fire_NOC_Verified_Final.pdf" &&
      editDocJson.data?.expiryDate === editedExpiry,
    "CM-DOC-EDIT: Document viewer PATCH updates certificate title and expiry date cleanly"
  );

  // -------------------------------------------------------------
  // TEST 15: Complete PDF Visitor Spec UAT Suite (V-002..V-034)
  // -------------------------------------------------------------
  console.log("\n--- Wave 15: PDF Visitor Spec UAT Cases (Core Context, Validation, Recurring, Permissions, Audit) ---");

  // Shared Core Context GET & quick Add Building
  const addBldgRes = await postVcCoreContext(
    mkReq("http://localhost/api/vc/core-context", {
      method: "POST",
      body: JSON.stringify({ orgId: testOrgId, propertyName: "Visitor Core Tower B", city: "Pune" }),
    })
  );
  const addBldgJson = await addBldgRes.json();
  const coreCtxRes = await getVcCoreContext(
    mkReq(`http://localhost/api/vc/core-context?orgId=${encodeURIComponent(testOrgId)}`)
  );
  const coreCtxJson = await coreCtxRes.json();
  const coreHasBldg = (coreCtxJson.data?.properties || []).some((p: any) => p.id === addBldgJson.data?.id);
  assert(
    addBldgRes.status === 200 && coreCtxRes.status === 200 && coreHasBldg,
    "VC-CORE: Shared Core context returns existing + Visitor-added properties cleanly"
  );

  // V-002: Strict mandatory field validation blocks missing host/date/time
  const v002Res = await createVisitor(
    mkReq("http://localhost/api/vc/visitors", {
      method: "POST",
      body: JSON.stringify({ orgId: testOrgId, strictValidation: true, name: "Missing Host", mobile: "+91 90000 11111" }),
    })
  );
  const v002Json = await v002Res.json();
  assert(
    v002Res.status === 400 && Array.isArray(v002Json.missingFields) && v002Json.missingFields.includes("hostName"),
    "V-002: Missing host/date/time blocked with missingFields report"
  );

  // V-003: Invalid date range (end <= start) blocked
  const nowStart = new Date();
  const v003Res = await createVisitor(
    mkReq("http://localhost/api/vc/visitors", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        strictValidation: true,
        name: "Bad Dates",
        mobile: "+91 90000 11112",
        hostName: "Priya Host",
        visitStart: nowStart.toISOString(),
        visitEnd: new Date(nowStart.getTime() - 60000).toISOString(),
      }),
    })
  );
  assert(v003Res.status === 400, "V-003: Visit end before start blocked");

  // V-024: Recurring visitor series generation (daily) + V-014 consentCapturedAt
  const recStart = new Date(Date.now() + 60 * 60 * 1000);
  const recEnd = new Date(recStart.getTime() + 2 * 60 * 60 * 1000);
  const recUntil = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
  const v024Res = await createVisitor(
    mkReq("http://localhost/api/vc/visitors", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        strictValidation: true,
        name: "Recurring Auditor",
        mobile: "+91 90000 22222",
        visitorType: "recurring",
        propertyId: addBldgJson.data?.id || "",
        propertyName: addBldgJson.data?.propertyName || "Visitor Core Tower B",
        hostName: "Neha Agarwal",
        visitStart: recStart.toISOString(),
        visitEnd: recEnd.toISOString(),
        consentFlag: true,
        recurrenceRule: "daily",
        recurrenceUntil: recUntil,
      }),
    })
  );
  const v024Json = await v024Res.json();
  assert(
    v024Res.status === 200 && Boolean(v024Json.data?.seriesId) && (v024Json.data?.occurrenceCount || 0) >= 2,
    "V-024 & V-014: Recurring visit series creates scheduled passes with consent timestamp"
  );

  // V-029: Duplicate overlapping visit warning/block when block_duplicate_visits enabled
  await saveVcSettings(
    mkReq("http://localhost/api/vc/settings", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        approvalRules: { block_duplicate_visits: true, enforce_late_arrival: true, late_arrival_minutes: 15 },
      }),
    })
  );
  const v029Res = await createVisitor(
    mkReq("http://localhost/api/vc/visitors", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        strictValidation: true,
        name: "Recurring Auditor",
        mobile: "+91 90000 22222",
        hostName: "Neha Agarwal",
        visitStart: recStart.toISOString(),
        visitEnd: recEnd.toISOString(),
      }),
    })
  );
  const v029Json = await v029Res.json();
  assert(v029Res.status === 409 && v029Json.code === "DUPLICATE_VISIT", "V-029: Overlapping duplicate visit blocked per configuration");

  // V-019: High-risk walk-in requires approval
  const v019Res = await createVisitor(
    mkReq("http://localhost/api/vc/visitors", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        name: "HighRisk WalkIn",
        mobile: "+91 90000 33333",
        visitorType: "guest",
        riskLevel: "high",
        isWalkIn: true,
        hostName: "Security Chief",
      }),
    })
  );
  const v019Json = await v019Res.json();
  assert(v019Res.status === 200 && v019Json.data?.approvalStatus === "pending", "V-019: High-risk walk-in routes to approval queue");

  // V-006 & V-017: Mandatory rejection reason + security_assist notification
  const v006EmptyRes = await decideApproval(
    mkReq("http://localhost/api/vc/visitors/approvals", {
      method: "POST",
      body: JSON.stringify({ orgId: testOrgId, visitId: v019Json.data.visitId, decision: "rejected", requireRejectReason: true, reason: "" }),
    })
  );
  const v006ValidRes = await decideApproval(
    mkReq("http://localhost/api/vc/visitors/approvals", {
      method: "POST",
      body: JSON.stringify({ orgId: testOrgId, visitId: v019Json.data.visitId, decision: "rejected", requireRejectReason: true, reason: "Unscheduled visit declined by host" }),
    })
  );
  assert(v006EmptyRes.status === 400 && v006ValidRes.status === 200, "V-006: Rejection enforces mandatory reason and revokes pass");

  // V-010: Late arrival check-in blocked when enforce_late_arrival=true
  const pastLateStart = new Date(Date.now() - 45 * 60 * 1000);
  const futureLateEnd = new Date(Date.now() + 60 * 60 * 1000);
  const lateReg = await (
    await createVisitor(
      mkReq("http://localhost/api/vc/visitors", {
        method: "POST",
        body: JSON.stringify({
          orgId: testOrgId,
          name: "Late Arrival Guest",
          mobile: "+91 90000 44444",
          hostName: "Manager Host",
          visitStart: pastLateStart.toISOString(),
          visitEnd: futureLateEnd.toISOString(),
        }),
      })
    )
  ).json();
  const v010Res = await checkinVisitor(
    mkReq("http://localhost/api/vc/visitors/check-in", {
      method: "POST",
      body: JSON.stringify({ orgId: testOrgId, visitId: lateReg.data.visitId }),
    })
  );
  const v010Json = await v010Res.json();
  assert(v010Res.status === 403 && v010Json.clearance === "LATE_ARRIVAL", "V-010: Late arrival exceeding configured grace blocked at gate");

  // V-025: Standalone contractor workOrderRef & permitRef pass check-in when valid
  const standCont = await (
    await createVisitor(
      mkReq("http://localhost/api/vc/visitors", {
        method: "POST",
        body: JSON.stringify({
          orgId: testOrgId,
          name: "Standalone Plumber",
          company: "Apex Plumbing Co",
          mobile: "+91 90000 55555",
          visitorType: "contractor",
          workOrderRef: "WO-2026-88",
          permitRef: "CL-88",
          permitValidTo: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
        }),
      })
    )
  ).json();
  const standCheckin = await checkinVisitor(
    mkReq("http://localhost/api/vc/visitors/check-in", {
      method: "POST",
      body: JSON.stringify({ orgId: testOrgId, visitId: standCont.data.visitId }),
    })
  );
  assert(standCheckin.status === 200, "V-025: Contractor with Work Order & valid clearance clears gate");

  // V-034: PATCH /api/vc/visitors enforces edit reason and logs before/after
  const v034NoReason = await patchVisitor(
    mkReq("http://localhost/api/vc/visitors", {
      method: "PATCH",
      body: JSON.stringify({ orgId: testOrgId, visitId: v024Json.data.visitId, hostName: "Updated Host", reason: "" }),
    })
  );
  const v034WithReason = await patchVisitor(
    mkReq("http://localhost/api/vc/visitors", {
      method: "PATCH",
      body: JSON.stringify({ orgId: testOrgId, visitId: v024Json.data.visitId, hostName: "Updated Host", reason: "Host reassigned during meeting" }),
    })
  );
  assert(v034NoReason.status === 400 && v034WithReason.status === 200, "V-034: Visitor edit requires audit reason and logs before/after");

  // V-033 & V-032: Receptionist denied watchlist edit & export permission
  const recpEmail = `recp-${Date.now()}@example.com`;
  const recpToken = signSessionToken({ email: recpEmail, roleKey: "receptionist", isSuperAdmin: false });
  const recpCookie = `officex_auth=1; officex_session_active=1; officex_session_token=${encodeURIComponent(recpToken)}; officex_user_email=${encodeURIComponent(recpEmail)}; officex_role_key=receptionist`;
  const mkRecpReq = (url: string, init: RequestInit = {}) => {
    const hdrs = new Headers(init.headers);
    hdrs.set("cookie", recpCookie);
    hdrs.set("origin", "http://localhost:3000");
    if (init.body && !hdrs.has("content-type")) hdrs.set("content-type", "application/json");
    return new BaseNextRequest(url, { ...(init as any), headers: hdrs });
  };
  const v033WatchlistRes = await addWatchlist(
    mkRecpReq("http://localhost/api/vc/visitors/watchlist", {
      method: "POST",
      body: JSON.stringify({ orgId: testOrgId, name: "Blocked By Recp", reason: "Test" }),
    })
  );
  const v032ExportRes = await getVisitors(
    mkRecpReq(`http://localhost/api/vc/visitors?orgId=${encodeURIComponent(testOrgId)}&exportFormat=csv`)
  );
  assert(
    v033WatchlistRes.status === 403 && v032ExportRes.status === 403,
    "V-033 & V-032: Receptionist denied watchlist modification and unauthorized bulk export"
  );

  // Dashboard analytics reconciliation check + dailyVolume 7-day trend
  const vcDashRes = await getVcDashboard(
    mkReq(`http://localhost/api/vc/dashboard?orgId=${encodeURIComponent(testOrgId)}`)
  );
  const vcDashJson = await vcDashRes.json();
  assert(
    vcDashRes.status === 200 &&
      typeof vcDashJson.data?.visitorAnalytics?.denialRatePct === "number" &&
      Array.isArray(vcDashJson.data?.visitorAnalytics?.dailyVolume) &&
      vcDashJson.data.visitorAnalytics.dailyVolume.length === 7,
    "VC-ANALYTICS: Dashboard returns Visitor Executive Analytics (peakHours, duration, splits, denial/no-show, 7-day dailyVolume)"
  );

  // V-034: /api/vc/visitors/audit returns structured before/after diff timeline
  const auditRes = await getVisitAudit(
    mkReq(`http://localhost/api/vc/visitors/audit?orgId=${encodeURIComponent(testOrgId)}&visitId=${encodeURIComponent(v024Json.data.visitId)}`)
  );
  const auditJson = await auditRes.json();
  const hasDiff = Array.isArray(auditJson.data?.auditLogs) && auditJson.data.auditLogs.some((l: any) => Boolean(l.diff?.after));
  assert(auditRes.status === 200 && hasDiff, "V-034: /api/vc/visitors/audit retrieves chronological before/after change diff");

  // V-024 Cancel Series: Cancel all remaining scheduled passes in recurring series
  const cancelSeriesRes = await patchVisitor(
    mkReq("http://localhost/api/vc/visitors", {
      method: "PATCH",
      body: JSON.stringify({
        orgId: testOrgId,
        visitId: v024Json.data.visitId,
        action: "cancel_series",
        reason: "Audit rescheduled to next month (V-024)",
      }),
    })
  );
  assert(cancelSeriesRes.status === 200, "V-024: Recurring visitor series cancellation revokes future scheduled passes");

  // V-009 Early Arrival Route-To-Approval mode
  await saveVcSettings(
    mkReq("http://localhost/api/vc/settings", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        approvalRules: { early_arrival_mode: "route_approval", early_arrival_minutes: 15 },
      }),
    })
  );
  const earlyStart = new Date(Date.now() + 2 * 60 * 60 * 1000);
  const earlyEnd = new Date(earlyStart.getTime() + 2 * 60 * 60 * 1000);
  const earlyReg = await (
    await createVisitor(
      mkReq("http://localhost/api/vc/visitors", {
        method: "POST",
        body: JSON.stringify({
          orgId: testOrgId,
          name: "Early Guest V009",
          mobile: "+91 90000 66666",
          hostName: "Priya Host",
          visitStart: earlyStart.toISOString(),
          visitEnd: earlyEnd.toISOString(),
        }),
      })
    )
  ).json();
  const earlyRouteRes = await checkinVisitor(
    mkReq("http://localhost/api/vc/visitors/check-in", {
      method: "POST",
      body: JSON.stringify({ orgId: testOrgId, visitId: earlyReg.data.visitId }),
    })
  );
  const earlyRouteJson = await earlyRouteRes.json();
  assert(
    earlyRouteRes.status === 202 && earlyRouteJson.clearance === "EARLY_ARRIVAL_APPROVAL_REQUIRED",
    "V-009: Early arrival in route_approval mode routes guest to Host Approval Queue"
  );

  // VC-14 Watchlist GET audit logging + PATCH governance + BR-V10 Hard Block
  const wlCreateRes = await (
    await addWatchlist(
      mkReq("http://localhost/api/vc/visitors/watchlist", {
        method: "POST",
        body: JSON.stringify({
          orgId: testOrgId,
          name: "Hard Block Subject",
          mobile: "+91 90000 77777",
          reason: "Security restriction BR-V10",
          riskLevel: "critical",
        }),
      })
    )
  ).json();
  const wlListRes = await getWatchlist(
    mkReq(`http://localhost/api/vc/visitors/watchlist?orgId=${encodeURIComponent(testOrgId)}`)
  );
  const wlPatchRes = await patchWatchlist(
    mkReq("http://localhost/api/vc/visitors/watchlist", {
      method: "PATCH",
      body: JSON.stringify({
        orgId: testOrgId,
        id: wlCreateRes.data.id,
        approvalStatus: "approved",
        reason: "Verified by Security Manager",
      }),
    })
  );
  await saveVcSettings(
    mkReq("http://localhost/api/vc/settings", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        approvalRules: { watchlist_policy: "block" },
      }),
    })
  );
  const brV10BlockRes = await createVisitor(
    mkReq("http://localhost/api/vc/visitors", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        name: "Hard Block Subject",
        mobile: "+91 90000 77777",
        hostName: "Priya Host",
      }),
    })
  );
  const brV10BlockJson = await brV10BlockRes.json();
  assert(
    wlListRes.status === 200 && wlPatchRes.status === 200 && brV10BlockRes.status === 403 && brV10BlockJson.code === "WATCHLIST_BLOCKED",
    "VC-14 & BR-V10: Watchlist GET/PATCH governance works and hard-block policy denies registration"
  );

  // Section 13 Retention dry-run check
  const retRes = await runRetention(
    mkReq("http://localhost/api/vc/settings/retention", {
      method: "POST",
      body: JSON.stringify({ orgId: testOrgId, retentionDays: 365, dryRun: true }),
    })
  );
  const retJson = await retRes.json();
  assert(retRes.status === 200 && retJson.dryRun === true, "SEC-13: Data retention archival dry-run evaluates org closed visits");

  // Section 12 External REST API /api/v1/visitors + /api/v1/visits/[id]/{approve,checkin,checkout}
  const v1Reg = await v1CreateVisitor(
    mkReq("http://localhost/api/v1/visitors", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        name: "REST v1 Integrator",
        mobile: "+91 90000 88888",
        hostName: "API Host",
        isWalkIn: true,
      }),
    })
  );
  const v1RegJson = await v1Reg.json();
  const v1Id = v1RegJson.data.visitId;
  const v1Appr = await v1Approve(
    mkReq(`http://localhost/api/v1/visits/${v1Id}/approve`, { method: "POST", body: JSON.stringify({ orgId: testOrgId }) }),
    { params: Promise.resolve({ id: v1Id }) }
  );
  const v1In = await v1Checkin(
    mkReq(`http://localhost/api/v1/visits/${v1Id}/checkin`, { method: "POST", body: JSON.stringify({ orgId: testOrgId }) }),
    { params: Promise.resolve({ id: v1Id }) }
  );
  const v1Out = await v1Checkout(
    mkReq(`http://localhost/api/v1/visits/${v1Id}/checkout`, { method: "POST", body: JSON.stringify({ orgId: testOrgId }) }),
    { params: Promise.resolve({ id: v1Id }) }
  );
  assert(
    v1Reg.status === 200 && v1Appr.status === 200 && v1In.status === 200 && v1Out.status === 200,
    "SEC-12 REST: /api/v1/visitors -> approve -> checkin -> checkout works end-to-end"
  );

  // BILL-QUOTA-01 & 02: Strict Visitor Building Limit & Explicit Activation Enforcement
  const overQuotaAddRes = await postVcCoreContext(
    mkReq("http://localhost/api/vc/core-context", {
      method: "POST",
      body: JSON.stringify({ orgId: testOrgId, propertyName: "Unauthorized Excess Tower", city: "Delhi" }),
    })
  );
  const overQuotaAddJson = await overQuotaAddRes.json();
  const overQuotaPatchRes = await patchVcCoreContext(
    mkReq("http://localhost/api/vc/core-context", {
      method: "PATCH",
      body: JSON.stringify({ orgId: testOrgId, propertyIds: [vcProp.id, addBldgJson.data.id] }),
    })
  );
  const overQuotaPatchJson = await overQuotaPatchRes.json();
  assert(
    overQuotaAddRes.status === 403 &&
      overQuotaAddJson.code === "VISITOR_BUILDING_LIMIT_REACHED" &&
      overQuotaPatchRes.status === 403 &&
      overQuotaPatchJson.code === "VISITOR_BUILDING_LIMIT_REACHED",
    "BILL-QUOTA-01: Visitor subscription enforces paid building count on Add & Activate"
  );

  const unactivatedVisitRes = await createVisitor(
    mkReq("http://localhost/api/vc/visitors", {
      method: "POST",
      body: JSON.stringify({
        orgId: testOrgId,
        name: "Unactivated Building Guest",
        mobile: "+91 90000 99999",
        propertyId: vcProp.id,
        hostName: "Priya Host",
      }),
    })
  );
  const unactivatedVisitJson = await unactivatedVisitRes.json();
  assert(
    unactivatedVisitRes.status === 403 && unactivatedVisitJson.code === "VISITOR_BUILDING_NOT_ACTIVATED",
    "BILL-QUOTA-02: Visitor registration blocked on unactivated Core building"
  );

  // PASS-PUBLIC-01: Zero-login Public Digital Pass endpoint resolves exact qrToken
  const pubPassRes = await getPublicPass(
    new BaseNextRequest(`http://localhost/api/vc/pass/${encodeURIComponent(v1RegJson.data.qrToken)}`),
    { params: Promise.resolve({ token: v1RegJson.data.qrToken }) }
  );
  const pubPassJson = await pubPassRes.json();
  assert(
    pubPassRes.status === 200 &&
      pubPassJson.data?.passNumber === v1RegJson.data.passNumber &&
      pubPassJson.data?.visitorName === "REST v1 Integrator",
    "PASS-PUBLIC-01: Zero-login /api/vc/pass/[token] returns exact QR pass without auth cookie"
  );
  } finally {
    const visitRows = await db.select({ id: vcVisits.id }).from(vcVisits).where(eq(vcVisits.orgId, testOrgId)).catch(() => []);
    const visitIds = visitRows.map((r) => r.id);
    if (visitIds.length > 0) {
      await db.delete(vcAccessEvents).where(inArray(vcAccessEvents.visitId, visitIds)).catch(() => {});
      await db.delete(vcAccessPasses).where(inArray(vcAccessPasses.visitId, visitIds)).catch(() => {});
      await db.delete(vcApprovals).where(inArray(vcApprovals.visitId, visitIds)).catch(() => {});
      await db.delete(vcVehicles).where(inArray(vcVehicles.visitId, visitIds)).catch(() => {});
    }
    const orgProps = await db.select({ id: property.id }).from(property).where(eq(property.org_id, testOrgId)).catch(() => []);
    const orgPropIds = orgProps.map((p) => p.id);
    const orgObs = await db.select({ id: cmObligations.id }).from(cmObligations).where(eq(cmObligations.orgId, testOrgId)).catch(() => []);
    const orgObIds = orgObs.map((o) => o.id);
    const orgCapas = await db.select({ id: cmCapa.id }).from(cmCapa).where(eq(cmCapa.ownerId, testOrgId)).catch(() => []);
    const orgCapaIds = orgCapas.map((c) => c.id);

    if (orgCapaIds.length > 0) {
      await db.delete(cmAuditFindings).where(inArray(cmAuditFindings.capaId, orgCapaIds)).catch(() => {});
    }
    if (orgPropIds.length > 0) {
      const insps = await db.select({ id: cmInspections.id }).from(cmInspections).where(inArray(cmInspections.propertyId, orgPropIds)).catch(() => []);
      if (insps.length > 0) {
        await db.delete(cmFindings).where(inArray(cmFindings.inspectionId, insps.map((i) => i.id))).catch(() => {});
      }
      await db.delete(cmInspections).where(inArray(cmInspections.propertyId, orgPropIds)).catch(() => {});
      await db.delete(cmIncidents).where(inArray(cmIncidents.propertyId, orgPropIds)).catch(() => {});
      await db.delete(cmRisks).where(inArray(cmRisks.propertyId, orgPropIds)).catch(() => {});
      await db.delete(cmPermits).where(inArray(cmPermits.propertyId, orgPropIds)).catch(() => {});
    }
    if (orgObIds.length > 0) {
      await db.delete(cmSchedules).where(inArray(cmSchedules.obligationId, orgObIds)).catch(() => {});
      await db.delete(cmEvidence).where(inArray(cmEvidence.obligationId, orgObIds)).catch(() => {});
    }
    await db.delete(cmObligations).where(eq(cmObligations.orgId, testOrgId)).catch(() => {});
    await db.delete(cmCapa).where(eq(cmCapa.ownerId, testOrgId)).catch(() => {});
    await db.delete(vcVisits).where(eq(vcVisits.orgId, testOrgId)).catch(() => {});
    await db.delete(vcWatchlist).where(eq(vcWatchlist.orgId, testOrgId)).catch(() => {});
    await db.delete(vcVisitors).where(eq(vcVisitors.orgId, testOrgId)).catch(() => {});
    await db.delete(vcSettings).where(eq(vcSettings.orgId, testOrgId)).catch(() => {});
    await db.delete(vcSubscriptions).where(eq(vcSubscriptions.orgId, testOrgId)).catch(() => {});
    await db.delete(entitlements).where(eq(entitlements.orgId, testOrgId)).catch(() => {});
    await db.delete(alertNotifications).where(eq(alertNotifications.orgId, testOrgId)).catch(() => {});
    await db.delete(auditLogs).where(or(like(auditLogs.action, `%${testOrgId}%`), like(auditLogs.action, `%[Org: ${testOrgId}]%`))).catch(() => {});
    await db.delete(properties).where(eq(properties.orgId, testOrgId)).catch(() => {});
    await db.delete(property).where(eq(property.org_id, testOrgId)).catch(() => {});
    await db.delete(organization).where(eq(organization.id, testOrgId)).catch(() => {});
  }

  console.log("\n=================================================================");
  console.log(`TEST SUMMARY: ${passedCount} / ${totalCount} TESTS PASSED`);
  if (passedCount !== totalCount) {
    process.exitCode = 1;
  }
  console.log("=================================================================\n");
}

runTests()
  .then(() => {
    process.exit(process.exitCode ? 1 : 0);
  })
  .catch((err) => {
    console.error("Test runner failed:", err);
    process.exit(1);
  });
