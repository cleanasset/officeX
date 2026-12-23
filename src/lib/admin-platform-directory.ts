import { getAdminPool } from "@/lib/admin-db";
import { getDeterministicOrgId } from "@/lib/rent-roll/ensure-org";

export type ModuleMap = {
  allInOne: boolean;
  rentRoll: boolean;
  visitors: boolean;
  compliance: boolean;
  ppm: boolean;
  helpdesk: boolean;
  leaseCrm: boolean;
};

export const EMPTY_MODULES: ModuleMap = {
  allInOne: false,
  rentRoll: false,
  visitors: false,
  compliance: false,
  ppm: false,
  helpdesk: false,
  leaseCrm: false,
};

export function resolveModulesFromPlan(planId: string, isSuperAdmin: boolean): ModuleMap {
  const p = String(planId || "").toLowerCase().trim();
  const isRentRollOnly =
    p === "rr" ||
    p === "commercial-suite" ||
    p.includes("rentroll") ||
    p.includes("rent-roll");
  const allInOne =
    isSuperAdmin ||
    (!isRentRollOnly && (
      p.includes("cafm") ||
      p.includes("all-in-one") ||
      p.includes("all_in_one") ||
      p.includes("bundle") ||
      p.includes("reit") ||
      p === "enterprise"
    ));

  return {
    allInOne,
    rentRoll:
      allInOne ||
      isRentRollOnly ||
      p.includes("starter") ||
      p.includes("growth") ||
      p.includes("campus") ||
      p.includes("techpark"),
    visitors: allInOne || p.includes("visitor") || p === "vc" || p.includes("vc-"),
    compliance: allInOne || p.includes("compliance") || p === "vc" || p.includes("vc-"),
    ppm: allInOne || p === "ppm" || p.includes("ppm") || p.includes("maintenance"),
    helpdesk: allInOne || p.includes("helpdesk"),
    leaseCrm: allInOne || p === "crm" || p.includes("crm") || p.includes("lease"),
  };
}

export function mergeModules(a: ModuleMap, b: ModuleMap): ModuleMap {
  const allInOne = a.allInOne || b.allInOne;
  return {
    allInOne,
    rentRoll: allInOne || a.rentRoll || b.rentRoll,
    visitors: allInOne || a.visitors || b.visitors,
    compliance: allInOne || a.compliance || b.compliance,
    ppm: allInOne || a.ppm || b.ppm,
    helpdesk: allInOne || a.helpdesk || b.helpdesk,
    leaseCrm: allInOne || a.leaseCrm || b.leaseCrm,
  };
}

function getModuleLabels(modules: ModuleMap): string[] {
  const labels: string[] = [];
  if (modules.rentRoll) labels.push("Rent Roll & Lease Billing");
  if (modules.visitors) labels.push("Visitor Management");
  if (modules.compliance) labels.push("Statutory Compliance");
  if (modules.ppm) labels.push("CAFM & PPM Work Orders");
  if (modules.helpdesk) labels.push("Tenant Helpdesk");
  if (modules.leaseCrm) labels.push("Lease Dealflow CRM");
  return labels;
}

function formatRoleLabel(effectiveRole: string): string {
  switch (effectiveRole) {
    case "super_admin":
      return "Super Admin";
    case "property_owner":
      return "Property Owner";
    case "property_manager":
      return "Property Manager";
    case "facility_manager":
      return "Facility Manager";
    case "finance_manager":
      return "Finance / AR Manager";
    case "leasing_manager":
      return "Leasing Manager / Broker";
    case "auditor":
      return "Auditor";
    case "tenant":
      return "Tenant / Occupant";
    case "marketplace_owner":
      return "Marketplace Property Owner";
    default:
      return "Platform User";
  }
}

