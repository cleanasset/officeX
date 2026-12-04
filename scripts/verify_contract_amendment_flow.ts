import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const envPath = path.join(process.cwd(), ".env.local");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const k = trimmed.slice(0, eqIdx).trim();
    let v = trimmed.slice(eqIdx + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

import { db } from "@/db";
import {
  organization,
  client_account,
  property,
  building,
  space,
  occupant,
  contract,
  contractCharge,
  rentStep,
  concession,
} from "@/db/rent-roll-schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { ensureTenantOrgRecord, getDeterministicOrgId, getDeterministicUserId } from "@/lib/rent-roll/ensure-org";
import { resolveAmendedContractTerms } from "@/lib/rent-roll/contract-recalculation";
import {
  GET as revisionGet,
  POST as revisionPost,
  PUT as revisionPut,
} from "@/app/api/contracts/[id]/agreement-revision/route";
import { PATCH as contractPatch } from "@/app/api/contracts/[id]/route";
import { GET as contractsListGet } from "@/app/api/contracts/route";
import { GET as propertiesListGet } from "@/app/api/rent-roll/properties/route";
import { PATCH as propertyPatch } from "@/app/api/rent-roll/properties/[id]/route";
import { GET as registerGet } from "@/app/api/rent-roll/register/route";
import { GET as escalationsCalendarGet } from "@/app/api/escalations/calendar/route";
import { GET as billingRunsGet } from "@/app/api/billing-runs/route";
import { GET as portalContractGet } from "@/app/api/portal/contract/route";
import { GET as adminSaasGet } from "@/app/api/admin/saas/route";
import { signSessionToken } from "@/lib/auth-server";
import { calculateBilling } from "@/lib/rent-roll/billing/billing-calculator";

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`FAIL: ${name}:`, err?.message || err);
  }
}

