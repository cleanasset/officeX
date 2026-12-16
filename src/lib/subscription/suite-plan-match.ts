/**
 * Browser-safe pure matcher identifying full-suite plans (Commercial Suite,
 * CAFM Enterprise, REIT Portfolio, Sovereign Pass) without pulling server DB modules.
 */
export function isAllInOneSuitePlan(planOrName?: string | null): boolean {
  const lower = String(planOrName || "").toLowerCase().trim();
  if (!lower || lower === "none" || lower === "free") return false;
  const isSingleModuleScoped =
    lower.includes("compliance") ||
    lower.includes("visitor") ||
    lower.includes("front-desk") ||
    lower.includes("speed-gate");
  return (
    lower.includes("cafm") ||
    lower.includes("suite") ||
    lower.includes("commercial-suite") ||
    lower.includes("reit") ||
    lower.includes("sovereign") ||
    lower.includes("all-in-one") ||
    (!isSingleModuleScoped && lower.includes("enterprise"))
  );
}
