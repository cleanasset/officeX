/**
 * Strips a redundant leading property name prefix from building or unit/space names
 * (e.g., "airport view - Entire Building" -> "Entire Building").
 */
export function stripPropertyPrefix(value?: string | null, propertyName?: string | null): string {
  const cleanVal = (value || "").trim();
  const cleanProp = (propertyName || "").trim();
  if (!cleanVal) return "";
  if (!cleanProp) return cleanVal;
  const escaped = cleanProp.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const stripped = cleanVal.replace(new RegExp(`^${escaped}\\s*[-·:|/]?\\s*`, "i"), "").trim();
  return stripped || cleanVal;
}

/**
 * Formats a concise hierarchy string (e.g. "airport view · Tower 1 · Entire Building")
 * without repeating the property name across segments.
 */
export function formatPropertySpaceLabel(params: {
  propertyName?: string | null;
  buildingName?: string | null;
  spaceName?: string | null;
  spaceCode?: string | null;
}): string {
  const prop = (params.propertyName || "").trim();
  const rawSpace = (params.spaceName || params.spaceCode || "").trim();
  const space = stripPropertyPrefix(rawSpace, prop);
  const building = stripPropertyPrefix(params.buildingName, prop);

  const parts = [
    prop,
    building && building.toLowerCase() !== space.toLowerCase() ? building : "",
    space && space.toLowerCase() !== prop.toLowerCase() ? space : "",
  ].filter(Boolean);

  return parts.join(" · ") || rawSpace || prop || "Unit Demarcated";
}
