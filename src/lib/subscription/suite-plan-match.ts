/**
 * Browser-safe pure matcher identifying full-suite plans (Commercial Suite,
 * CAFM Enterprise, REIT Portfolio, Sovereign Pass) without pulling server DB modules.
 */
export function isAllInOneSuitePlan(planOrName?: string | null): boolean {
  const lower = String(planOrName || "").toLowerCase().trim();
  if (!lower || lower === "none" || lower === "free") return false;
  const isSingleModuleScoped =
    lower === "commercial-suite" ||
    lower === "rr" ||
    lower.includes("rent-roll") ||
    lower.includes("rentroll") ||
    lower.includes("compliance") ||
    lower.includes("visitor") ||
    lower.includes("front-desk") ||
    lower.includes("speed-gate");
  if (isSingleModuleScoped) return false;
  return (
    lower.includes("cafm") ||
    lower.includes("reit") ||
    lower.includes("sovereign") ||
    lower.includes("all-in-one") ||
    lower.includes("all_in_one") ||
    lower.includes("bundle") ||
    lower.includes("enterprise")
  );
}