export async function buildAdminDirectoryData() {
  const pool = getAdminPool();
  const nowMs = Date.now();

  const [
    coreUsersRes,
    profileUsersRes,
    adminUsersTableRes,
    rawOrgsRes,
    membershipsRes,
    propsRes,
    contractsRes,
    occupantsRes,
    delegatedManagersRes,
    userSubsRes,
    kvSubsRes,
    entitlementsRes,
    vcSubsRes,
    mpOwnersRes,
    mpListingsRes,
    billingEntitiesRes,
  ] = await Promise.all([
    pool
      .query(`
        SELECT
          id::text as id,
          email,
          COALESCE(full_name, split_part(email, '@', 1)) as "fullName",
          role::text as role,
          NULL::text as phone,
          true as "isActive",
          created_at as "createdAt"
        FROM public.users
        ORDER BY created_at DESC;
      `)
      .catch(() => ({ rows: [] })),
    pool
      .query(`
        SELECT
          id::text as id,
          email,
          COALESCE(full_name, split_part(email, '@', 1)) as "fullName",
          role::text as role,
          phone::text as phone,
          COALESCE(is_active, true) as "isActive",
          created_at as "createdAt"
        FROM public.profiles
        ORDER BY created_at DESC;
      `)
      .catch(() => ({ rows: [] })),
    pool
      .query(`
        SELECT
          id::text as id,
          email,
          split_part(email, '@', 1) as "fullName",
          role::text as role,
          NULL::text as phone,
          true as "isActive",
          created_at as "createdAt"
        FROM public.admin_users
        ORDER BY created_at DESC;
      `)
      .catch(() => ({ rows: [] })),
    pool.query(`
      SELECT
        o.id::text as id,
        o.name,
        o.slug,
        o.subscription_status::text as "subscriptionStatus",
        o.pan,
        o.gstin,
        o.created_at as "createdAt"
      FROM public.organizations o
      ORDER BY o.created_at DESC;
    `).catch(() => ({ rows: [] })),
    pool
      .query(`SELECT user_id::text as "userId", organization_id::text as "organizationId", role FROM public.organization_memberships WHERE status = 'active'`)
      .catch(() => ({ rows: [] })),
    pool
      .query(`
        SELECT
          p.id::text as id,
          p.property_name as "propertyName",
          p.property_code as "propertyCode",
          p.city,
          p.state,
          p.total_leasable_area_sqft as "areaSqft",
          p.org_id::text as "orgId",
          p.source_row_id as "sourceRowId",
          COALESCE(o.name, 'Workspace Portfolio') as "orgName"
        FROM (
          SELECT id, property_name, property_code, city, state, total_leasable_area_sqft, org_id, source_row_id, created_at
          FROM public.property
          WHERE deleted_at IS NULL
          UNION ALL
          SELECT id, name as property_name, 'PROP' as property_code, city, state, COALESCE(total_area, 0) as total_leasable_area_sqft, org_id, NULL as source_row_id, created_at
          FROM public.properties
          WHERE id NOT IN (SELECT id FROM public.property WHERE deleted_at IS NULL)
        ) p
        LEFT JOIN public.organizations o ON p.org_id = o.id
        ORDER BY p.created_at DESC;
      `)
      .catch(() => ({ rows: [] })),
    pool
      .query(`
        SELECT
          c.id::text as id,
          c.contract_code as "contractCode",
          c.org_id::text as "orgId",
          c.occupant_id::text as "occupantId",
          c.contract_status::text as "contractStatus",
          c.start_date as "startDate",
          c.end_date as "endDate"
        FROM public.contract c
        WHERE c.deleted_at IS NULL
      `)
      .catch(() => ({ rows: [] })),
    pool
      .query(`
        SELECT
          id::text as id,
          occupant_name as "occupantName",
          email,
          phone,
          org_id::text as "orgId",
          occupant_status::text as "occupantStatus",
          created_at as "createdAt"
        FROM public.occupant
        WHERE deleted_at IS NULL
      `)
      .catch(() => ({ rows: [] })),
    pool
      .query(`
        SELECT
          id::text as id,
          org_id::text as "orgId",
          property_id::text as "propertyId",
          manager_email as "managerEmail",
          manager_name as "managerName",
          manager_type as "managerType",
          status,
          created_at as "createdAt"
        FROM public.delegated_managers
      `)
      .catch(() => ({ rows: [] })),
    pool
      .query(`
        SELECT
          id::text as id,
          email,
          plan_id as "planId",
          plan_name as "planName",
          billing_cycle as "billingCycle",
          duration_months as "durationMonths",
          status,
          starts_at as "startsAt",
          ends_at as "endsAt",
          amount,
          currency,
          payment_id as "paymentId",
          razorpay_order_id as "orderId",
          coupon_code as "couponCode",
          metadata,
          created_at as "createdAt"
        FROM public.user_subscriptions
        ORDER BY created_at DESC
      `)
      .catch(() => ({ rows: [] })),
    pool
      .query(`SELECT data FROM system_kv_store WHERE key = 'officex_user_subscriptions' LIMIT 1`)
      .catch(() => ({ rows: [] })),
    pool
      .query(`SELECT org_id::text as "orgId", product_code as "productCode", edition, status, valid_until as "validUntil", updated_at as "updatedAt" FROM public.entitlements`)
      .catch(() => ({ rows: [] })),
    pool
      .query(`SELECT id::text as id, org_id::text as "orgId", org_name as "orgName", plan_name as "planName", billing_cycle as "billingCycle", amount, currency, coupon_code as "couponCode", razorpay_payment_id as "paymentId", status, starts_at as "startsAt", ends_at as "endsAt", created_at as "createdAt" FROM public.vc_subscriptions ORDER BY created_at DESC`)
      .catch(() => ({ rows: [] })),
    pool
      .query(`SELECT id::text as id, user_id::text as "userId", email, company_name as "companyName", contact_name as "contactName", operator_type as "operatorType", status, verified, created_at as "createdAt" FROM public.marketplace_owners`)
      .catch(() => ({ rows: [] })),
    pool
      .query(`SELECT id::text as id, name, slug, vertical, status, city, starting_price as "startingPrice", marketplace_owner_id::text as "marketplaceOwnerId", created_at as "createdAt" FROM public.marketplace_listings ORDER BY created_at DESC`)
      .catch(() => ({ rows: [] })),
    pool
      .query(`SELECT org_id::text as "orgId", legal_name as "legalName", pan, gstin FROM public.billing_entities`)
      .catch(() => ({ rows: [] })),
  ]);

  const orgById = new Map<string, any>();
  for (const o of rawOrgsRes.rows) {
    orgById.set(o.id, o);
  }

  const membershipOrgByUserId = new Map<string, string>();
  const membershipRoleByUserId = new Map<string, string>();
  for (const m of membershipsRes.rows) {
    if (m.userId && m.organizationId) {
      membershipOrgByUserId.set(m.userId, m.organizationId);
      if (m.role) membershipRoleByUserId.set(m.userId, String(m.role));
    }
  }

  const billingEntityByOrg = new Map<string, any>();
  for (const be of billingEntitiesRes.rows) {
    if (be.orgId && !billingEntityByOrg.has(be.orgId)) {
      billingEntityByOrg.set(be.orgId, be);
    }
  }

  // Properties indexed by org AND delegated manager email
  const propsById = new Map<string, any>();
  const propsByOrg = new Map<string, any[]>();
  const delegatedPropsByEmail = new Map<string, any[]>();
  const delegatedTypeByEmail = new Map<string, string>();

  for (const p of propsRes.rows) {
    let meta: any = {};
    if (p.sourceRowId && typeof p.sourceRowId === "string" && p.sourceRowId.startsWith("{")) {
      try {
        meta = JSON.parse(p.sourceRowId);
      } catch {}
    }

    const propSummary = {
      id: p.id,
      name: p.propertyName || p.propertyCode || "Property",
      code: p.propertyCode || "PROP",
      city: p.city || "",
      state: p.state || "",
      totalAreaSqft: Number(p.areaSqft || 0),
      orgId: p.orgId,
      pendingDeletion: Boolean(meta.pending_deletion),
      pan: meta.pan || null,
      gstin: meta.gstin || null,
    };

    propsById.set(p.id, propSummary);
    if (p.orgId) {
      if (!propsByOrg.has(p.orgId)) propsByOrg.set(p.orgId, []);
      propsByOrg.get(p.orgId)!.push(propSummary);
    }

    const mgrEmail = String(meta.manager_email || "").toLowerCase().trim();
    if (mgrEmail && meta.has_delegated_manager !== false) {
      if (!delegatedPropsByEmail.has(mgrEmail)) delegatedPropsByEmail.set(mgrEmail, []);
      delegatedPropsByEmail.get(mgrEmail)!.push(propSummary);
      if (meta.manager_type) delegatedTypeByEmail.set(mgrEmail, String(meta.manager_type));
    }
  }

  for (const dm of delegatedManagersRes.rows) {
    const em = String(dm.managerEmail || "").toLowerCase().trim();
    if (!em || dm.status === "revoked") continue;
    const propItem = dm.propertyId ? propsById.get(dm.propertyId) : null;
    if (propItem) {
      if (!delegatedPropsByEmail.has(em)) delegatedPropsByEmail.set(em, []);
      const existing = delegatedPropsByEmail.get(em)!;
      if (!existing.some((x) => x.id === propItem.id)) existing.push(propItem);
    }
    if (dm.managerType) delegatedTypeByEmail.set(em, String(dm.managerType));
  }

  // Active & total contracts indexed by orgId and occupantId
  const activeContractsByOrg = new Map<string, number>();
  const totalContractsByOrg = new Map<string, number>();
  const contractsByOccupantId = new Map<string, any[]>();
  for (const c of contractsRes.rows) {
    if (c.orgId) {
      totalContractsByOrg.set(c.orgId, (totalContractsByOrg.get(c.orgId) || 0) + 1);
      if (c.contractStatus === "active") {
        activeContractsByOrg.set(c.orgId, (activeContractsByOrg.get(c.orgId) || 0) + 1);
      }
    }
    if (c.occupantId) {
      if (!contractsByOccupantId.has(c.occupantId)) contractsByOccupantId.set(c.occupantId, []);
      contractsByOccupantId.get(c.occupantId)!.push(c);
    }
  }

  // Index occupants by email (for Tenant identification & portal contracts)
  const occupantsByEmail = new Map<string, any[]>();
  for (const o of occupantsRes.rows) {
    const em = String(o.email || "").toLowerCase().trim();
    if (!em) continue;
    if (!occupantsByEmail.has(em)) occupantsByEmail.set(em, []);
    occupantsByEmail.get(em)!.push(o);
  }

  // Index subscriptions by email AND orgId
  const subsByEmail = new Map<string, any[]>();
  const subsByOrg = new Map<string, any[]>();

  const pushSub = (emailKey: string, orgKey: string, rec: any) => {
    if (emailKey) {
      if (!subsByEmail.has(emailKey)) subsByEmail.set(emailKey, []);
      subsByEmail.get(emailKey)!.push(rec);
    }
    if (orgKey) {
      if (!subsByOrg.has(orgKey)) subsByOrg.set(orgKey, []);
      subsByOrg.get(orgKey)!.push(rec);
    }
  };

  for (const s of userSubsRes.rows) {
    const em = String(s.email || "").toLowerCase().trim();
    const orgKey = em ? getDeterministicOrgId(em) : "";
    const endsMs = s.endsAt ? new Date(s.endsAt).getTime() : 0;
    const isLive = s.status === "active" && (!endsMs || endsMs > nowMs);
    const daysRemaining = endsMs > nowMs ? Math.ceil((endsMs - nowMs) / 86400000) : 0;
    const durMonths = Number(s.durationMonths || 1);

    pushSub(em, orgKey, {
      source: "user_subscriptions",
      email: em,
      planId: s.planId,
      planName: s.planName || s.planId,
      billingCycle: s.billingCycle || (durMonths >= 12 ? "annual" : "monthly"),
      durationMonths: durMonths,
      daysRemaining,
      amount: Number(s.amount || 0),
      currency: s.currency || "INR",
      status: isLive ? "active" : s.status === "active" ? "expired" : s.status,
      startsAt: s.startsAt ? new Date(s.startsAt).toISOString().split("T")[0] : "",
      endsAt: s.endsAt ? new Date(s.endsAt).toISOString().split("T")[0] : "",
      paymentId: s.paymentId || "",
      couponCode: s.couponCode || null,
      subscribedSqft: Number(s.metadata?.subscribed_sqft || 0) || null,
    });
  }

  const kvMap = (kvSubsRes.rows[0]?.data || {}) as Record<string, any>;
  for (const [kEmail, uSub] of Object.entries(kvMap)) {
    const em = String(kEmail || "").toLowerCase().trim();
    const orgKey = em ? getDeterministicOrgId(em) : "";
    const existingList = subsByEmail.get(em) || [];
    if (uSub && !existingList.some((x) => x.paymentId && uSub.paymentId && x.paymentId === uSub.paymentId)) {
      const endsAtMs = uSub.ends_at ? new Date(uSub.ends_at).getTime() : 0;
      const isLive = uSub.status === "active" && (endsAtMs === 0 || endsAtMs > nowMs);
      const daysRemaining = endsAtMs > nowMs ? Math.ceil((endsAtMs - nowMs) / 86400000) : 0;
      const durMonths = Number(uSub.duration_months || 1);
      pushSub(em, orgKey, {
        source: "kv_store",
        email: em,
        planId: uSub.plan || "commercial-suite",
        planName: uSub.plan_name || uSub.plan || "OfficeX Subscription",
        billingCycle: uSub.billing_cycle || (durMonths >= 12 ? "annual" : "monthly"),
        durationMonths: durMonths,
        daysRemaining,
        amount: Number(uSub.amount || 0),
        currency: "INR",
        status: isLive ? "active" : "expired",
        startsAt: uSub.starts_at ? String(uSub.starts_at).slice(0, 10) : "",
        endsAt: uSub.ends_at ? String(uSub.ends_at).slice(0, 10) : "",
        paymentId: uSub.paymentId || "",
        couponCode: uSub.coupon || null,
        subscribedSqft: Number(uSub.subscribed_sqft || 0) || null,
      });
    }
  }

  const entsByOrg = new Map<string, any[]>();
  for (const ent of entitlementsRes.rows) {
    if (!ent.orgId) continue;
    if (!entsByOrg.has(ent.orgId)) entsByOrg.set(ent.orgId, []);
    const isLive = ent.status === "active" && (!ent.validUntil || new Date(ent.validUntil).getTime() > nowMs);
    entsByOrg.get(ent.orgId)!.push({ ...ent, isLive });
  }

  const vcByOrg = new Map<string, any[]>();
  for (const v of vcSubsRes.rows) {
    if (!v.orgId) continue;
    if (!vcByOrg.has(v.orgId)) vcByOrg.set(v.orgId, []);
    const endsMs = v.endsAt ? new Date(v.endsAt).getTime() : 0;
    const isLive = v.status === "active" && (!endsMs || endsMs > nowMs);
    vcByOrg.get(v.orgId)!.push({
      planName: v.planName,
      billingCycle: v.billingCycle,
      daysRemaining: endsMs > nowMs ? Math.ceil((endsMs - nowMs) / 86400000) : 0,
      amount: Number(v.amount || 0),
      status: isLive ? "active" : "expired",
      startsAt: v.startsAt ? new Date(v.startsAt).toISOString().split("T")[0] : "",
      endsAt: v.endsAt ? new Date(v.endsAt).toISOString().split("T")[0] : "",
      paymentId: v.paymentId || "",
      couponCode: v.couponCode || null,
    });
  }

  // Index marketplace owners & listings
  const mpOwnerByUserId = new Map<string, any>();
  const mpOwnerByEmail = new Map<string, any>();
  for (const mo of mpOwnersRes.rows) {
    if (mo.userId) mpOwnerByUserId.set(mo.userId, mo);
    if (mo.email) mpOwnerByEmail.set(String(mo.email).toLowerCase().trim(), mo);
  }
  const mpListingsByOwnerId = new Map<string, any[]>();
  for (const ml of mpListingsRes.rows) {
    if (!ml.marketplaceOwnerId) continue;
    if (!mpListingsByOwnerId.has(ml.marketplaceOwnerId)) mpListingsByOwnerId.set(ml.marketplaceOwnerId, []);
    mpListingsByOwnerId.get(ml.marketplaceOwnerId)!.push({
      id: ml.id,
      name: ml.name,
      slug: ml.slug,
      vertical: ml.vertical,
      status: ml.status,
      city: ml.city,
      startingPrice: Number(ml.startingPrice || 0),
    });
  }

  // Merge all real user identities across public.profiles / public.admin_users / public.users + marketplace_owners + occupants
  const combinedTableUsers = [
    ...profileUsersRes.rows,
    ...adminUsersTableRes.rows,
    ...coreUsersRes.rows,
  ];
  const mergedRawUsers = new Map<string, any>();
  for (const u of combinedTableUsers) {
    const em = String(u.email || "").toLowerCase().trim();
    if (!em) continue;
    if (!mergedRawUsers.has(em)) {
      mergedRawUsers.set(em, {
        ...u,
        sourceTable: "users",
      });
    }
  }
  for (const mo of mpOwnersRes.rows) {
    const em = String(mo.email || "").toLowerCase().trim();
    if (!em) continue;
    if (!mergedRawUsers.has(em)) {
      mergedRawUsers.set(em, {
        id: mo.userId || mo.id,
        email: em,
        fullName: mo.contactName || mo.companyName || em.split("@")[0],
        role: "marketplace_owner",
        phone: null,
        isActive: mo.status !== "suspended",
        createdAt: mo.createdAt || new Date().toISOString(),
        sourceTable: "marketplace_owners",
      });
    }
  }
  for (const o of occupantsRes.rows) {
    const em = String(o.email || "").toLowerCase().trim();
    if (!em) continue;
    if (!mergedRawUsers.has(em)) {
      mergedRawUsers.set(em, {
        id: o.id,
        email: em,
        fullName: o.occupantName || em.split("@")[0],
        role: "tenant",
        phone: o.phone || null,
        isActive: o.occupantStatus !== "inactive",
        createdAt: o.createdAt || new Date().toISOString(),
        sourceTable: "occupant",
      });
    }
  }

  // Enrich every user with REAL roles, subscriptions, modules, marketplace, and properties
  const enrichedUsers = Array.from(mergedRawUsers.values()).map((u: any) => {
    const emailLower = String(u.email || "").toLowerCase().trim();
    const deterministicOrg = emailLower ? getDeterministicOrgId(emailLower) : "";
    const memberOrgId = membershipOrgByUserId.get(u.id) || "";
    const resolvedOrgId = memberOrgId || deterministicOrg;
    const matchedOrg = orgById.get(resolvedOrgId);

    const userSubs = subsByEmail.get(emailLower) || [];
    const orgEnts = (entsByOrg.get(resolvedOrgId) || []).filter((e) => e.isLive);
    const userVcSubs = vcByOrg.get(resolvedOrgId) || [];
    const activeVcSub = userVcSubs.find((v) => v.status === "active") || null;

    const rawRoleLower = String(u.role || "").toLowerCase().trim();
    const occRecords = occupantsByEmail.get(emailLower) || [];
    const delegatedProps = delegatedPropsByEmail.get(emailLower) || [];
    const delType = delegatedTypeByEmail.get(emailLower) || "";
    const mpOwner = mpOwnerByUserId.get(u.id) || mpOwnerByEmail.get(emailLower) || null;
    const mpListings = mpOwner ? mpListingsByOwnerId.get(mpOwner.id) || [] : [];

    // Resolve true effective role (remember Drizzle users.role defaults to "tenant_admin" for regular signups!)
    let effectiveRole = "property_owner";
    if (rawRoleLower === "super_admin") {
      effectiveRole = "super_admin";
    } else if (rawRoleLower === "tenant" || rawRoleLower === "occupant" || (occRecords.length > 0 && rawRoleLower === "tenant_admin")) {
      effectiveRole = "tenant";
    } else if (rawRoleLower === "property_manager" || delType === "pm_company" || delegatedProps.length > 0) {
      effectiveRole = "property_manager";
    } else if (rawRoleLower === "facility_manager" || rawRoleLower === "fm_company" || delType === "fm_company") {
      effectiveRole = "facility_manager";
    } else if (rawRoleLower === "finance_manager" || rawRoleLower === "finance") {
      effectiveRole = "finance_manager";
    } else if (rawRoleLower === "leasing_manager" || rawRoleLower === "broker") {
      effectiveRole = "leasing_manager";
    } else if (rawRoleLower === "auditor") {
      effectiveRole = "auditor";
    } else if (rawRoleLower === "marketplace_owner" || (mpOwner && (propsByOrg.get(resolvedOrgId) || []).length === 0 && userSubs.length === 0)) {
      effectiveRole = "marketplace_owner";
    } else {
      effectiveRole = "property_owner";
    }

    const isAdminUser = effectiveRole === "super_admin";
    let modules: ModuleMap = isAdminUser ? resolveModulesFromPlan("reit-mega", true) : { ...EMPTY_MODULES };

    for (const s of userSubs.filter((x) => x.status === "active")) {
      modules = mergeModules(modules, resolveModulesFromPlan(s.planId, false));
    }
    for (const e of orgEnts) {
      const code = String(e.productCode || "").toLowerCase();
      modules = mergeModules(modules, resolveModulesFromPlan(code === "cafm" ? `cafm-${e.edition || "pro"}` : code, false));
    }
    if (activeVcSub) {
      modules = mergeModules(modules, resolveModulesFromPlan("vc", false));
    }

    const activeSub = userSubs.find((s) => s.status === "active") || null;
    const totalPaidAmount =
      userSubs.reduce((sum, s) => sum + (Number(s.amount) || 0), 0) +
      userVcSubs.reduce((sum, v) => sum + (Number(v.amount) || 0), 0);

    // Combine owned org properties + delegated properties + leased occupant org context
    const ownedProps = propsByOrg.get(resolvedOrgId) || [];
    const combinedPropsMap = new Map<string, any>();
    for (const p of ownedProps) combinedPropsMap.set(p.id, p);
    for (const p of delegatedProps) combinedPropsMap.set(p.id, p);

    let tenantActiveLeases = 0;
    const tenantLeasedOrgIds = new Set<string>();
    if (occRecords.length > 0) {
      for (const occ of occRecords) {
        const occCtrs = contractsByOccupantId.get(occ.id) || [];
        const activeOccCtrs = occCtrs.filter((c) => c.contractStatus === "active");
        tenantActiveLeases += activeOccCtrs.length;
        if (activeOccCtrs.length > 0 && occ.orgId) {
          tenantLeasedOrgIds.add(occ.orgId);
        }
      }
      if (effectiveRole === "tenant") {
        combinedPropsMap.clear();
        for (const oid of tenantLeasedOrgIds) {
          for (const p of propsByOrg.get(oid) || []) {
            combinedPropsMap.set(p.id, p);
          }
        }
      }
    }

    const userProps = Array.from(combinedPropsMap.values());
    const totalAreaSqft = userProps.reduce((sum, p) => sum + Number(p.totalAreaSqft || 0), 0);
    const activeLeasesCount =
      effectiveRole === "tenant"
        ? tenantActiveLeases
        : activeContractsByOrg.get(resolvedOrgId) || 0;

    const isMarketplaceHost = Boolean(
      mpOwner || mpListings.length > 0 || effectiveRole === "marketplace_owner" || rawRoleLower === "broker"
    );
    const isRentRollUser =
      effectiveRole !== "super_admin" &&
      Boolean(
        effectiveRole === "property_owner" ||
          effectiveRole === "property_manager" ||
          effectiveRole === "facility_manager" ||
          effectiveRole === "finance_manager" ||
          effectiveRole === "leasing_manager" ||
          effectiveRole === "tenant" ||
          effectiveRole === "auditor" ||
          modules.rentRoll ||
          ownedProps.length > 0 ||
          delegatedProps.length > 0
      );

    const orgLabel =
      effectiveRole === "tenant" && occRecords[0]?.occupantName
        ? `Tenant: ${occRecords[0].occupantName}`
        : matchedOrg?.name || mpOwner?.companyName || "Personal Workspace";

    return {
      ...u,
      rawRole: u.role,
      role: effectiveRole,
      effectiveRole,
      effectiveRoleLabel: formatRoleLabel(effectiveRole),
      orgId: resolvedOrgId,
      orgName: orgLabel,
      subscriptionStatus:
        matchedOrg?.subscriptionStatus ||
        (activeSub || activeVcSub || orgEnts.length > 0 ? "active" : "unsubscribed"),
      subscriptions: userSubs,
      activeSubscription: activeSub,
      entitlements: orgEnts,
      vcSubscription: activeVcSub,
      modules,
      totalPaidAmount,
      marketplace: {
        isHost: isMarketplaceHost,
        ownerProfile: mpOwner,
        listingsCount: mpListings.length,
        listings: mpListings,
      },
      isMarketplaceHost,
      isRentRollUser,
      properties: userProps,
      totalAreaSqft,
      activeLeasesCount,
      occupantProfiles: occRecords,
    };
  });

  // Sort users logically: Super Admins -> Property Owners -> Managers -> Tenants -> Marketplace
  const roleOrder: Record<string, number> = {
    super_admin: 1,
    property_owner: 2,
    property_manager: 3,
    facility_manager: 4,
    finance_manager: 5,
    leasing_manager: 6,
    auditor: 7,
    tenant: 8,
    marketplace_owner: 9,
  };
  enrichedUsers.sort((a, b) => (roleOrder[a.effectiveRole] || 99) - (roleOrder[b.effectiveRole] || 99));

  // Index enrichedUsers by orgId so organizations also surface real owners & metrics
  const usersByOrg = new Map<string, any[]>();
  for (const eu of enrichedUsers) {
    if (!eu.orgId) continue;
    if (!usersByOrg.has(eu.orgId)) usersByOrg.set(eu.orgId, []);
    usersByOrg.get(eu.orgId)!.push(eu);
  }

  // Enrich every organization strictly from REAL subscriptions, entitlements, VC subs, and billing_entities
  const enrichedOrgs = rawOrgsRes.rows.map((org: any) => {
    const orgUsers = usersByOrg.get(org.id) || [];
    const ownerUser =
      orgUsers.find((u) => u.effectiveRole === "property_owner" || u.effectiveRole === "super_admin") ||
      orgUsers.find((u) => u.effectiveRole !== "tenant") ||
      null;

    // Collect subscriptions linked to this org OR linked via users belonging to this org
    const orgSubsMap = new Map<string, any>();
    for (const s of subsByOrg.get(org.id) || []) {
      orgSubsMap.set(`${s.email}_${s.paymentId || s.startsAt}`, s);
    }
    for (const u of orgUsers) {
      for (const s of u.subscriptions || []) {
        orgSubsMap.set(`${s.email}_${s.paymentId || s.startsAt}`, s);
      }
    }
    const orgSubs = Array.from(orgSubsMap.values()).sort((a, b) =>
      String(b.startsAt || "").localeCompare(String(a.startsAt || ""))
    );

    const orgEnts = (entsByOrg.get(org.id) || []).filter((e) => e.isLive);
    const orgVcSubs = (vcByOrg.get(org.id) || []).filter((v) => v.status === "active");
    const activeSub = orgSubs.find((s) => s.status === "active") || orgSubs[0] || null;
    const totalPaidAmount =
      orgSubs.reduce((sum, s) => sum + (Number(s.amount) || 0), 0) +
      orgVcSubs.reduce((sum, v) => sum + (Number(v.amount) || 0), 0);

    let modules: ModuleMap = ownerUser?.effectiveRole === "super_admin" ? resolveModulesFromPlan("reit-mega", true) : { ...EMPTY_MODULES };
    for (const s of orgSubs.filter((x) => x.status === "active")) {
      modules = mergeModules(modules, resolveModulesFromPlan(s.planId, false));
    }
    for (const e of orgEnts) {
      const code = String(e.productCode || "").toLowerCase();
      modules = mergeModules(modules, resolveModulesFromPlan(code === "cafm" ? `cafm-${e.edition || "pro"}` : code, false));
    }
    if (orgVcSubs.length > 0) {
      modules = mergeModules(modules, resolveModulesFromPlan("vc", false));
    }

    const activeModuleLabels = getModuleLabels(modules);
    const expiryStr = activeSub?.endsAt || orgVcSubs[0]?.endsAt || "";
    const daysRemaining = expiryStr
      ? Math.max(0, Math.ceil((new Date(expiryStr).getTime() - nowMs) / 86400000))
      : 0;

    const hasActivePlan = Boolean(activeSub?.status === "active" || orgEnts.length > 0 || orgVcSubs.length > 0);
    const billingEntity = billingEntityByOrg.get(org.id);
    const orgProps = propsByOrg.get(org.id) || [];
    const activeLeasesCount = activeContractsByOrg.get(org.id) || 0;
    const realPan = org.pan || billingEntity?.pan || orgProps.find((p: any) => p.pan)?.pan || "Not Provided";
    const realGstin = org.gstin || billingEntity?.gstin || orgProps.find((p: any) => p.gstin)?.gstin || "Not Provided";

    const cycleLabel = activeSub
      ? activeSub.durationMonths
        ? `${activeSub.billingCycle} (${activeSub.durationMonths} mo)`
        : activeSub.billingCycle
      : orgVcSubs[0]?.billingCycle || "—";

    const payMethodLabel = activeSub?.paymentId
      ? String(activeSub.paymentId).startsWith("pay_")
        ? `Razorpay (${activeSub.paymentId})`
        : activeSub.couponCode
        ? `Coupon ${activeSub.couponCode} (${activeSub.paymentId})`
        : activeSub.paymentId
      : activeSub?.couponCode
      ? `Coupon: ${activeSub.couponCode}`
      : "—";

    return {
      ...org,
      propertyCount: orgProps.length,
      properties: orgProps,
      activeLeasesCount,
      ownerEmail: ownerUser?.email || null,
      ownerName: ownerUser?.fullName || null,
      usersCount: orgUsers.length,
      subscriptionStatus:
        org.subscriptionStatus === "suspended"
          ? "suspended"
          : hasActivePlan
          ? "active"
          : "unsubscribed",
      planTier:
        activeSub?.planName ||
        orgVcSubs[0]?.planName ||
        (hasActivePlan ? "Active Entitlement" : "No Active Paid Plan"),
      billingCycle: cycleLabel,
      durationMonths: activeSub?.durationMonths || null,
      amountPaid: activeSub ? Number(activeSub.amount || 0) : totalPaidAmount,
      totalPaidAmount,
      currency: "INR",
      startDate: activeSub?.startsAt || orgVcSubs[0]?.startsAt || "—",
      expiryDate: expiryStr || "—",
      daysRemaining,
      subscriptions: orgSubs,
      paymentStatus:
        org.subscriptionStatus === "suspended"
          ? "Suspended"
          : hasActivePlan
          ? totalPaidAmount > 0
            ? "Paid & Active"
            : activeSub?.couponCode
            ? `Active (Coupon: ${activeSub.couponCode})`
            : "Active (Granted)"
          : "Unsubscribed",
      paymentMethod: payMethodLabel,
      invoiceNumber: activeSub?.paymentId || "—",
      licensedCapacitySqft: activeSub?.subscribedSqft
        ? `${Number(activeSub.subscribedSqft).toLocaleString("en-IN")} Sq.Ft`
        : "Standard",
      licensedModules: activeModuleLabels,
      pan: realPan,
      gstin: realGstin,
    };
  });

  const counts = {
    all: enrichedUsers.length,
    super_admin: enrichedUsers.filter((u) => u.effectiveRole === "super_admin").length,
    property_owner: enrichedUsers.filter((u) => u.effectiveRole === "property_owner").length,
    property_manager: enrichedUsers.filter((u) => u.effectiveRole === "property_manager").length,
    facility_manager: enrichedUsers.filter((u) => u.effectiveRole === "facility_manager").length,
    finance_manager: enrichedUsers.filter((u) => u.effectiveRole === "finance_manager").length,
    leasing_manager: enrichedUsers.filter((u) => u.effectiveRole === "leasing_manager").length,
    auditor: enrichedUsers.filter((u) => u.effectiveRole === "auditor").length,
    tenant: enrichedUsers.filter((u) => u.effectiveRole === "tenant").length,
    marketplace_owner: enrichedUsers.filter((u) => u.isMarketplaceHost).length,
    rent_roll_all: enrichedUsers.filter((u) => u.isRentRollUser).length,
    package: enrichedUsers.filter((u) => Boolean(u.modules?.allInOne || u.effectiveRole === "super_admin")).length,
    rent_roll_subscribed: enrichedUsers.filter((u) => Boolean(u.modules?.rentRoll)).length,
    subscribed: enrichedUsers.filter((u) => Boolean(u.activeSubscription || u.vcSubscription || u.entitlements?.length)).length,
    unsubscribed: enrichedUsers.filter((u) => !u.activeSubscription && !u.vcSubscription && !u.entitlements?.length && u.effectiveRole !== "super_admin").length,
  };

  const activeAdmin = enrichedUsers.find((u) => u.effectiveRole === "super_admin") || enrichedUsers[0];
  const primaryAccount = {
    email: activeAdmin?.email || "",
    displayName: activeAdmin?.fullName || "Platform Super Admin",
    role: activeAdmin?.effectiveRole || "super_admin",
    roleLabel: "Super Admin & Platform Root",
    organization: "OfficeX Commercial Portfolio",
    directProperty: {
      name: propsRes.rows.length > 0 ? propsRes.rows[0].propertyName : "0 Properties Registered",
      code: propsRes.rows.length > 0 ? propsRes.rows[0].propertyCode : "NONE",
      city: propsRes.rows.length > 0 ? propsRes.rows[0].city : "—",
      type: "Commercial Office Building",
    },
    managedMarketplaces: [
      {
        id: "office-marketplace",
        name: "Office Marketplace",
        type: "Workspaces, Desks & Private Suites",
        totalListings: mpListingsRes.rows.length,
        status: "Active & Monitored",
      },
    ],
  };

  return {
    primaryAccount,
    users: enrichedUsers,
    organizations: enrichedOrgs,
    properties: propsRes.rows,
    counts,
    totalUsers: enrichedUsers.length,
    totalOrganizations: enrichedOrgs.length,
    totalProperties: propsRes.rows.length,
    totalMarketplaceListings: mpListingsRes.rows.length,
  };
}
