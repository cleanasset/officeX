import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();
import {
  computeLiveSlaState,
  computeSlaDeadlines,
  computeSlaPortfolioMetrics,
  hasTimeOverlap,
  parseTimeToMinutes,
} from "../src/lib/helpdesk/helpdesk-engine";
import { getHelpdeskEntitlements } from "../src/lib/helpdesk/helpdesk-entitlements";
import { computeAuthoritativeSubscriptionAmountInr } from "../src/lib/ppm/ppm-entitlements";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${name}${detail ? ` (${detail})` : ""}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${name} -> ${detail || "failed"}`);
  }
}

async function main() {
  console.log("=== 1. SLA Deadline & Live Countdown Engine ===");
  const base = new Date("2026-12-10T10:00:00.000Z");
  const crit = computeSlaDeadlines("Critical", base);
  check("Critical response SLA = 15m", crit.responseDeadline.getTime() - base.getTime() === 15 * 60_000);
  check("Critical resolution SLA = 60m", crit.resolutionDeadline.getTime() - base.getTime() === 60 * 60_000);

  const med = computeSlaDeadlines("Medium", base);
  check("Medium response SLA = 60m", med.responseDeadline.getTime() - base.getTime() === 60 * 60_000);
  check("Medium resolution SLA = 240m", med.resolutionDeadline.getTime() - base.getTime() === 240 * 60_000);

  // Active ticket 10 mins in (50m left on 60m window -> Normal)
  const evalNormal = computeLiveSlaState(
    {
      priority: "Critical",
      status: "open",
      createdAt: base,
      slaResponseDeadline: crit.responseDeadline,
      slaResolutionDeadline: crit.resolutionDeadline,
    },
    base.getTime() + 10 * 60_000
  );
  check("Normal SLA with 50m left", evalNormal.slaState === "Normal" && evalNormal.remainingMinutes === 50);

  // Active ticket 50 mins in (10m left <= 25% -> At Risk)
  const evalRisk = computeLiveSlaState(
    {
      priority: "Critical",
      status: "assigned",
      createdAt: base,
      slaResponseDeadline: crit.responseDeadline,
      slaResolutionDeadline: crit.resolutionDeadline,
    },
    base.getTime() + 50 * 60_000
  );
  check("At Risk SLA with 10m left", evalRisk.slaState === "At Risk" && evalRisk.remainingMinutes === 10);

  // Active ticket 75 mins in (-15m -> Breached)
  const evalBreach = computeLiveSlaState(
    {
      priority: "Critical",
      status: "in-progress",
      createdAt: base,
      slaResponseDeadline: crit.responseDeadline,
      slaResolutionDeadline: crit.resolutionDeadline,
    },
    base.getTime() + 75 * 60_000
  );
  check("Breached SLA overdue by 15m", evalBreach.slaState === "Breached" && evalBreach.slaRemaining === "Overdue by 15m");

  // Resolved on time vs late
  const evalResolvedOk = computeLiveSlaState(
    {
      priority: "Critical",
      status: "resolved",
      createdAt: base,
      slaResponseDeadline: crit.responseDeadline,
      slaResolutionDeadline: crit.resolutionDeadline,
      respondedAt: new Date(base.getTime() + 10 * 60_000),
      resolvedAt: new Date(base.getTime() + 45 * 60_000),
    },
    base.getTime() + 120 * 60_000
  );
  check("Resolved on time stays Met (Normal)", evalResolvedOk.resolutionMet && evalResolvedOk.slaState === "Normal");

  console.log("\n=== 2. Portfolio Metrics & Time Overlap Guard ===");
  const port = computeSlaPortfolioMetrics(
    [
      {
        category: "HVAC",
        priority: "Critical",
        status: "resolved",
        createdAt: base,
        slaResponseDeadline: crit.responseDeadline,
        slaResolutionDeadline: crit.resolutionDeadline,
        respondedAt: new Date(base.getTime() + 10 * 60_000),
        resolvedAt: new Date(base.getTime() + 45 * 60_000),
      },
      {
        category: "Electrical",
        priority: "Critical",
        status: "open",
        createdAt: base,
        slaResponseDeadline: crit.responseDeadline,
        slaResolutionDeadline: crit.resolutionDeadline,
      },
    ],
    base.getTime() + 90 * 60_000
  );
  check("Portfolio 1 met / 1 breached = 50% compliance", port.slaCompliancePct === 50 && port.breachedOpenCount === 1);

  check("Valid HH:MM time parser", parseTimeToMinutes("14:30") === 870);
  check("Overlapping slots detected (10:00-11:00 vs 10:30-11:30)", hasTimeOverlap("10:00", "11:00", "10:30", "11:30") === true);
  check("Adjacent slots allowed (10:00-11:00 vs 11:00-12:00)", hasTimeOverlap("10:00", "11:00", "11:00", "12:00") === false);

  console.log("\n=== 3. Helpdesk Entitlements & Authoritative Pricing ===");
  check("Entitlements recognize 'Tenant Helpdesk & Rooms' & 'CAFM'",
    getHelpdeskEntitlements("Tenant Helpdesk & Rooms").tier === "standalone" &&
    getHelpdeskEntitlements("CAFM Pro Suite").tier === "cafm" &&
    getHelpdeskEntitlements("Visitor Pass").tier === "none"
  );

  const twoBldg = await computeAuthoritativeSubscriptionAmountInr({
    productCode: "HELPDESK",
    billingCycle: "monthly",
    propertyCount: 2,
  });
  check("Helpdesk 2 buildings monthly = 2 * unitPrice", twoBldg.finalAmountInr === twoBldg.unitPriceInr * 2, JSON.stringify(twoBldg));

  const annualCoupon = await computeAuthoritativeSubscriptionAmountInr({
    productCode: "HELPDESK",
    billingCycle: "annual",
    propertyCount: 1,
    discountPct: 50,
  });
  const expectedAnnual = Math.round(annualCoupon.unitPriceInr * 0.85) * 12;
  check("Helpdesk annual (15% off) + 50% coupon exact", annualCoupon.billedTotalBeforeDiscountInr === expectedAnnual && annualCoupon.finalAmountInr === Math.round((expectedAnnual * 0.5) * 100) / 100, JSON.stringify(annualCoupon));

  console.log(`\nSUMMARY: passed=${passed}, failed=${failed}`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
