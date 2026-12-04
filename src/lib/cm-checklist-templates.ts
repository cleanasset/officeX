/**
 * Real Statutory Compliance Document Templates by Property Type (Indian CRE Standard)
 */

export interface StatutoryChecklistTemplate {
  key: string;
  requirement: string;
  category:
    | "fire_safety"
    | "hvac_lift"
    | "environmental"
    | "structural"
    | "labor_law"
    | "insurance"
    | "statutory";
  authority: string;
  frequency: "monthly" | "quarterly" | "half_yearly" | "annual" | "triennial" | "one_time";
  criticality: "low" | "medium" | "high" | "critical";
  description: string;
  recommendedForTypes: string[];
}

export const STATUTORY_DOCUMENT_TEMPLATES: StatutoryChecklistTemplate[] = [
  {
    key: "fire_noc",
    requirement: "Fire Safety NOC (Form B / Annual Renewal)",
    category: "fire_safety",
    authority: "State Fire & Emergency Services",
    frequency: "annual",
    criticality: "critical",
    description: "Mandatory municipal/state fire safety clearance and Form B renewal certificate.",
    recommendedForTypes: ["office", "flex_workspace", "retail", "mixed", "residential"],
  },
  {
    key: "lift_license",
    requirement: "Lift / Elevator Operating License (Form A)",
    category: "hvac_lift",
    authority: "Electrical / Lift Inspectorate",
    frequency: "annual",
    criticality: "critical",
    description: "Annual passenger and service elevator fitness & operating permit.",
    recommendedForTypes: ["office", "flex_workspace", "retail", "mixed", "residential"],
  },
  {
    key: "ceig_electrical",
    requirement: "CEIG Electrical Safety & Transformer Approval",
    category: "structural",
    authority: "Chief Electrical Inspector (CEIG)",
    frequency: "annual",
    criticality: "high",
    description: "High-tension transformer, earthing, and electrical panel inspection certificate.",
    recommendedForTypes: ["office", "flex_workspace", "retail", "mixed", "residential"],
  },
  {
    key: "pcb_consent",
    requirement: "Pollution Control Consent to Operate (CTO)",
    category: "environmental",
    authority: "State Pollution Control Board (SPCB)",
    frequency: "annual",
    criticality: "high",
    description: "Air, water, and hazardous waste consent certificate under EPA norms.",
    recommendedForTypes: ["office", "flex_workspace", "retail", "mixed"],
  },
  {
    key: "dg_emission",
    requirement: "DG Set Emission & Acoustic Stack Test Report",
    category: "environmental",
    authority: "NABL / SPCB Empaneled Lab",
    frequency: "half_yearly",
    criticality: "medium",
    description: "Diesel generator exhaust stack emission and noise compliance test.",
    recommendedForTypes: ["office", "flex_workspace", "retail", "mixed", "residential"],
  },
  {
    key: "stp_water",
    requirement: "STP / Water Quality Compliance Report",
    category: "environmental",
    authority: "Authorized Environmental Lab",
    frequency: "quarterly",
    criticality: "medium",
    description: "Sewage treatment plant BOD/COD discharge and potable water test certificate.",
    recommendedForTypes: ["office", "retail", "mixed", "residential"],
  },
  {
    key: "structural_stability",
    requirement: "Building Structural Stability Certificate",
    category: "structural",
    authority: "Licensed Structural Engineer / Municipal Authority",
    frequency: "triennial",
    criticality: "critical",
    description: "Periodic structural fitness and load-bearing safety certification.",
    recommendedForTypes: ["office", "flex_workspace", "retail", "mixed", "residential"],
  },
  {
    key: "building_insurance",
    requirement: "Comprehensive Building & Public Liability Insurance",
    category: "insurance",
    authority: "Authorized Insurance Carrier",
    frequency: "annual",
    criticality: "high",
    description: "Active fire, peril, and third-party public liability insurance policy schedule.",
    recommendedForTypes: ["office", "flex_workspace", "retail", "mixed", "residential"],
  },
  {
    key: "trade_shops_license",
    requirement: "Shops & Establishment / Commercial Trade License",
    category: "statutory",
    authority: "Municipal Corporation / Labour Dept",
    frequency: "annual",
    criticality: "high",
    description: "Commercial premises trade and occupancy compliance registration.",
    recommendedForTypes: ["office", "flex_workspace", "retail", "mixed"],
  },
  {
    key: "vendor_clra_labour",
    requirement: "Facility Manpower Labour Compliance (CLRA / ESI / PF)",
    category: "labor_law",
    authority: "Labour Commissioner / EPFO / ESIC",
    frequency: "annual",
    criticality: "high",
    description: "Contract labour license and statutory PF/ESI remittance compliance for building staff.",
    recommendedForTypes: ["office", "flex_workspace", "retail", "mixed"],
  },
];

export function getRecommendedTemplatesForPropertyType(
  propertyType?: string | null
): StatutoryChecklistTemplate[] {
  const normalized = String(propertyType || "office").toLowerCase().trim();
  const matched = STATUTORY_DOCUMENT_TEMPLATES.filter((t) =>
    t.recommendedForTypes.includes(normalized)
  );
  return matched.length > 0 ? matched : STATUTORY_DOCUMENT_TEMPLATES;
}
