import {
  computePpmStats,
  evaluateEffectiveTaskStatus,
  formatWeekLabel,
  generateWeeklySlots,
  getDefaultChecklistForCategory,
  getQuarterWeeks,
  getScheduledDateForWeek,
} from "../src/lib/ppm/ppm-engine";
import {
  computeAuthoritativeSubscriptionAmountInr,
  getPpmEntitlements,
  PPM_PRICE_PER_BUILDING_INR,
} from "../src/lib/ppm/ppm-entitlements";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail?: string) {
  if (ok) {
    passed++;
    console.log(`  [PASS] ${name}${detail ? ` (${detail})` : ""}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${name} -> ${detail || "assertion failed"}`);
  }
}

async function main() {
  console.log("=== 1. 52-Week PPM Schedule Generation Math ===");
  const wWeekly = generateWeeklySlots("weekly", 1);
  const wBi = generateWeeklySlots("biweekly", 1);
  const wMo = generateWeeklySlots("monthly", 1);
  const wQtr = generateWeeklySlots("quarterly", 2);
  const wHalf = generateWeeklySlots("half_yearly", 5);
  const wAnn = generateWeeklySlots("annual", 14);

  check("Weekly generates 52 unique slots", wWeekly.length === 52 && wWeekly[0] === 1 && wWeekly[51] === 52);
  check("Bi-weekly generates 26 slots", wBi.length === 26 && wBi[0] === 1 && wBi[1] === 3);
  check("Monthly generates 12 unique slots across W01-W52", wMo.length === 12 && wMo[0] === 1 && wMo[11] === 49, JSON.stringify(wMo));
  check("Quarterly from W02 generates 4 slots (2,15,28,41)", wQtr.length === 4 && JSON.stringify(wQtr) === "[2,15,28,41]", JSON.stringify(wQtr));
  check("Half-yearly from W05 generates 2 slots (5,31)", wHalf.length === 2 && JSON.stringify(wHalf) === "[5,31]");
  check("Annual from W14 generates 1 slot (14)", wAnn.length === 1 && wAnn[0] === 14);

  check("Quarter Q1 weeks exact (W01-W13)", getQuarterWeeks("Q1")?.length === 13 && getQuarterWeeks("Q1")?.[0] === 1 && getQuarterWeeks("Q1")?.[12] === 13);
  check("Quarter Q4 weeks exact (W40-W52)", getQuarterWeeks("Q4")?.length === 13 && getQuarterWeeks("Q4")?.[0] === 40 && getQuarterWeeks("Q4")?.[12] === 52);
  check("Week date anchors cleanly in year (W01 = Jan 7, W52 <= Dec 31)", getScheduledDateForWeek(2026, 1) === "2026-01-07" && getScheduledDateForWeek(2026, 52) <= "2026-12-31");
  check("Week label padded cleanly (W04)", formatWeekLabel(4) === "W04");
  check("Category checklist auto-populates for HVAC", getDefaultChecklistForCategory("HVAC").length >= 3);

  console.log("\n=== 2. Overdue & Adherence Calculation Accuracy ===");
  const today = "2026-06-15";
  check("Past due 'sched' flips dynamically to 'overdue'", evaluateEffectiveTaskStatus("sched", "2026-06-01", today) === "overdue");
  check("Past due 'progress' flips dynamically to 'overdue'", evaluateEffectiveTaskStatus("progress", "2026-06-14", today) === "overdue");
  check("Past due 'done' stays 'done'", evaluateEffectiveTaskStatus("done", "2026-06-01", today) === "done");
  check("Future 'sched' stays 'sched'", evaluateEffectiveTaskStatus("sched", "2026-06-20", today) === "sched");

  // 4 tasks: 2 past due done, 1 past due overdue, 1 future scheduled -> dueToDate = 3, adherence = 2/3 = 67%
  const stats = computePpmStats(
    [
      { status: "done", scheduledDate: "2026-01-07" },
      { status: "done", scheduledDate: "2026-03-01" },
      { status: "sched", scheduledDate: "2026-05-01" }, // overdue
      { status: "sched", scheduledDate: "2026-09-01" }, // future
    ],
    today
  );
  check("totalTasks=4, dueToDateTasks=3, doneTasks=2, overdueTasks=1, adherence=67%", stats.totalTasks === 4 && stats.dueToDateTasks === 3 && stats.doneTasks === 2 && stats.overdueTasks === 1 && stats.onSchedulePct === 67, JSON.stringify(stats));

  console.log("\n=== 3. Entitlements & Authoritative Pricing Math ===");
  check("PPM entitlements recognize '52-Week PPM' & 'CAFM'", getPpmEntitlements("52-Week PPM & Asset QR").tier === "essentials" && getPpmEntitlements("CAFM Pro Suite").tier === "cafm" && getPpmEntitlements("Visitor Flow").tier === "none");

  const pMonthly2 = await computeAuthoritativeSubscriptionAmountInr({
    productCode: "PPM",
    billingCycle: "monthly",
    propertyCount: 2,
    discountPct: 0,
  });
  check("PPM 2 buildings monthly >= 2 * unitPrice", pMonthly2.finalAmountInr === pMonthly2.unitPriceInr * 2 && pMonthly2.unitPriceInr >= PPM_PRICE_PER_BUILDING_INR, JSON.stringify(pMonthly2));

  const pAnnualDisc = await computeAuthoritativeSubscriptionAmountInr({
    productCode: "PPM",
    billingCycle: "annual",
    propertyCount: 1,
    discountPct: 50,
  });
  const expectedAnnual100 = Math.round(pAnnualDisc.unitPriceInr * 0.85) * 12;
  check("PPM annual (15% off) + 50% coupon exact", pAnnualDisc.billedTotalBeforeDiscountInr === expectedAnnual100 && pAnnualDisc.finalAmountInr === Math.round((expectedAnnual100 * 0.5) * 100) / 100, JSON.stringify(pAnnualDisc));

  const pFree = await computeAuthoritativeSubscriptionAmountInr({
    productCode: "PPM",
    billingCycle: "monthly",
    propertyCount: 3,
    discountPct: 100,
  });
  check("PPM 100% coupon yields ₹0 finalAmountInr", pFree.finalAmountInr === 0);

  console.log(`\nSUMMARY: passed=${passed}, failed=${failed}`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
