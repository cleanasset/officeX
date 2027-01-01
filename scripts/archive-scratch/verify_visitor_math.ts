import {
  evaluateVisitorClearance,
  computeVisitorAnalytics,
  isWithinQuietHours,
  isSafeWebhookUrl,
  normalizeVisitorQrToken,
} from "../src/lib/vc-visitor-helpers";
import { computeEmergencyRollCall } from "../src/lib/visitor-compliance-engine";

let passed = 0;
let failed = 0;

function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++;
    console.log(`PASS: ${name}${detail ? ` (${detail})` : ""}`);
  } else {
    failed++;
    console.error(`FAIL: ${name}${detail ? ` (${detail})` : ""}`);
  }
}

console.log("=== 1. Visitor Clearance State Machine Tests ===");
const baseNow = new Date("2026-12-10T10:00:00+05:30");
const baseDefaults = {
  checkoutAt: null as Date | null,
  validFrom: new Date("2026-12-10T09:00:00+05:30"),
  validTo: new Date("2026-12-10T18:00:00+05:30"),
  isWatchlisted: false,
  now: baseNow,
};

{
  const r = evaluateVisitorClearance({
    ...baseDefaults,
    visitStatus: "scheduled",
    approvalStatus: "auto_approved",
    isWatchlisted: true,
    watchlistReason: "Trespassing",
  });
  check("Watchlist blocks entry", !r.canCheckIn && r.clearance === "WATCHLIST_MATCH");
}

{
  const rRej = evaluateVisitorClearance({ ...baseDefaults, visitStatus: "scheduled", approvalStatus: "rejected" });
  check("Rejected blocked", !rRej.canCheckIn && rRej.clearance === "VISIT_REJECTED");

  const rCan = evaluateVisitorClearance({ ...baseDefaults, visitStatus: "cancelled", approvalStatus: "auto_approved" });
  check("Cancelled blocked", !rCan.canCheckIn && rCan.clearance === "VISIT_CANCELLED");

  const rOut = evaluateVisitorClearance({
    ...baseDefaults,
    visitStatus: "checked_out",
    approvalStatus: "approved",
    checkoutAt: new Date("2026-12-10T09:30:00+05:30"),
  });
  check("Checked-out pass cannot be reused", !rOut.canCheckIn && rOut.clearance === "PASS_ALREADY_USED");

  const rRet = evaluateVisitorClearance({
    ...baseDefaults,
    visitStatus: "scheduled",
    approvalStatus: "approved",
    passStatus: "returned",
  });
  check("Returned pass status blocked", !rRet.canCheckIn && rRet.clearance === "PASS_ALREADY_USED");

  const rIn = evaluateVisitorClearance({
    ...baseDefaults,
    visitStatus: "checked_in",
    approvalStatus: "approved",
  });
  check("Duplicate check-in blocked", !rIn.canCheckIn && rIn.clearance === "ALREADY_INSIDE");
}

{
  const rPend = evaluateVisitorClearance({ ...baseDefaults, visitStatus: "scheduled", approvalStatus: "pending" });
  check("Pending approval blocked", !rPend.canCheckIn && rPend.clearance === "APPROVAL_PENDING");
}

{
  const rEarlyBlock = evaluateVisitorClearance({
    ...baseDefaults,
    visitStatus: "scheduled",
    approvalStatus: "auto_approved",
    validFrom: new Date("2026-12-10T10:31:00+05:30"),
    validTo: new Date("2026-12-10T14:00:00+05:30"),
    earlyArrivalMinutes: 30,
  });
  check("Early arrival > grace blocked", !rEarlyBlock.canCheckIn && rEarlyBlock.clearance === "EARLY_ARRIVAL" && rEarlyBlock.isEarly);

  const rEarlyEdge = evaluateVisitorClearance({
    ...baseDefaults,
    visitStatus: "scheduled",
    approvalStatus: "auto_approved",
    validFrom: new Date("2026-12-10T10:30:00+05:30"),
    validTo: new Date("2026-12-10T14:00:00+05:30"),
    earlyArrivalMinutes: 30,
  });
  check("Early arrival exactly at grace boundary cleared", rEarlyEdge.canCheckIn && rEarlyEdge.clearance === "CLEARED");

  const rEarlyRoute = evaluateVisitorClearance({
    ...baseDefaults,
    visitStatus: "scheduled",
    approvalStatus: "auto_approved",
    validFrom: new Date("2026-12-10T11:30:00+05:30"),
    validTo: new Date("2026-12-10T14:00:00+05:30"),
    earlyArrivalMinutes: 30,
    earlyArrivalMode: "route_approval",
  });
  check("Early arrival route_approval allows gated check-in", rEarlyRoute.canCheckIn && rEarlyRoute.isEarly);
}