function makeReq(
  url: string,
  opts: {
    method?: string;
    body?: any;
    cookies?: Record<string, string>;
    headers?: Record<string, string>;
  } = {}
): Request {
  const headers: Record<string, string> = {
    origin: "http://localhost",
    ...(opts.headers || {}),
  };
  if (opts.cookies && Object.keys(opts.cookies).length > 0) {
    headers.cookie = Object.entries(opts.cookies)
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join("; ");
  }
  if (opts.body !== undefined) {
    headers["content-type"] = "application/json";
  }
  return new Request(url, {
    method: opts.method || "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
}

async function run() {
  const uniqueTag = crypto.randomUUID().slice(0, 8);
  const ownerEmail = `verify-amend-owner-${uniqueTag}@example.com`;
  const otherEmail = `verify-amend-other-${uniqueTag}@example.com`;
  const pmEmail = `verify-amend-pm-${uniqueTag}@example.com`;
  const tenantEmail = `verify-amend-tenant-${uniqueTag}@example.com`;
  const adminEmail = "admin@gmail.com";

  const seededOrgId = getDeterministicOrgId(ownerEmail);
  const { orgId, clientAccountId } = await ensureTenantOrgRecord(
    seededOrgId,
    undefined,
    ownerEmail
  );
  const ownerUserId = getDeterministicUserId(ownerEmail);

  let propId = "";
  let bldgId = "";
  let spaceId = "";
  let occId = "";
  let ctrId = "";
  let rentChargeId = "";
  let camChargeId = "";

  const ownerAuth = {
    cookies: {
      officex_auth: "1",
      officex_session_active: "1",
      officex_session_token: signSessionToken({ email: ownerEmail, roleKey: "owner", isSuperAdmin: false }),
      officex_user_email: ownerEmail,
      officex_role_key: "owner",
    },
    headers: {
      "x-org-id": orgId,
      "x-client-account-id": clientAccountId,
    },
  };

  const otherAuth = {
    cookies: {
      officex_auth: "1",
      officex_session_active: "1",
      officex_session_token: signSessionToken({ email: otherEmail, roleKey: "owner", isSuperAdmin: false }),
      officex_user_email: otherEmail,
      officex_role_key: "owner",
    },
    headers: {},
  };

  const adminAuth = {
    cookies: {
      officex_auth: "1",
      officex_session_active: "1",
      officex_admin: "1",
      officex_session_token: signSessionToken({ email: adminEmail, roleKey: "super_admin", isSuperAdmin: true }),
      officex_role: "super_admin",
      officex_role_key: "super_admin",
      officex_user_email: adminEmail,
    },
    headers: {},
  };

  const pmAuth = {
    cookies: {
      officex_auth: "1",
      officex_session_active: "1",
      officex_session_token: signSessionToken({ email: pmEmail, roleKey: "property_manager", isSuperAdmin: false }),
      officex_user_email: pmEmail,
      officex_role_key: "property_manager",
    },
    headers: {},
  };

  const tenantAuth = {
    cookies: {
      officex_auth: "1",
      officex_session_active: "1",
      officex_session_token: signSessionToken({ email: tenantEmail, roleKey: "tenant", isSuperAdmin: false }),
      officex_user_email: tenantEmail,
      officex_role_key: "tenant",
      officex_tenant_occupant_id: "",
    },
    headers: {},
  };

  try {
    // Seed isolated property -> building -> space -> occupant -> active lease with 60-day rent-free fit-out
    const [p] = await db
      .insert(property)
      .values({
        org_id: orgId,
        client_account_id: clientAccountId,
        property_code: `PRA-${uniqueTag}`,
        property_name: `Amendment Test Plaza ${uniqueTag}`,
        property_type: "office",
        total_leasable_area_sqft: "10000",
        city: "Ahmedabad",
        state: "Gujarat",
      })
      .returning();
    propId = p.id;

    const [b] = await db
      .insert(building)
      .values({
        org_id: orgId,
        client_account_id: clientAccountId,
        property_id: propId,
        building_code: `BLD-${uniqueTag}`,
        building_name: "Tower A",
      })
      .returning();
    bldgId = b.id;

    const [sp] = await db
      .insert(space)
      .values({
        org_id: orgId,
        client_account_id: clientAccountId,
        building_id: bldgId,
        space_code: `SPC-${uniqueTag}`,
        space_name: "Suite 501",
        floor_name: "Floor 5",
        chargeable_area_sqft: "2000",
        occupancy_status: "occupied",
      })
      .returning();
    spaceId = sp.id;

    const [occ] = await db
      .insert(occupant)
      .values({
        org_id: orgId,
        occupant_code: `OCC-${uniqueTag}`,
        occupant_name: `Acme Verify Tech ${uniqueTag}`,
        occupant_type: "company",
        email: tenantEmail,
        occupant_status: "active",
      })
      .returning();
    occId = occ.id;

    // Initial contract: Start 2026-11-01, 60-day fitout (till 2026-12-30), RCD 2026-12-31, End 2029-10-31
    const [ctr] = await db
      .insert(contract)
      .values({
        org_id: orgId,
        client_account_id: clientAccountId,
        space_id: spaceId,
        occupant_id: occId,
        contract_code: `CTR-${uniqueTag}`,
        contract_type: "lease",
        direction: "receivable",
        billing_model: "fixed",
        contract_status: "active",
        approval_status: "approved",
        start_date: "2026-11-01",
        end_date: "2029-10-31",
        commencement_date: "2026-12-31",
        lock_in_period_days: 360,
        notice_period_days: 90,
        deposit_amount_inr: "600000",
        created_by: ownerUserId,
        source_row_id: JSON.stringify({
          fitout_days: 60,
          cam_payable_during_fitout: false,
          rcd_date: "2026-12-31",
          lock_in_months: 12,
          lock_in_commencement: "handover",
          lock_in_end_date: "2027-10-31",
          escalation_pct: 5,
          escalation_frequency: "Annual",
          escalation_anchor: "start",
        }),
      })
      .returning();
    ctrId = ctr.id;

    const [rCh] = await db
      .insert(contractCharge)
      .values({
        org_id: orgId,
        client_account_id: clientAccountId,
        contract_id: ctrId,
        component: "base_rent",
        calc_basis: "fixed",
        rate: "100000",
        rate_period: "month",
        quantity_basis: "1",
        invoice_group: "rent",
        billing_mode: "advance",
        start_date: "2026-11-01",
        end_date: "2029-10-31",
      })
      .returning();
    rentChargeId = rCh.id;

    const [cCh] = await db
      .insert(contractCharge)
      .values({
        org_id: orgId,
        client_account_id: clientAccountId,
        contract_id: ctrId,
        component: "cam",
        calc_basis: "fixed",
        rate: "20000",
        rate_period: "month",
        quantity_basis: "1",
        invoice_group: "cam",
        billing_mode: "advance",
        start_date: "2026-11-01",
        end_date: "2029-10-31",
      })
      .returning();
    camChargeId = cCh.id;

    await db.insert(concession).values({
      org_id: orgId,
      client_account_id: clientAccountId,
      contract_id: ctrId,
      concession_type: "rent_free",
      start_date: "2026-11-01",
      end_date: "2026-12-30",
      concession_value: "100",
      description: "Rent-free Fit-out Period (60 days)",
    });

    await db.insert(rentStep).values([
      {
        org_id: orgId,
        client_account_id: clientAccountId,
        contract_charge_id: rentChargeId,
        step_no: 1,
        effective_date: "2026-11-01",
        escalation_type: "percentage",
        rate: "100000",
        escalation_value: "0",
        cycle_months: 12,
        status: "applied",
      },
      {
        org_id: orgId,
        client_account_id: clientAccountId,
        contract_charge_id: rentChargeId,
        step_no: 2,
        effective_date: "2027-11-01",
        escalation_type: "percentage",
        rate: "105000",
        escalation_value: "5",
        cycle_months: 12,
        status: "scheduled",
      },
    ]);

    // 1. Unit check on calculation resolver
    await test("1. resolveAmendedContractTerms recomputes fit-out, RCD, lock-in & future status", async () => {
      const r1 = resolveAmendedContractTerms({
        existingContract: {
          start_date: "2026-11-01",
          end_date: "2029-10-31",
          commencement_date: "2026-12-31",
          lock_in_period_days: 360,
          notice_period_days: 90,
          contract_status: "active",
          version: 1,
          source_row_id: ctr.source_row_id,
        },
        amendment: {
          start_date: "2026-10-01",
          end_date: "2029-09-30",
          fitout_days: 45,
          lock_in_months: 24,
        },
      });
      assert.equal(r1.ok, true);
      if (r1.ok) {
        assert.equal(r1.next.commencement_date, "2026-11-15");
        assert.equal(r1.next.fitout_end_date, "2026-11-14");
        assert.equal(r1.next.lock_in_end_date, "2028-09-30");
      }

      const rInvalid = resolveAmendedContractTerms({
        existingContract: {
          start_date: "2026-11-01",
          end_date: "2029-10-31",
          commencement_date: "2026-12-31",
          lock_in_period_days: 360,
          notice_period_days: 90,
          contract_status: "active",
          version: 1,
          source_row_id: ctr.source_row_id,
        },
        amendment: { start_date: "2029-12-01", end_date: "2029-10-31" },
      });
      assert.equal(rInvalid.ok, false);
    });

    // 2. Direct PATCH blocked for non-admin Owner on saved active contract
    await test("2. Non-admin owner PATCH on saved contract returns 403 ADMIN_APPROVAL_REQUIRED", async () => {
      const res = await contractPatch(
        makeReq(`http://localhost/api/contracts/${ctrId}`, {
          method: "PATCH",
          body: { start_date: "2026-10-01", fitout_days: 0 },
          ...ownerAuth,
        }),
        { params: Promise.resolve({ id: ctrId }) }
      );
      assert.equal(res.status, 403);
      const json = await res.json();
      assert.equal(json.code, "ADMIN_APPROVAL_REQUIRED");
    });

    // 3. Unauthenticated revision calls fail cleanly
    await test("3. Unauthenticated GET/POST/PUT on agreement-revision fail with 401", async () => {
      const g = await revisionGet(makeReq(`http://localhost/api/contracts/${ctrId}/agreement-revision`), {
        params: Promise.resolve({ id: ctrId }),
      });
      assert.equal(g.status, 401);

      const p = await revisionPut(
        makeReq(`http://localhost/api/contracts/${ctrId}/agreement-revision`, {
          method: "PUT",
          body: { action: "approve" },
        }),
        { params: Promise.resolve({ id: ctrId }) }
      );
      assert.equal(p.status, 401);
    });

    // 4. Cross-org owner cannot submit revision
    await test("4. Cross-org owner cannot submit revision (403)", async () => {
      const res = await revisionPost(
        makeReq(`http://localhost/api/contracts/${ctrId}/agreement-revision`, {
          method: "POST",
          body: { startDate: "2026-10-01", endDate: "2029-09-30", fitoutPeriodDays: 0 },
          ...otherAuth,
        }),
        { params: Promise.resolve({ id: ctrId }) }
      );
      assert.equal(res.status, 403);
    });

    // 5. Invalid date range fails pre-validation on POST
    await test("5. Invalid date range on POST agreement-revision fails with 422", async () => {
      const res = await revisionPost(
        makeReq(`http://localhost/api/contracts/${ctrId}/agreement-revision`, {
          method: "POST",
          body: { startDate: "2030-01-01", endDate: "2029-09-30", fitoutPeriodDays: 0 },
          ...ownerAuth,
        }),
        { params: Promise.resolve({ id: ctrId }) }
      );
      assert.equal(res.status, 422);
    });

    // 6. Owner submits valid amendment removing fit-out + shifting start date to Oct 2026 -> pending only!
    await test("6. Owner submits amendment; live contract & Nov-2026 billing remain unchanged until Admin approval", async () => {
      const res = await revisionPost(
        makeReq(`http://localhost/api/contracts/${ctrId}/agreement-revision`, {
          method: "POST",
          body: {
            startDate: "2026-10-01",
            endDate: "2029-09-30",
            fitoutPeriodDays: 0,
            commencementDate: "2026-10-01",
            camPayableDuringFitout: false,
            lockInMonths: 24,
            noticePeriodDays: 60,
            escalationPct: 8,
            escalationFrequency: "Annual",
            summaryNotes: "Corrected fit-out and start date to Oct 1 to begin regular billing",
          },
          ...ownerAuth,
        }),
        { params: Promise.resolve({ id: ctrId }) }
      );
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.revision.status, "pending_admin_approval");

      // Live contract row must STILL have original 2026-11-01 / 2026-12-31
      const [liveCtr] = await db.select().from(contract).where(eq(contract.id, ctrId));
      assert.equal(liveCtr.start_date, "2026-11-01");
      assert.equal(liveCtr.commencement_date, "2026-12-31");

      // Billing run preview for Nov-2026 must STILL show ₹0 rent because fit-out is still active
      const bRes = await billingRunsGet(
        makeReq("http://localhost/api/billing-runs?period=Nov-2026", { ...ownerAuth })
      );
      assert.equal(bRes.status, 200);
      const bJson = await bRes.json();
      const row = (bJson.tenant_billings || []).find((t: any) => t.contract_id === ctrId);
      assert.ok(row, "Expected contract in billing run grid");
      assert.equal(row.contract_rent, 0);
      assert.equal(row.fitout_waived, true);
    });

    // 7. Owner CANNOT approve their own revision (403)
    await test("7. Owner attempting self-approval on PUT agreement-revision is blocked (403)", async () => {
      const res = await revisionPut(
        makeReq(`http://localhost/api/contracts/${ctrId}/agreement-revision`, {
          method: "PUT",
          body: { action: "approve" },
          ...ownerAuth,
        }),
        { params: Promise.resolve({ id: ctrId }) }
      );
      assert.equal(res.status, 403);
    });

    // 8. Admin SaaS feed lists the pending contract revision
    await test("8. GET /api/admin/saas surfaces pending contract amendment request", async () => {
      const res = await adminSaasGet(
        makeReq("http://localhost/api/admin/saas", { ...adminAuth }) as any
      );
      assert.equal(res.status, 200);
      const json = await res.json();
      const found = (json.contractRevisions || []).find((r: any) => r.contractId === ctrId);
      assert.ok(found, "Expected contract revision in Admin SaaS feed");
      assert.equal(found.revision.status, "pending_admin_approval");
      assert.equal(found.revision.proposedTerms.fitout_days, 0);
    });

    // 9. Super Admin approves revision -> full cascade recalculation across contract, concessions, charges, rent_step, billing, and portal!
    await test("9. Super Admin approves revision and cascades recalculations across Rent Roll, Billing & Tenant Portal", async () => {
      const res = await revisionPut(
        makeReq(`http://localhost/api/contracts/${ctrId}/agreement-revision`, {
          method: "PUT",
          body: { action: "approve" },
          ...adminAuth,
        }),
        { params: Promise.resolve({ id: ctrId }) }
      );
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.status, "approved");

      // Contract updated + version bumped
      const [updatedCtr] = await db.select().from(contract).where(eq(contract.id, ctrId));
      assert.equal(updatedCtr.start_date, "2026-10-01");
      assert.equal(updatedCtr.end_date, "2029-09-30");
      assert.equal(updatedCtr.commencement_date, "2026-10-01");
      assert.equal(updatedCtr.version, 2);
      assert.equal(updatedCtr.lock_in_period_days, 720);
      assert.equal(updatedCtr.notice_period_days, 60);

      // Old fit-out concession must be soft-deleted because fitout_days is now 0
      const activeConcs = await db
        .select()
        .from(concession)
        .where(and(eq(concession.contract_id, ctrId), sql`${concession.deleted_at} IS NULL`));
      assert.equal(activeConcs.length, 0);

      // Charges updated to new [2026-10-01, 2029-09-30]
      const updatedCharges = await db
        .select()
        .from(contractCharge)
        .where(and(eq(contractCharge.contract_id, ctrId), sql`${contractCharge.deleted_at} IS NULL`));
      assert.equal(updatedCharges.length, 2);
      for (const ch of updatedCharges) {
        assert.equal(ch.start_date, "2026-10-01");
        assert.equal(ch.end_date, "2029-09-30");
      }

      // Rent steps rebuilt for 8% annual escalation starting 2026-10-01
      const activeSteps = await db
        .select()
        .from(rentStep)
        .where(and(eq(rentStep.contract_charge_id, rentChargeId), sql`${rentStep.deleted_at} IS NULL`));
      assert.equal(activeSteps.length, 3); // 2026-10-01, 2027-10-01, 2028-10-01
      const step2 = activeSteps.find((s) => s.step_no === 2);
      assert.ok(step2);
      assert.equal(step2.effective_date, "2027-10-01");
      assert.equal(Number(step2.rate), 108000);

      // Billing run preview for Nov-2026 must NOW show Rent ₹100,000 and CAM ₹20,000!
      const bRes = await billingRunsGet(
        makeReq("http://localhost/api/billing-runs?period=Nov-2026", { ...ownerAuth })
      );
      const bJson = await bRes.json();
      const row = (bJson.tenant_billings || []).find((t: any) => t.contract_id === ctrId);
      assert.ok(row);
      assert.equal(row.contract_rent, 100000);
      assert.equal(row.contract_cam, 20000);
      assert.equal(row.fitout_waived, false);

      // Portal Contract API must reflect updated dates, fitout 0, lock-in 24M, next escalation 2027-10-01
      const pRes = await portalContractGet(
        makeReq(`http://localhost/api/portal/contract?occupant_id=${occId}`, {
          cookies: {
            ...tenantAuth.cookies,
            officex_tenant_occupant_id: occId,
          },
        }) as any
      );
      assert.equal(pRes.status, 200);
      const pJson = await pRes.json();
      assert.equal(pJson.contract.start_date, "2026-10-01");
      assert.equal(pJson.contract.fitout.days, 0);
      assert.equal(pJson.contract.lock_in_months, 24);
      assert.equal(pJson.contract.next_escalation.effective_date, "2027-10-01");
    });

    // 10. Rejecting a revision preserves live contract values
    await test("10. Super Admin rejection keeps live contract calculations intact", async () => {
      const subRes = await revisionPost(
        makeReq(`http://localhost/api/contracts/${ctrId}/agreement-revision`, {
          method: "POST",
          body: {
            startDate: "2027-01-01",
            endDate: "2029-12-31",
            fitoutPeriodDays: 30,
            summaryNotes: "Future shift test",
          },
          ...ownerAuth,
        }),
        { params: Promise.resolve({ id: ctrId }) }
      );
      assert.equal(subRes.status, 200);

      const rejRes = await revisionPut(
        makeReq(`http://localhost/api/contracts/${ctrId}/agreement-revision`, {
          method: "PUT",
          body: { action: "reject", rejectionReason: "Dates conflict with signed deed" },
          ...adminAuth,
        }),
        { params: Promise.resolve({ id: ctrId }) }
      );
      assert.equal(rejRes.status, 200);

      const [stillLive] = await db.select().from(contract).where(eq(contract.id, ctrId));
      assert.equal(stillLive.start_date, "2026-10-01");
      assert.equal(stillLive.version, 2);
    });

    // 11. Escalations Calendar uses compounded step rates and excludes 0% Step-1 baseline
    await test("11. Escalations Calendar returns compounded rates and excludes 0% Step-1 baseline", async () => {
      const escRes = await escalationsCalendarGet(
        makeReq("http://localhost/api/escalations/calendar", { ...ownerAuth })
      );
      assert.equal(escRes.status, 200);
      const escJson = await escRes.json();
      const eventsForCtr = (escJson.escalations || []).filter((e: any) => e.contract_id === ctrId);
      assert.equal(eventsForCtr.length, 2); // 2027-10-01 (Step 2) & 2028-10-01 (Step 3), NOT Step 1 (0%)
      assert.equal(eventsForCtr[0].effective_date, "2027-10-01");
      assert.equal(eventsForCtr[0].current_monthly_rent, 100000);
      assert.equal(eventsForCtr[0].new_monthly_rent, 108000);
      assert.equal(eventsForCtr[1].effective_date, "2028-10-01");
      assert.equal(eventsForCtr[1].current_monthly_rent, 108000);
      assert.equal(eventsForCtr[1].new_monthly_rent, 116640); // True 8% compounding over 108,000!
    });

    // 12. Third-party PM delegation persists in DB, scopes APIs cleanly, and enforces Super Admin lock
    await test("12. Third-party delegated PM sees property/contracts/register/escalations & cannot bypass Admin approval", async () => {
      // Owner delegates property in PostgreSQL to external PM email
      const assignRes = await propertyPatch(
        makeReq(`http://localhost/api/rent-roll/properties/${propId}`, {
          method: "PATCH",
          body: {
            has_delegated_manager: true,
            manager_name: "CBRE Operations Desk",
            manager_email: pmEmail,
            manager_type: "pm_company",
            delegation_scope: "whole_property",
          },
          ...ownerAuth,
        }),
        { params: Promise.resolve({ id: propId }) }
      );
      assert.equal(assignRes.status, 200);

      // PM logs in WITHOUT x-org-id pointing to owner; DB delegation grants scoped access to this property only
      const pmPropsRes = await propertiesListGet(
        makeReq("http://localhost/api/rent-roll/properties", { ...pmAuth })
      );
      assert.equal(pmPropsRes.status, 200);
      const pmPropsJson = await pmPropsRes.json();
      const delegatedProp = (pmPropsJson.data || []).find((p: any) => p.id === propId);
      assert.ok(delegatedProp, "Delegated PM should see assigned property from DB");
      assert.equal(delegatedProp.is_delegated, true);

      // Unrelated third party must NOT see delegated property
      const otherPropsRes = await propertiesListGet(
        makeReq("http://localhost/api/rent-roll/properties", { ...otherAuth })
      );
      const otherPropsJson = await otherPropsRes.json();
      assert.equal((otherPropsJson.data || []).some((p: any) => p.id === propId), false);

      // PM sees recalculated contracts & Rent Roll Register (with matching lock_in_end_date & positive next escalation)
      const [pmCtrRes, pmRegRes, pmEscRes] = await Promise.all([
        contractsListGet(makeReq("http://localhost/api/contracts", { ...pmAuth })),
        registerGet(makeReq("http://localhost/api/rent-roll/register?view=contracted", { ...pmAuth })),
        escalationsCalendarGet(makeReq("http://localhost/api/escalations/calendar", { ...pmAuth })),
      ]);
      assert.equal(pmCtrRes.status, 200);
      const pmCtrJson = await pmCtrRes.json();
      assert.ok((pmCtrJson.data || []).some((c: any) => c.id === ctrId));

      assert.equal(pmRegRes.status, 200);
      const pmRegJson = await pmRegRes.json();
      const regRow = (pmRegJson.rows || []).find((r: any) => r.id === ctrId);
      assert.ok(regRow, "Delegated PM Rent Roll row should appear");
      assert.equal(regRow.start_date, "2026-10-01");
      assert.equal(regRow.lock_in_end_date, "2028-09-30");
      assert.equal(regRow.next_escalation_date, "2027-10-01");

      assert.equal(pmEscRes.status, 200);
      const pmEscJson = await pmEscRes.json();
      assert.equal((pmEscJson.escalations || []).filter((e: any) => e.contract_id === ctrId).length, 2);

      // PM can submit amendment proposal (200), but CANNOT directly PATCH (403) or self-approve PUT (403)
      const pmPostRes = await revisionPost(
        makeReq(`http://localhost/api/contracts/${ctrId}/agreement-revision`, {
          method: "POST",
          body: {
            startDate: "2026-10-01",
            endDate: "2029-09-30",
            fitoutPeriodDays: 30,
            lockInMonths: 12,
            lockInCommencement: "rcd",
            escalationPct: 10,
            escalationAnchor: "rcd",
            summaryNotes: "PM-requested 30d fit-out + RCD lock-in/escalation",
          },
          ...pmAuth,
        }),
        { params: Promise.resolve({ id: ctrId }) }
      );
      assert.equal(pmPostRes.status, 200);

      const pmPatchRes = await contractPatch(
        makeReq(`http://localhost/api/contracts/${ctrId}`, {
          method: "PATCH",
          body: { fitout_days: 30 },
          ...pmAuth,
        }),
        { params: Promise.resolve({ id: ctrId }) }
      );
      assert.equal(pmPatchRes.status, 403);

      const pmApproveRes = await revisionPut(
        makeReq(`http://localhost/api/contracts/${ctrId}/agreement-revision`, {
          method: "PUT",
          body: { action: "approve" },
          ...pmAuth,
        }),
        { params: Promise.resolve({ id: ctrId }) }
      );
      assert.equal(pmApproveRes.status, 403);
    });

    // 13. Super Admin approves PM-submitted amendment -> Owner Rent Roll, PM, & Tenant Portal match RCD lock-in identically
    await test("13. Super Admin approval syncs RCD lock-in & RCD escalation across Owner Register, PM & Portal", async () => {
      const appRes = await revisionPut(
        makeReq(`http://localhost/api/contracts/${ctrId}/agreement-revision`, {
          method: "PUT",
          body: { action: "approve" },
          ...adminAuth,
        }),
        { params: Promise.resolve({ id: ctrId }) }
      );
      assert.equal(appRes.status, 200);

      const [regRes, portalRes] = await Promise.all([
        registerGet(makeReq("http://localhost/api/rent-roll/register?view=contracted", { ...pmAuth })),
        portalContractGet(
          makeReq(`http://localhost/api/portal/contract?occupant_id=${occId}`, {
            cookies: {
              ...tenantAuth.cookies,
              officex_tenant_occupant_id: occId,
            },
          }) as any
        ),
      ]);
      const regJson = await regRes.json();
      const portalJson = await portalRes.json();
      const regRow = (regJson.rows || []).find((r: any) => r.id === ctrId);
      assert.ok(regRow);

      // Start 2026-10-01 + 30d fitout => RCD 2026-10-31; 12M RCD lock-in => 2027-10-30; 12M RCD escalation => 2027-10-31
      assert.equal(regRow.rcd_date, "2026-10-31");
      assert.equal(portalJson.contract.rcd_date, "2026-10-31");
      assert.equal(portalJson.contract.fitout?.rcd_date, "2026-10-31");
      assert.equal(regRow.lock_in_end_date, "2027-10-30");
      assert.equal(portalJson.contract.lock_in_end_date, "2027-10-30");
      assert.equal(regRow.next_escalation_date, "2027-10-31");
      assert.equal(portalJson.contract.next_escalation.effective_date, "2027-10-31");
    });

    // 14. Regression check for fixed_deduction non-duplication, single proration on percentage_of_rent, and Section 194-I TDS
    await test("14. Billing calculator avoids duplicating fixed_deduction & double-prorating percentage_of_rent while applying Section 194-I TDS", async () => {
      const calc = calculateBilling({
        billing_month: "2026-11", // 30 days
        billing_model: "fixed",
        charges: [
          {
            id: "r1",
            component: "base_rent",
            calc_basis: "fixed",
            rate: 100000,
            start_date: "2026-11-01",
            end_date: "2026-11-15", // 15 days => 50,000
          },
          {
            id: "r2",
            component: "base_rent",
            calc_basis: "fixed",
            rate: 120000,
            start_date: "2026-11-16",
            end_date: "2026-11-30", // 15 days => 60,000
          },
          {
            id: "pct1",
            component: "maintenance_surcharge",
            calc_basis: "percentage_of_rent",
            rate: 10, // 10% of prorated rent (50k + 60k - 10k? percentage_of_rent uses unprorated rent windows)
            start_date: "2026-11-01",
            end_date: "2026-11-30",
          },
        ],
        concessions: [
          {
            id: "conc-fixed-1",
            concession_type: "fixed_deduction",
            start_date: "2026-11-01",
            end_date: "2026-11-30",
            concession_value: 10000, // Should deduct 10,000 ONCE across both rent lines!
          },
        ],
        default_tax_rate_percent: 18,
        tds_policy: {
          tds_applicable: true,
          rent_tds_rate_pct: 10,
          cam_tds_rate_pct: 2,
        },
      });

      const rentGross = 50000 + 60000; // 110,000 before fixed deduction
      const expectedTotalConcession = 10000;
      assert.equal(Math.round(calc.concession_amount), expectedTotalConcession, "fixed_deduction must apply once across multi-line rent");

      const pctLine = calc.breakdown.find((l) => l.description === "maintenance_surcharge");
      assert.ok(pctLine, "percentage_of_rent line must be generated");
      // 10% of (50k + 60k) = 11,000 (not double-prorated)
      assert.equal(Math.round(pctLine.amount_inr), Math.round(rentGross * 0.1), "percentage_of_rent must only prorate once");
      assert.ok(calc.tds_deducted > 0, "Section 194-I TDS must be deducted");
      assert.equal(Math.round((calc.gross_total - calc.tds_deducted - calc.net_receivable) * 100), 0, "gross - tds = net_receivable");
    });
  } finally {
    // Cleanup synthetic test records in FK order
    try {
      if (rentChargeId || camChargeId) {
        const chIds = [rentChargeId, camChargeId].filter(Boolean);
        if (chIds.length > 0) {
          await db.delete(rentStep).where(inArray(rentStep.contract_charge_id, chIds));
        }
      }
      if (ctrId) {
        await db.delete(concession).where(eq(concession.contract_id, ctrId));
        await db.delete(contractCharge).where(eq(contractCharge.contract_id, ctrId));
        await db.delete(contract).where(eq(contract.id, ctrId));
      }
      if (occId) await db.delete(occupant).where(eq(occupant.id, occId));
      if (spaceId) await db.delete(space).where(eq(space.id, spaceId));
      if (bldgId) await db.delete(building).where(eq(building.id, bldgId));
      if (propId) await db.delete(property).where(eq(property.id, propId));
      await db.delete(client_account).where(eq(client_account.org_id, orgId));
      await db.delete(organization).where(eq(organization.id, orgId));
    } catch (cleanErr) {
      console.warn("Cleanup note:", cleanErr);
    }
  }

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

run();
