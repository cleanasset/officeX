import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";

function loadEnv() {
  for (const fname of [".env.local", ".env"]) {
    const p = path.resolve(process.cwd(), fname);
    if (!fs.existsSync(p)) continue;
    const raw = fs.readFileSync(p, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const k = trimmed.slice(0, eq).trim();
      let v = trimmed.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (!process.env[k]) process.env[k] = v;
    }
  }
}

loadEnv();

async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    throw err;
  }
}

async function run() {
  const { db } = await import("@/db");
  const {
    users,
    entitlements,
    organization,
    client_account,
    property,
    building,
    space,
    occupant,
    contract,
    contract_charge,
    invoice,
    meters,
    payment,
    adjustmentNotes,
    camPools,
    depositTransactions,
    alertNotifications,
    billingRuns,
  } = await import("@/db/schema");
  const { and, eq, inArray, sql } = await import("drizzle-orm");
  const { getDeterministicOrgId, ensureTenantOrgRecord, ensureLegacyPropertyRecord } = await import("@/lib/rent-roll/ensure-org");
  const { getAuthContext } = await import("@/lib/rent-roll/auth-context");
  const { signSessionToken } = await import("@/lib/auth-server");
  const {
    resolveOwnerRecipientEmails,
    triggerOpportunisticAutoBilling,
  } = await import("@/lib/rent-roll/billing/auto-billing-engine");
  const { proxy } = await import("@/proxy");

  const { POST: inviteActivatePost } = await import("@/app/api/invite/activate/route");
  const { POST: sessionContextPost } = await import("@/app/api/session/context/route");
  const { GET: subStatusGet } = await import("@/app/api/subscription/status/route");
  const { GET: propertiesGet, POST: propertiesPost } = await import("@/app/api/properties/route");
  const { GET: rrPropsGet } = await import("@/app/api/rent-roll/properties/route");
  const { PATCH: rrPropPatch } = await import("@/app/api/rent-roll/properties/[id]/route");
  const { GET: spacesGet } = await import("@/app/api/spaces/route");
  const { GET: rrSpacesGet } = await import("@/app/api/rent-roll/spaces/route");
  const { GET: contractsGet, POST: contractsPost } = await import("@/app/api/contracts/route");
  const { POST: contractNoticePost } = await import("@/app/api/contracts/[id]/notice/route");
  const { POST: contractTerminatePost } = await import("@/app/api/contracts/[id]/terminate/route");
  const { GET: expiryGet } = await import("@/app/api/rent-roll/expiry-pipeline/route");
  const { GET: invoicesGet, POST: invoicesPost } = await import("@/app/api/invoices/route");
  const { GET: agingGet } = await import("@/app/api/collections/aging/route");
  const { GET: metersGet, POST: metersPost } = await import("@/app/api/meters/route");
  const { GET: readingsGet } = await import("@/app/api/meters/readings/route");
  const { GET: ownerStmtGet } = await import("@/app/api/owner-statements/route");
  const { GET: pnlGet } = await import("@/app/api/pnl/route");
  const { GET: forecastGet } = await import("@/app/api/forecast/route");
  const { GET: bankingGet } = await import("@/app/api/properties/banking/route");
  const { GET: usersMeGet } = await import("@/app/api/users/me/route");
  const { GET: occupantsGet } = await import("@/app/api/occupants/route");
  const { GET: stackingGet } = await import("@/app/api/stacking/route");
  const { GET: billingRunsGet, POST: billingRunsPost } = await import("@/app/api/billing-runs/route");
  const { GET: paymentsGet } = await import("@/app/api/payments/route");
  const { GET: adjustmentNotesGet, POST: adjustmentNotesPost } = await import("@/app/api/adjustment-notes/route");
  const { GET: camPoolsGet } = await import("@/app/api/cam-pools/route");
  const { GET: disputeGet } = await import("@/app/api/collections/dispute/route");
  const { POST: workOrdersPost } = await import("@/app/api/work-orders/route");
  const { POST: depositTxPost, PUT: depositTxPut } = await import("@/app/api/deposits/transaction/route");
  const { GET: notificationsGet } = await import("@/app/api/notifications/route");

  const ts = Date.now();
  const ownerAEmail = `iso-owner-a-${ts}@example.com`;
  const ownerBEmail = `iso-owner-b-${ts}@example.com`;
  const pmEmail = `iso-pm-${ts}@example.com`;
  const fmEmail = `iso-fm-${ts}@example.com`;

  const ownerAOrgId = getDeterministicOrgId(ownerAEmail);
  const ownerBOrgId = getDeterministicOrgId(ownerBEmail);
  const pmOrgId = getDeterministicOrgId(pmEmail);
  const orgsToClean = [ownerAOrgId, ownerBOrgId, pmOrgId];

  const makeReq = (
    url: string,
    cookieStr: string,
    opts?: { method?: string; body?: unknown; extraHeaders?: Record<string, string> }
  ) =>
    new NextRequest(url, {
      method: opts?.method || "GET",
      headers: {
        ...(opts?.body ? { "Content-Type": "application/json" } : {}),
        cookie: cookieStr,
        origin: "http://localhost:3000",
        ...(opts?.extraHeaders || {}),
      },
      ...(opts?.body ? { body: JSON.stringify(opts.body) } : {}),
    });

  try {
    const ctxA = await ensureTenantOrgRecord(ownerAOrgId, undefined, ownerAEmail);
    const ctxB = await ensureTenantOrgRecord(ownerBOrgId, undefined, ownerBEmail);

    // Owner A entitlement (active subscription)
    await db.insert(entitlements).values({
      orgId: ownerAOrgId,
      productCode: "rr",
      edition: "pro",
      status: "active",
      validUntil: new Date(Date.now() + 30 * 86400000),
    });

    // Owner A: Prop A1 (delegated ONLY to pmEmail) + Prop A2 (NOT delegated!)
    const [propA1] = await db
      .insert(property)
      .values({
        org_id: ownerAOrgId,
        client_account_id: ctxA.clientAccountId,
        property_code: `ISO-A1-${ts}`,
        property_name: `Delegated Alpha Tower ${ts}`,
        property_type: "office",
        total_leasable_area_sqft: "12000",
        source_row_id: JSON.stringify({
          has_delegated_manager: true,
          manager_name: "Third Party PM",
          manager_email: pmEmail,
          manager_type: "pm_company",
          delegation_scope: "whole_property",
          spv_name: "Owner A Co",
        }),
      })
      .returning();

    const [propA2] = await db
      .insert(property)
      .values({
        org_id: ownerAOrgId,
        client_account_id: ctxA.clientAccountId,
        property_code: `ISO-A2-${ts}`,
        property_name: `Private OwnerA Tower ${ts}`,
        property_type: "office",
        total_leasable_area_sqft: "25000",
      })
      .returning();

    const [propB1] = await db
      .insert(property)
      .values({
        org_id: ownerBOrgId,
        client_account_id: ctxB.clientAccountId,
        property_code: `ISO-B1-${ts}`,
        property_name: `Foreign OwnerB Tower ${ts}`,
        property_type: "office",
        total_leasable_area_sqft: "30000",
      })
      .returning();

    await Promise.all([
      ensureLegacyPropertyRecord(propA1.id),
      ensureLegacyPropertyRecord(propA2.id),
      ensureLegacyPropertyRecord(propB1.id),
    ]);

    const [bldA1] = await db.insert(building).values({
      org_id: ownerAOrgId,
      client_account_id: ctxA.clientAccountId,
      property_id: propA1.id,
      building_code: `BLD-A1-${ts}`,
      building_name: "Alpha Tower 1",
    }).returning();

    const [bldA2] = await db.insert(building).values({
      org_id: ownerAOrgId,
      client_account_id: ctxA.clientAccountId,
      property_id: propA2.id,
      building_code: `BLD-A2-${ts}`,
      building_name: "Private Tower 2",
    }).returning();

    const [bldB1] = await db.insert(building).values({
      org_id: ownerBOrgId,
      client_account_id: ctxB.clientAccountId,
      property_id: propB1.id,
      building_code: `BLD-B1-${ts}`,
      building_name: "Foreign Tower B",
    }).returning();

    const [spA1] = await db.insert(space).values({
      org_id: ownerAOrgId,
      client_account_id: ctxA.clientAccountId,
      building_id: bldA1.id,
      space_code: `SP-A1-${ts}`,
      space_name: "Alpha Suite 101",
      chargeable_area_sqft: "12000",
      occupancy_status: "occupied",
    }).returning();

    const [spA2] = await db.insert(space).values({
      org_id: ownerAOrgId,
      client_account_id: ctxA.clientAccountId,
      building_id: bldA2.id,
      space_code: `SP-A2-${ts}`,
      space_name: "Private Suite 201",
      chargeable_area_sqft: "25000",
      occupancy_status: "occupied",
    }).returning();

    const [spB1] = await db.insert(space).values({
      org_id: ownerBOrgId,
      client_account_id: ctxB.clientAccountId,
      building_id: bldB1.id,
      space_code: `SP-B1-${ts}`,
      space_name: "Foreign Suite 901",
      chargeable_area_sqft: "30000",
      occupancy_status: "occupied",
    }).returning();

    const [occA1] = await db.insert(occupant).values({
      org_id: ownerAOrgId,
      client_account_id: ctxA.clientAccountId,
      occupant_code: `OCC-A1-${ts}`,
      occupant_name: `Alpha Tenant ${ts}`,
      email: `occ-a1-${ts}@example.com`,
    }).returning();

    const [occA2] = await db.insert(occupant).values({
      org_id: ownerAOrgId,
      client_account_id: ctxA.clientAccountId,
      occupant_code: `OCC-A2-${ts}`,
      occupant_name: `SecretA2 Tenant ${ts}`,
      email: `occ-a2-${ts}@example.com`,
    }).returning();

    const [occB1] = await db.insert(occupant).values({
      org_id: ownerBOrgId,
      client_account_id: ctxB.clientAccountId,
      occupant_code: `OCC-B1-${ts}`,
      occupant_name: `ForeignB Tenant ${ts}`,
      email: `occ-b1-${ts}@example.com`,
    }).returning();

    const [conA1] = await db.insert(contract).values({
      org_id: ownerAOrgId,
      client_account_id: ctxA.clientAccountId,
      occupant_id: occA1.id,
      space_id: spA1.id,
      contract_code: `CON-A1-${ts}`,
      contract_type: "lease",
      billing_model: "area",
      contract_status: "active",
      approval_status: "approved",
      start_date: "2026-01-01",
      end_date: "2026-12-20",
    }).returning();

    const [conA2] = await db.insert(contract).values({
      org_id: ownerAOrgId,
      client_account_id: ctxA.clientAccountId,
      occupant_id: occA2.id,
      space_id: spA2.id,
      contract_code: `CON-A2-${ts}`,
      contract_type: "lease",
      billing_model: "area",
      contract_status: "active",
      approval_status: "approved",
      start_date: "2026-01-01",
      end_date: "2026-12-20",
    }).returning();

    const [conB1] = await db.insert(contract).values({
      org_id: ownerBOrgId,
      client_account_id: ctxB.clientAccountId,
      occupant_id: occB1.id,
      space_id: spB1.id,
      contract_code: `CON-B1-${ts}`,
      contract_type: "lease",
      billing_model: "area",
      contract_status: "active",
      approval_status: "approved",
      start_date: "2026-01-01",
      end_date: "2026-12-20",
    }).returning();

    await db.insert(contract_charge).values([
      {
        org_id: ownerAOrgId,
        client_account_id: ctxA.clientAccountId,
        contract_id: conA1.id,
        component: "base_rent",
        calc_basis: "per_area",
        rate: "80",
        rate_period: "month",
        quantity_basis: "12000",
        is_included: false,
        is_recoverable: false,
        invoice_group: "rent",
        billing_mode: "advance",
        start_date: "2026-01-01",
        end_date: "2026-12-20",
      },
      {
        org_id: ownerAOrgId,
        client_account_id: ctxA.clientAccountId,
        contract_id: conA2.id,
        component: "base_rent",
        calc_basis: "per_area",
        rate: "120",
        rate_period: "month",
        quantity_basis: "25000",
        is_included: false,
        is_recoverable: false,
        invoice_group: "rent",
        billing_mode: "advance",
        start_date: "2026-01-01",
        end_date: "2026-12-20",
      },
    ]);

    const [invA1, invA2] = await db.insert(invoice).values([
      {
        org_id: ownerAOrgId,
        client_account_id: ctxA.clientAccountId,
        occupant_id: occA1.id,
        contract_id: conA1.id,
        property_id: propA1.id,
        invoice_number: `INV-A1-${ts}`,
        fy_year: "2026-27",
        invoice_date: "2026-09-01",
        due_date: "2026-09-10",
        period_start: "2026-09-01",
        period_end: "2026-09-30",
        gross_total: "50000",
        balance_due: "50000",
        status: "overdue",
      },
      {
        org_id: ownerAOrgId,
        client_account_id: ctxA.clientAccountId,
        occupant_id: occA2.id,
        contract_id: conA2.id,
        property_id: propA2.id,
        invoice_number: `INV-A2-${ts}`,
        fy_year: "2026-27",
        invoice_date: "2026-09-01",
        due_date: "2026-09-10",
        period_start: "2026-09-01",
        period_end: "2026-09-30",
        gross_total: "80000",
        balance_due: "80000",
        status: "overdue",
      },
      {
        org_id: ownerBOrgId,
        client_account_id: ctxB.clientAccountId,
        occupant_id: occB1.id,
        contract_id: conB1.id,
        property_id: propB1.id,
        invoice_number: `INV-B1-${ts}`,
        fy_year: "2026-27",
        invoice_date: "2026-09-01",
        due_date: "2026-09-10",
        period_start: "2026-09-01",
        period_end: "2026-09-30",
        gross_total: "99000",
        balance_due: "99000",
        status: "overdue",
      },
    ]).returning();

    await db.insert(meters).values([
      {
        org_id: ownerAOrgId,
        property_id: propA1.id,
        building_id: bldA1.id,
        space_id: spA1.id,
        meter_code: `MTR-A1-${ts}`,
        meter_name: "Alpha Meter",
        utility: "electricity",
      },
      {
        org_id: ownerAOrgId,
        property_id: propA2.id,
        building_id: bldA2.id,
        space_id: spA2.id,
        meter_code: `MTR-A2-${ts}`,
        meter_name: "Private A2 Meter",
        utility: "electricity",
      },
      {
        org_id: ownerBOrgId,
        property_id: propB1.id,
        building_id: bldB1.id,
        space_id: spB1.id,
        meter_code: `MTR-B1-${ts}`,
        meter_name: "Foreign B Meter",
        utility: "electricity",
      },
    ]);

    let pmSessionToken = "";

    await test("1. Invite activation for PM sets property_manager role & signed session token", async () => {
      const actRes = await inviteActivatePost(
        makeReq("http://localhost:3000/api/invite/activate", "", {
          method: "POST",
          body: {
            token: `inv_${ts}`,
            role: "property_manager",
            authMode: "create_password",
            password: "PmPassword123",
            name: "Third Party PM",
            email: pmEmail,
            propertyName: propA1.property_name,
          },
        })
      );
      const actJson = await actRes.json();
      assert.equal(actRes.status, 200);
      assert.equal(actJson.role_key, "property_manager");
      assert.equal(actJson.redirect_url, "/dashboard/pm");

      const setCookies = actRes.headers.getSetCookie?.() || [];
      const tokenPair = setCookies.find((c) => c.startsWith("officex_session_token="));
      assert.ok(tokenPair, "Signed officex_session_token cookie must be issued");
      pmSessionToken = decodeURIComponent(tokenPair.split(";")[0].split("=").slice(1).join("="));
      assert.ok(pmSessionToken.includes("."));
    });

    const pmCookie = `officex_auth=1; officex_session_active=1; officex_session_token=${encodeURIComponent(
      pmSessionToken
    )}; officex_role_key=owner; officex_admin=1; officex_role=super_admin`;

    await test("2. auth-context blocks x-org-id, ?org_id=, x-user-email, and role spoofing for delegated PM", async () => {
      const spoofedReq = makeReq(
        `http://localhost:3000/api/invoices?org_id=${ownerBOrgId}&user_id=00000000-0000-0000-0000-000000000000`,
        pmCookie,
        {
          extraHeaders: {
            "x-user-email": ownerAEmail,
            "x-user-role": "super_admin",
            "x-role-key": "owner",
            "x-org-id": ownerAOrgId,
          },
        }
      );
      const auth = getAuthContext(spoofedReq);
      assert.equal(auth.userEmail, pmEmail);
      assert.equal(auth.role, "property_manager");
      assert.equal(auth.isSuperAdmin, false);
      assert.equal(auth.orgId, pmOrgId);
      assert.notEqual(auth.orgId, ownerAOrgId);
      assert.notEqual(auth.orgId, ownerBOrgId);
    });

    await test("3. proxy.ts enforces strict dashboard isolation even if client cookies tamper officex_role_key=owner", async () => {
      const blockedForPm = [
        "/dashboard/owner",
        "/dashboard/owner/banking",
        "/properties/rent-roll",
        "/operate/owner-statements",
        "/operate/pnl",
        "/operate/forecast",
        "/dashboard/fm",
        "/dashboard/finance",
      ];
      for (const pathItem of blockedForPm) {
        const res = await proxy(makeReq(`http://localhost:3000${pathItem}`, pmCookie));
        assert.equal(res.status, 307, `Expected 307 redirect on ${pathItem}`);
        const loc = res.headers.get("location") || "";
        assert.ok(loc.endsWith("/dashboard/pm"), `Expected redirect to /dashboard/pm from ${pathItem}, got ${loc}`);
      }

      // Utility meter legacy tab link redirects straight to /operate/meters
      const meterTabRes = await proxy(
        makeReq("http://localhost:3000/properties/rent-roll?tab=meter-readings", pmCookie)
      );
      assert.equal(meterTabRes.status, 307);
      assert.ok((meterTabRes.headers.get("location") || "").endsWith("/operate/meters"));

      // Tampered admin cookie cannot unlock /admin
      const adminTryRes = await proxy(makeReq("http://localhost:3000/admin", pmCookie));
      assert.equal(adminTryRes.status, 307);
      assert.ok((adminTryRes.headers.get("location") || "").includes("/admin/login"));

      // All 7 PM sidebar modules + PM home stay on their module cleanly
      const allowedPm = [
        "/dashboard/pm",
        "/properties/registry",
        "/contracts",
        "/operate/renewals",
        "/operate/escalations",
        "/operate/invoices",
        "/operate/collections",
        "/operate/meters",
        "/operations/meters",
        "/settings/meters",
      ];
      for (const pathItem of allowedPm) {
        const res = await proxy(makeReq(`http://localhost:3000${pathItem}`, pmCookie));
        assert.equal(res.status, 200, `Expected pass-through on allowed PM path ${pathItem}, got ${res.status}`);
      }

      // Facility Manager cannot open PM or Invoices
      const fmToken = signSessionToken({ email: fmEmail, roleKey: "facility_manager", isSuperAdmin: false });
      const fmCookie = `officex_auth=1; officex_session_token=${encodeURIComponent(fmToken)}`;
      const fmTry = await proxy(makeReq("http://localhost:3000/operate/invoices", fmCookie));
      assert.equal(fmTry.status, 307);
      assert.ok((fmTry.headers.get("location") || "").endsWith("/dashboard/fm"));
    });

    await test("4. /api/session/context refuses Owner role switch for restricted PM", async () => {
      const ctxRes = await sessionContextPost(
        makeReq("http://localhost:3000/api/session/context", pmCookie, {
          method: "POST",
          body: { workspace_url: "/dashboard/owner", role: "Property Owner & Asset Manager" },
        })
      );
      const ctxJson = await ctxRes.json();
      assert.equal(ctxRes.status, 200);
      assert.equal(ctxJson.active_role_key, "property_manager");
      assert.equal(ctxJson.active_workspace, "/dashboard/pm");
    });

    await test("5. /api/subscription/status inherits delegated active access for PM (no Owner paywall lock)", async () => {
      const subRes = await subStatusGet(makeReq("http://localhost:3000/api/subscription/status", pmCookie));
      const subJson = await subRes.json();
      assert.equal(subRes.status, 200);
      assert.equal(subJson.subscribed, true);
      assert.equal(subJson.delegated, true);
    });

    await test("6. Backend APIs return ONLY Property A1 for PM (ZERO un-delegated Property A2 and ZERO Owner B)", async () => {
      const spoofHeaders = { "x-org-id": ownerBOrgId };

      const [rrPropsRes, propsRrRes, spacesRes, rrSpacesRes, consRes, expRes, invRes, ageRes, mtrRes, readRes] =
        await Promise.all([
          rrPropsGet(makeReq("http://localhost:3000/api/rent-roll/properties", pmCookie, { extraHeaders: spoofHeaders })),
          propertiesGet(makeReq("http://localhost:3000/api/properties?rent_roll=true", pmCookie, { extraHeaders: spoofHeaders })),
          spacesGet(makeReq("http://localhost:3000/api/spaces", pmCookie, { extraHeaders: spoofHeaders })),
          rrSpacesGet(makeReq("http://localhost:3000/api/rent-roll/spaces", pmCookie, { extraHeaders: spoofHeaders })),
          contractsGet(makeReq("http://localhost:3000/api/contracts", pmCookie, { extraHeaders: spoofHeaders })),
          expiryGet(makeReq("http://localhost:3000/api/rent-roll/expiry-pipeline", pmCookie, { extraHeaders: spoofHeaders })),
          invoicesGet(makeReq("http://localhost:3000/api/invoices", pmCookie, { extraHeaders: spoofHeaders })),
          agingGet(makeReq("http://localhost:3000/api/collections/aging", pmCookie, { extraHeaders: spoofHeaders })),
          metersGet(makeReq("http://localhost:3000/api/meters", pmCookie, { extraHeaders: spoofHeaders })),
          readingsGet(makeReq("http://localhost:3000/api/meters/readings", pmCookie, { extraHeaders: spoofHeaders })),
        ]);

      const rrProps = await rrPropsRes.json();
      assert.deepEqual(rrProps.data.map((p: any) => p.id), [propA1.id]);

      const propsRr = await propsRrRes.json();
      assert.deepEqual(propsRr.data.map((p: any) => p.id), [propA1.id]);

      const spacesJson = await spacesRes.json();
      assert.deepEqual(spacesJson.data.map((s: any) => s.id), [spA1.id]);

      const rrSpacesJson = await rrSpacesRes.json();
      assert.deepEqual(rrSpacesJson.data.map((s: any) => s.id), [spA1.id]);

      const consJson = await consRes.json();
      assert.deepEqual(consJson.data.map((c: any) => c.id), [conA1.id]);

      const expJson = await expRes.json();
      assert.deepEqual(expJson.leases.map((l: any) => l.id), [conA1.id]);
      assert.deepEqual(expJson.data.map((l: any) => l.id), [conA1.id]);

      const invJson = await invRes.json();
      assert.deepEqual(invJson.invoices.map((i: any) => i.invoice_number), [`INV-A1-${ts}`]);

      const ageJson = await agingGet(makeReq("http://localhost:3000/api/collections/aging", pmCookie)).then((r) => r.json());
      assert.deepEqual(ageJson.occupants.map((o: any) => o.occupant_id), [occA1.id]);
      assert.equal(ageJson.summary.total_receivables, 50000);

      const mtrJson = await mtrRes.json();
      assert.deepEqual(mtrJson.meters.map((m: any) => m.meter_code), [`MTR-A1-${ts}`]);
      assert.deepEqual(mtrJson.spaces.map((s: any) => s.id), [spA1.id]);
      assert.deepEqual(mtrJson.properties.map((p: any) => p.id), [propA1.id]);

      const readJson = await readRes.json();
      assert.deepEqual(readJson.readings.map((r: any) => r.meter_code), [`MTR-A1-${ts}`]);

      // Owner-only endpoints & creation blocked with 403 for PM
      assert.equal((await ownerStmtGet(makeReq("http://localhost:3000/api/owner-statements", pmCookie))).status, 403);
      assert.equal((await pnlGet(makeReq("http://localhost:3000/api/pnl", pmCookie))).status, 403);
      assert.equal((await forecastGet(makeReq("http://localhost:3000/api/forecast", pmCookie))).status, 403);
      assert.equal((await bankingGet(makeReq("http://localhost:3000/api/properties/banking", pmCookie))).status, 403);
      assert.equal(
        (
          await propertiesPost(
            makeReq("http://localhost:3000/api/properties", pmCookie, {
              method: "POST",
              body: { property_code: "HACK", property_name: "Hack Tower", client_account_id: ctxA.clientAccountId },
            })
          )
        ).status,
        403
      );

      // Unauthenticated checks return 401
      assert.equal((await expiryGet(makeReq("http://localhost:3000/api/rent-roll/expiry-pipeline", ""))).status, 401);
      assert.equal((await metersGet(makeReq("http://localhost:3000/api/meters", ""))).status, 401);
      assert.equal((await pnlGet(makeReq("http://localhost:3000/api/pnl", ""))).status, 401);
      assert.equal((await forecastGet(makeReq("http://localhost:3000/api/forecast", ""))).status, 401);
      assert.equal((await propertiesGet(makeReq("http://localhost:3000/api/properties", ""))).status, 401);
    });

    await test("7. /api/users/me returns authoritative PM roleKey and auto-heals stale Owner cookies", async () => {
      const meRes = await usersMeGet(makeReq("http://localhost:3000/api/users/me", pmCookie));
      assert.equal(meRes.status, 200);
      const meJson = await meRes.json();
      assert.equal(meJson.user?.roleKey, "property_manager");
      assert.equal(meJson.user?.dbRole, "property_manager");
      assert.equal(meJson.user?.isAdmin, false);
      assert.equal(meJson.delegated_access?.is_delegated, true);
      assert.deepEqual(
        (meJson.delegated_access?.properties || []).map((p: any) => p.id),
        [propA1.id]
      );

      const healedSetCookies = meRes.headers.getSetCookie?.() || [];
      assert.ok(
        healedSetCookies.some((c) => c.startsWith("officex_role_key=property_manager")),
        `Expected auto-healed officex_role_key=property_manager cookie, got: ${healedSetCookies.join(" | ")}`
      );
      assert.ok(
        healedSetCookies.some((c) => c.startsWith("officex_session_token=") && !c.startsWith("officex_session_token=;")),
        "Expected updated signed officex_session_token cookie"
      );

      const healedCookieStr = healedSetCookies
        .map((c) => c.split(";")[0])
        .filter((kv) => !kv.endsWith("="))
        .join("; ");

      const [healedPropsRes, healedSpacesRes, healedConsRes] = await Promise.all([
        rrPropsGet(makeReq("http://localhost:3000/api/rent-roll/properties", healedCookieStr)),
        spacesGet(makeReq("http://localhost:3000/api/spaces", healedCookieStr)),
        contractsGet(makeReq("http://localhost:3000/api/contracts", healedCookieStr)),
      ]);
      assert.equal(healedPropsRes.status, 200);
      assert.equal(healedSpacesRes.status, 200);
      assert.equal(healedConsRes.status, 200);

      assert.deepEqual((await healedPropsRes.json()).data.map((p: any) => p.id), [propA1.id]);
      assert.deepEqual((await healedSpacesRes.json()).data.map((s: any) => s.id), [spA1.id]);
      assert.deepEqual((await healedConsRes.json()).data.map((c: any) => c.id), [conA1.id]);
    });

    await test("8. Operational sub-routes & per-area rent roll calculations strictly enforce delegation isolation", async () => {
      // Seed sensitive records on un-delegated Property A2 / Foreign Org B
      await db.insert(adjustmentNotes).values({
        orgId: ownerAOrgId,
        invoiceId: invA2.id,
        noteType: "credit_note",
        noteNumber: `CN-SECRET-A2-${ts}`,
        reason: "04: Secret A2 Adjustment",
        amount: "1000.00",
        gstAmount: "180.00",
        totalAdjustment: "1180.00",
        issuedDate: "2026-11-01",
        status: "applied",
      });
      await db.insert(camPools).values({
        org_id: ownerAOrgId,
        property_id: propA2.id,
        pool_name: `Secret A2 CAM Pool ${ts}`,
        financial_year: "FY 2026-27",
        annual_budget: "500000.00",
      });
      await db.insert(payment).values({
        org_id: ownerAOrgId,
        client_account_id: ctxA.clientAccountId,
        occupant_id: occA2.id,
        contract_id: conA2.id,
        payment_code: `PAY-SECRET-A2-${ts}`,
        payment_date: "2026-11-01",
        amount_inr: "80000.00",
        payment_mode: "bank_transfer",
        payment_ref: `UTR-SECRET-A2-${ts}`,
      });

      const [consRes, occsRes, stackRes, brRes, pmtRes, adjRes, camRes, dispRes] = await Promise.all([
        contractsGet(makeReq("http://localhost:3000/api/contracts", pmCookie)),
        occupantsGet(makeReq("http://localhost:3000/api/occupants", pmCookie)),
        stackingGet(makeReq("http://localhost:3000/api/stacking", pmCookie)),
        billingRunsGet(makeReq("http://localhost:3000/api/billing-runs?period=Nov-2026", pmCookie)),
        paymentsGet(makeReq("http://localhost:3000/api/payments", pmCookie)),
        adjustmentNotesGet(makeReq("http://localhost:3000/api/adjustment-notes", pmCookie)),
        camPoolsGet(makeReq("http://localhost:3000/api/cam-pools", pmCookie)),
        disputeGet(makeReq("http://localhost:3000/api/collections/dispute", pmCookie)),
      ]);

      const consJson = await consRes.json();
      assert.equal(consJson.data.length, 1);
      assert.equal(consJson.data[0].monthly_base_rent, 960000);
      assert.equal(consJson.data[0].monthly_rent, 960000);

      const occsJson = await occsRes.json();
      assert.deepEqual(occsJson.data.map((o: any) => o.id), [occA1.id]);

      const stackJson = await stackRes.json();
      assert.deepEqual(stackJson.data.properties.map((p: any) => p.id), [propA1.id]);

      const brJson = await brRes.json();
      assert.deepEqual(brJson.tenant_billings.map((t: any) => t.contract_id), [conA1.id]);
      assert.equal(brJson.pre_checks_details.unlogged_active_meters.filter((m: any) => m.property_id === propA2.id).length, 0);

      const pmtJson = await pmtRes.json();
      assert.equal(pmtJson.payments.length, 0);

      const adjJson = await adjRes.json();
      assert.equal(adjJson.notes.length, 0);

      const camJson = await camRes.json();
      assert.equal(camJson.pools.length, 0);

      const dispJson = await dispRes.json();
      assert.equal(dispJson.data.length, 0);

      // Unauthenticated access blocked with 401
      assert.equal((await occupantsGet(makeReq("http://localhost:3000/api/occupants", ""))).status, 401);
      assert.equal((await paymentsGet(makeReq("http://localhost:3000/api/payments", ""))).status, 401);
      assert.equal((await adjustmentNotesGet(makeReq("http://localhost:3000/api/adjustment-notes", ""))).status, 401);
      assert.equal((await camPoolsGet(makeReq("http://localhost:3000/api/cam-pools", ""))).status, 401);
      assert.equal((await disputeGet(makeReq("http://localhost:3000/api/collections/dispute", ""))).status, 401);
    });

    await test("9. Owner delegation status, zero fabricated fee %, DB rights persistence & 7-rule enforcement", async () => {
      const ownerAToken = signSessionToken({ email: ownerAEmail, roleKey: "owner", isSuperAdmin: false });
      const ownerACookie = `officex_auth=1; officex_session_active=1; officex_session_token=${encodeURIComponent(ownerAToken)}`;

      // Verify Owner GET returns active status for activated PM and null fee (no fabricated 5%)
      const ownerPropsJson = await rrPropsGet(
        makeReq("http://localhost:3000/api/rent-roll/properties", ownerACookie)
      ).then((r) => r.json());
      const ownerPropA1 = ownerPropsJson.data.find((p: any) => p.id === propA1.id);
      assert.ok(ownerPropA1, "Owner A should see Prop A1");
      assert.equal(ownerPropA1.manager_status, "active", "Activated PM must auto-resolve to active");
      assert.equal(ownerPropA1.fee_rate_pct, null, "Unset management fee must stay null, never default 5%");

      // PM cannot self-modify rights_config or fee_rate_pct
      const pmPatchRes = await rrPropPatch(
        makeReq(`http://localhost:3000/api/rent-roll/properties/${propA1.id}`, pmCookie, {
          method: "PATCH",
          body: { rights_config: { leaseIssuance: "full_authority" }, fee_rate_pct: 99 },
        }),
        { params: Promise.resolve({ id: propA1.id }) }
      );
      assert.equal(pmPatchRes.status, 404);

      // Owner persists all 7 governance controls in Postgres via PATCH (keeping fee unset = null)
      const saveRightsRes = await rrPropPatch(
        makeReq(`http://localhost:3000/api/rent-roll/properties/${propA1.id}`, ownerACookie, {
          method: "PATCH",
          body: {
            fee_rate_pct: null,
            settlement_type: "direct_to_owner",
            rights_config: {
              leaseIssuance: "restricted",
              concessionLimit: 5,
              monthlyInvoicing: "restricted",
              depositRefunds: "requires_approval",
              spendingThreshold: 15000,
              utilitySubmetering: "state_tariff_only",
              evictionNotice: "owner_only",
            },
          },
        }),
        { params: Promise.resolve({ id: propA1.id }) }
      );
      assert.equal(saveRightsRes.status, 200);

      // Re-fetch from DB confirms persistence
      const refreshedOwnerProps = await rrPropsGet(
        makeReq("http://localhost:3000/api/rent-roll/properties", ownerACookie)
      ).then((r) => r.json());
      const refreshedA1 = refreshedOwnerProps.data.find((p: any) => p.id === propA1.id);
      assert.equal(refreshedA1.rights_config.leaseIssuance, "restricted");
      assert.equal(refreshedA1.rights_config.monthlyInvoicing, "restricted");
      assert.equal(refreshedA1.rights_config.spendingThreshold, 15000);
      assert.equal(refreshedA1.fee_rate_pct, null);

      // 1) leaseIssuance: "restricted" -> 403 on POST /api/contracts
      const restrictedLeaseRes = await contractsPost(
        makeReq("http://localhost:3000/api/contracts", pmCookie, {
          method: "POST",
          body: {
            property_id: propA1.id,
            space_id: spA1.id,
            occupant_id: occA1.id,
            start_date: "2028-01-01",
            end_date: "2028-12-31",
            billing_model: "area",
          },
        })
      );
      assert.equal(restrictedLeaseRes.status, 403);

      // Switch to requires_approval + draft_only to test draft enforcement
      await rrPropPatch(
        makeReq(`http://localhost:3000/api/rent-roll/properties/${propA1.id}`, ownerACookie, {
          method: "PATCH",
          body: {
            rights_config: {
              leaseIssuance: "requires_approval",
              monthlyInvoicing: "draft_only",
            },
          },
        }),
        { params: Promise.resolve({ id: propA1.id }) }
      );

      const submittedLeaseRes = await contractsPost(
        makeReq("http://localhost:3000/api/contracts", pmCookie, {
          method: "POST",
          body: {
            property_id: propA1.id,
            space_id: spA1.id,
            occupant_id: occA1.id,
            start_date: "2028-01-01",
            end_date: "2028-12-31",
            billing_model: "area",
            base_rate_per_sqft_inr: 90,
            contract_status: "active",
            approval_status: "approved",
          },
        })
      );
      const submittedLeaseJson = await submittedLeaseRes.json();
      assert.equal(submittedLeaseRes.status, 201);
      assert.equal(submittedLeaseJson.contract.contract_status, "draft");
      assert.equal(submittedLeaseJson.contract.approval_status, "submitted");

      // 2) monthlyInvoicing: "draft_only" -> blocks direct issue/approve in billing-runs (403)
      const draftIssueRes = await billingRunsPost(
        makeReq("http://localhost:3000/api/billing-runs", pmCookie, {
          method: "POST",
          body: { period: "Sep-2026", action: "issue", dispatch_mode: "instant" },
        })
      );
      assert.equal(draftIssueRes.status, 403);

      // monthlyInvoicing: "restricted" -> blocks POST /api/invoices and billing-runs generate (403)
      await rrPropPatch(
        makeReq(`http://localhost:3000/api/rent-roll/properties/${propA1.id}`, ownerACookie, {
          method: "PATCH",
          body: { rights_config: { monthlyInvoicing: "restricted" } },
        }),
        { params: Promise.resolve({ id: propA1.id }) }
      );
      assert.equal(
        (
          await invoicesPost(
            makeReq("http://localhost:3000/api/invoices", pmCookie, {
              method: "POST",
              body: { contract_id: conA1.id, billing_month: "2026-10" },
            })
          )
        ).status,
        403
      );
      assert.equal(
        (
          await billingRunsPost(
            makeReq("http://localhost:3000/api/billing-runs", pmCookie, {
              method: "POST",
              body: { period: "Oct-2026", action: "generate" },
            })
          )
        ).status,
        403
      );

      // 3) concessionLimit: 5% -> blocks 20% credit note (₹10,000 on ₹50,000 invoice)
      const overCreditRes = await adjustmentNotesPost(
        makeReq("http://localhost:3000/api/adjustment-notes", pmCookie, {
          method: "POST",
          body: { invoice_id: invA1.id, note_type: "credit_note", amount: "10000", reason: "02" },
        })
      );
      assert.equal(overCreditRes.status, 403);

      // 4) utilitySubmetering: "state_tariff_only" -> blocks custom create_tariff (403)
      const tariffRes = await metersPost(
        makeReq("http://localhost:3000/api/meters", pmCookie, {
          method: "POST",
          body: {
            action: "create_tariff",
            property_id: propA1.id,
            utility: "electricity",
            rate: 14.5,
            valid_from: "2026-11-01",
          },
        })
      );
      assert.equal(tariffRes.status, 403);

      // 5) spendingThreshold: 15000 -> blocks ₹30,000 work order (403)
      const woRes = await workOrdersPost(
        makeReq("http://localhost:3000/api/work-orders", pmCookie, {
          method: "POST",
          body: {
            property_id: propA1.id,
            title: "Chiller Repair",
            client: "Owner A Co",
            vendor: "Vendor X",
            property: propA1.property_name,
            contractValue: "₹30,000",
          },
        })
      );
      assert.equal(woRes.status, 403);

      // 6) evictionNotice: "owner_only" -> blocks landlord notice & terminate (403)
      const landlordNoticeRes = await contractNoticePost(
        makeReq(`http://localhost:3000/api/contracts/${conA1.id}/notice`, pmCookie, {
          method: "POST",
          body: { initiated_by: "landlord", notice_reason: "dispute" },
        }),
        { params: Promise.resolve({ id: conA1.id }) }
      );
      assert.equal(landlordNoticeRes.status, 403);

      const termRes = await contractTerminatePost(
        makeReq(`http://localhost:3000/api/contracts/${conA1.id}/terminate`, pmCookie, {
          method: "POST",
          body: { reason: "eviction" },
        }),
        { params: Promise.resolve({ id: conA1.id }) }
      );
      assert.equal(termRes.status, 403);

      // 7) depositRefunds: "requires_approval" -> PM cannot approve refund transaction (403)
      await depositTxPost(
        makeReq("http://localhost:3000/api/deposits/transaction", ownerACookie, {
          method: "POST",
          body: { contract_id: conA1.id, transaction_type: "receipt", amount: 100000 },
        })
      );
      const refundReq = await depositTxPost(
        makeReq("http://localhost:3000/api/deposits/transaction", pmCookie, {
          method: "POST",
          body: { contract_id: conA1.id, transaction_type: "refund", amount: 25000 },
        })
      ).then((r) => r.json());
      assert.equal(refundReq.success, true);

      const pmApproveRefund = await depositTxPut(
        makeReq("http://localhost:3000/api/deposits/transaction", pmCookie, {
          method: "PUT",
          body: { transaction_id: refundReq.transaction.id, action: "approve" },
        })
      );
      assert.equal(pmApproveRefund.status, 403);
    });

    const realOwnerEmail = `iso-real-owner-${ts}@scalezix-test.in`;
    const realPmEmail = `iso-real-pm-${ts}@scalezix-test.in`;

    await test("10. Auto-billing recipients include BOTH Owner & PM, and in-app bell scopes safely to delegated properties", async () => {
      const realOwnerOrgId = getDeterministicOrgId(realOwnerEmail);
      await db.insert(users).values({
        email: realOwnerEmail,
        fullName: "Real Portfolio Owner",
        passwordHash: "$2b$10$dummyhashfortest0000000000000000000000000000000000000",
        role: "owner",
      });

      const delegatedSrc = JSON.stringify({
        has_delegated_manager: true,
        manager_name: "External Partner",
        manager_email: realPmEmail,
        delegation_scope: "whole_property",
      });

      const resWithDelegation = await resolveOwnerRecipientEmails({
        orgId: realOwnerOrgId,
        propertySourceRowId: delegatedSrc,
      });
      assert.ok(
        resWithDelegation.emails.includes(realOwnerEmail),
        `Owner email ${realOwnerEmail} must be included alongside delegated PM, got ${JSON.stringify(resWithDelegation.emails)}`
      );
      assert.ok(
        resWithDelegation.emails.includes(realPmEmail),
        `Delegated PM email ${realPmEmail} must be included, got ${JSON.stringify(resWithDelegation.emails)}`
      );

      const resWithoutDelegation = await resolveOwnerRecipientEmails({
        orgId: realOwnerOrgId,
        propertySourceRowId: JSON.stringify({ ownership_type: "pvt_ltd" }),
      });
      assert.deepEqual(resWithoutDelegation.emails, [realOwnerEmail]);

      // In-app bell notifications: delegated A1 invoice/lease alerts visible to PM; private A2 alerts hidden!
      await db.insert(alertNotifications).values([
        {
          orgId: ownerAOrgId,
          alertType: "billing_buffer",
          title: `PM-VISIBLE-A1-${ts}`,
          message: "2h review buffer on delegated property A1",
          entityType: "invoice",
          entityId: invA1.id,
          severity: "warning",
          isRead: false,
          triggerDate: "2026-11-30",
        },
        {
          orgId: ownerAOrgId,
          alertType: "billing_buffer",
          title: `OWNER-PRIVATE-A2-${ts}`,
          message: "Private un-delegated property A2 alert",
          entityType: "invoice",
          entityId: invA2.id,
          severity: "warning",
          isRead: false,
          triggerDate: "2026-11-30",
        },
        {
          orgId: ownerAOrgId,
          alertType: "billing_pre24",
          title: `PM-VISIBLE-LEASE-A1-${ts}`,
          message: "24h notice for delegated lease A1",
          entityType: "lease",
          entityId: conA1.id,
          severity: "info",
          isRead: false,
          triggerDate: "2026-11-30",
        },
        {
          orgId: ownerAOrgId,
          alertType: "billing_pre24",
          title: `OWNER-PRIVATE-LEASE-A2-${ts}`,
          message: "24h notice for private lease A2",
          entityType: "lease",
          entityId: conA2.id,
          severity: "info",
          isRead: false,
          triggerDate: "2026-11-30",
        },
      ]);

      const pmBellRes = await notificationsGet(makeReq("http://localhost:3000/api/notifications", pmCookie));
      assert.equal(pmBellRes.status, 200);
      const pmBellJson = await pmBellRes.json();
      const titles = (pmBellJson.data || []).map((n: any) => n.title);
      assert.ok(titles.includes(`PM-VISIBLE-A1-${ts}`), "PM must see delegated A1 invoice buffer alert");
      assert.ok(titles.includes(`PM-VISIBLE-LEASE-A1-${ts}`), "PM must see delegated A1 lease pre-24h alert");
      assert.ok(!titles.includes(`OWNER-PRIVATE-A2-${ts}`), "PM must NOT see private A2 invoice alert");
      assert.ok(!titles.includes(`OWNER-PRIVATE-LEASE-A2-${ts}`), "PM must NOT see private A2 lease alert");

      // Run opportunistic auto-billing once and confirm calling immediately again throttles within 15-minute cooldown
      const firstTick = await triggerOpportunisticAutoBilling({ orgId: ownerAOrgId });
      assert.equal(firstTick.cyclesRun, 1, "Initial opportunistic auto-billing tick must run once");
      const secondTick = await triggerOpportunisticAutoBilling({ orgId: ownerAOrgId });
      assert.equal(secondTick.cyclesRun, 0, "Auto-billing cycle must throttle within 15-minute cooldown");
    });

    await test("11. Monthly Billing Run blocks duplicate invoices across Owner and delegated PM for the same period", async () => {
      const ownerAToken11 = signSessionToken({ email: ownerAEmail, roleKey: "owner", isSuperAdmin: false });
      const ownerACookie11 = `officex_auth=1; officex_session_active=1; officex_session_token=${encodeURIComponent(ownerAToken11)}`;

      // Grant PM full monthlyInvoicing authority so RBAC isn't what blocks the second run
      await rrPropPatch(
        makeReq(`http://localhost:3000/api/rent-roll/properties/${propA1.id}`, ownerACookie11, {
          method: "PATCH",
          body: { rights_config: { monthlyInvoicing: "full" } },
        }),
        { params: Promise.resolve({ id: propA1.id }) }
      );

      // Owner runs Monthly Billing Run and issues Dec-2026 immediately
      const ownerRunRes = await billingRunsPost(
        makeReq("http://localhost:3000/api/billing-runs", ownerACookie11, {
          method: "POST",
          body: { period: "Dec-2026", action: "issue", dispatch_mode: "instant" },
        })
      );
      assert.equal(ownerRunRes.status, 200);
      const ownerRunJson = await ownerRunRes.json();
      assert.equal(ownerRunJson.success, true);
      assert.ok((ownerRunJson.invoices_created || ownerRunJson.count) >= 1, "Owner must create Dec-2026 invoice");

      // Third-party delegated PM attempts Monthly Billing Run (generate AND issue) for the same Dec-2026 period
      const pmDupGenRes = await billingRunsPost(
        makeReq("http://localhost:3000/api/billing-runs", pmCookie, {
          method: "POST",
          body: { period: "Dec-2026", action: "generate" },
        })
      );
      assert.equal(pmDupGenRes.status, 409, "PM duplicate generate for already-issued Dec-2026 must return 409");
      const pmDupGenJson = await pmDupGenRes.json();
      assert.equal(pmDupGenJson.already_billed, true);
      assert.equal(pmDupGenJson.invoices_created, 0);
      assert.ok(pmDupGenJson.skipped_count >= 1);

      const pmDupIssueRes = await billingRunsPost(
        makeReq("http://localhost:3000/api/billing-runs", pmCookie, {
          method: "POST",
          body: { period: "Dec-2026", action: "issue", dispatch_mode: "instant" },
        })
      );
      assert.equal(pmDupIssueRes.status, 409, "PM duplicate issue for already-issued Dec-2026 must return 409");

      // DB verification: strictly 1 non-cancelled Dec-2026 invoice exists for conA1
      const decInvoices = await db
        .select({ id: invoice.id, invoice_number: invoice.invoice_number, status: invoice.status })
        .from(invoice)
        .where(
          and(
            eq(invoice.contract_id, conA1.id),
            sql`${invoice.status} != 'cancelled'`,
            sql`to_char(COALESCE(${invoice.period_start}, ${invoice.invoice_date}), 'YYYY-MM') = '2026-12'`
          )
        );
      assert.equal(decInvoices.length, 1, `Expected strictly 1 Dec-2026 invoice for conA1, found ${decInvoices.length}`);
    });

    console.log("ALL CROSS-DASHBOARD ISOLATION & PM SECURITY CHECKS PASSED!");
  } finally {
    await db.delete(billingRuns).where(inArray(billingRuns.orgId, orgsToClean)).catch(() => {});
    await db.delete(alertNotifications).where(inArray(alertNotifications.orgId, orgsToClean)).catch(() => {});
    await db.delete(depositTransactions).where(inArray(depositTransactions.orgId, orgsToClean)).catch(() => {});
    await db.delete(adjustmentNotes).where(inArray(adjustmentNotes.orgId, orgsToClean)).catch(() => {});
    await db.delete(camPools).where(inArray(camPools.org_id, orgsToClean)).catch(() => {});
    await db.delete(payment).where(inArray(payment.org_id, orgsToClean)).catch(() => {});
    await db.delete(invoice).where(inArray(invoice.org_id, orgsToClean)).catch(() => {});
    await db.delete(meters).where(inArray(meters.org_id, orgsToClean)).catch(() => {});
    await db.delete(users).where(inArray(users.email, [pmEmail, fmEmail, ownerAEmail, ownerBEmail, `iso-real-owner-${ts}@scalezix-test.in`])).catch(() => {});
    await db.delete(organization).where(inArray(organization.id, orgsToClean)).catch(() => {});
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