{
  const rLateWarn = evaluateVisitorClearance({
    ...baseDefaults,
    visitStatus: "scheduled",
    approvalStatus: "auto_approved",
    validFrom: new Date("2026-12-10T08:00:00+05:30"),
    validTo: new Date("2026-12-10T14:00:00+05:30"),
    lateArrivalMinutes: 60,
    enforceLateArrival: false,
  });
  check("Late arrival (non-enforced) flags isLate=true but clears", rLateWarn.canCheckIn && rLateWarn.isLate);

  const rLateBlock = evaluateVisitorClearance({
    ...baseDefaults,
    visitStatus: "scheduled",
    approvalStatus: "auto_approved",
    validFrom: new Date("2026-12-10T08:00:00+05:30"),
    validTo: new Date("2026-12-10T14:00:00+05:30"),
    lateArrivalMinutes: 60,
    enforceLateArrival: true,
  });
  check("Late arrival (enforced) blocks entry", !rLateBlock.canCheckIn && rLateBlock.clearance === "LATE_ARRIVAL");

  const rExp = evaluateVisitorClearance({
    ...baseDefaults,
    visitStatus: "scheduled",
    approvalStatus: "auto_approved",
    validFrom: new Date("2026-12-10T07:00:00+05:30"),
    validTo: new Date("2026-12-10T09:59:59+05:30"),
  });
  check("Expired pass blocked", !rExp.canCheckIn && rExp.clearance === "PASS_EXPIRED" && rExp.isExpired);
}

console.log("\n=== 2. Visitor Analytics & IST Timezone Accuracy Tests ===");
const istEarlyMorning = new Date("2026-12-10T01:00:00+05:30");
const istCheckOut = new Date("2026-12-10T02:30:00+05:30");
const analytics = computeVisitorAnalytics(
  [
    {
      visitStart: istEarlyMorning,
      checkinAt: istEarlyMorning,
      checkoutAt: istCheckOut,
      status: "checked_out",
      approvalStatus: "approved",
      visitorType: "guest",
      tenantName: "Acme Corp",
      hostName: "Riya",
      propertyId: "prop-1",
      propertyName: "Tower A",
      visitEnd: istCheckOut,
    },
    {
      visitStart: new Date("2026-12-09T10:00:00+05:30"),
      checkinAt: null,
      checkoutAt: null,
      status: "scheduled",
      approvalStatus: "auto_approved",
      visitorType: "contractor",
      tenantName: "Acme Corp",
      hostName: "Riya",
      propertyId: "prop-1",
      propertyName: "Tower A",
      visitEnd: new Date("2026-12-09T12:00:00+05:30"),
    },
    {
      visitStart: new Date("2026-12-09T11:00:00+05:30"),
      checkinAt: null,
      checkoutAt: null,
      status: "denied",
      approvalStatus: "rejected",
      visitorType: "guest",
      tenantName: "Beta",
      hostName: "Aman",
      propertyId: "prop-1",
      propertyName: "Tower A",
      visitEnd: new Date("2026-12-09T13:00:00+05:30"),
    },
  ],
  new Date("2026-12-10T15:00:00+05:30").getTime()
);

check("avgDurationMinutes = 90", analytics.avgDurationMinutes === 90, `got ${analytics.avgDurationMinutes}`);
check("denialRatePct = 33 (1/3)", analytics.denialRatePct === 33, `got ${analytics.denialRatePct}`);
check("noShowRatePct = 33 (1/3)", analytics.noShowRatePct === 33, `got ${analytics.noShowRatePct}`);
check("contractorCount = 1", analytics.contractorCount === 1, `got ${analytics.contractorCount}`);

const day20261210 = analytics.dailyVolume.find((d) => d.date === "2026-12-10");
const hour01 = analytics.peakHours.find((h) => h.hour === "01:00");
check(
  "IST 01:00 AM bucket recorded under 2026-12-10 & 01:00",
  day20261210?.count === 1 && hour01?.count === 1,
  `dec10=${day20261210?.count} peak01=${hour01?.count}`
);

console.log("\n=== 3. Emergency Roll Call & Security Helpers ===");
const roll = computeEmergencyRollCall([
  { id: "1", visitorName: "A", hostName: "H1", building: "B1", floor: "F1", checkinAt: "2026-12-10T09:00:00Z", status: "checked_in", evacuationStatus: "SAFE" },
  { id: "2", visitorName: "B", hostName: "H1", building: "B1", floor: "F1", checkinAt: "2026-12-10T09:30:00Z", status: "checked_in", evacuationStatus: "UNACCOUNTED" },
  { id: "3", visitorName: "C", hostName: "H2", building: "B1", floor: "F2", checkinAt: "2026-12-10T09:45:00Z", status: "checked_in", evacuationStatus: "UNACCOUNTED" },
]);
check("RollCall totals exact", roll.totalInside === 3 && roll.safeCount === 1 && roll.unaccountedCount === 2, JSON.stringify(roll));
check("QR URL normalization extracts raw OXP token", normalizeVisitorQrToken("https://officex.pro/pass/OXP-ABC123_xyz") === "OXP-ABC123_xyz");
check("Webhook SSRF guard blocks localhost & metadata IP", !isSafeWebhookUrl("http://127.0.0.1:8080/hook") && !isSafeWebhookUrl("http://169.254.169.254/latest") && !isSafeWebhookUrl("http://localhost:3000/api") && isSafeWebhookUrl("https://hooks.slack.com/services/a/b"));
check("Quiet hours evaluates IST (+05:30) consistently", isWithinQuietHours({ quiet_hours_enabled: true, quiet_hours_start: "22:00", quiet_hours_end: "07:00" }, new Date("2026-12-10T23:30:00+05:30")) === true && isWithinQuietHours({ quiet_hours_enabled: true, quiet_hours_start: "22:00", quiet_hours_end: "07:00" }, new Date("2026-12-10T12:00:00+05:30")) === false);

console.log(`\nSUMMARY: passed=${passed}, failed=${failed}`);
if (failed > 0) process.exitCode = 1;
