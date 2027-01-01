import "dotenv/config";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { signSessionToken } from "@/lib/auth-server";
import { isAllInOneSuitePlan } from "@/lib/subscription/org-plan-resolver";
import { getVisitorEntitlements, getComplianceEntitlements } from "@/lib/vc-entitlements";
import { getPpmEntitlements } from "@/lib/ppm/ppm-entitlements";
import { getHelpdeskEntitlements } from "@/lib/helpdesk/helpdesk-entitlements";
import { GET as getSub } from "@/app/api/subscription/status/route";
import { GET as getPpmSub } from "@/app/api/ops/ppm/subscription/status/route";
import { GET as getPpmGrid } from "@/app/api/ops/ppm/route";
import { GET as getHelpdeskSub } from "@/app/api/ops/helpdesk/subscription/status/route";
import { GET as getVcSub } from "@/app/api/vc/subscription/status/route";
import { GET as getVcDash } from "@/app/api/vc/dashboard/route";

const EMAIL = "jiyapatel181224@gmail.com";

async function main() {
  // 1. Unit entitlement isolation assertions (suite vs single-module)
  assert.equal(isAllInOneSuitePlan("commercial-suite"), true);
  assert.equal(isAllInOneSuitePlan("OfficeX Commercial Suite"), true);
  assert.equal(isAllInOneSuitePlan("CAFM Enterprise Suite"), true);
  assert.equal(isAllInOneSuitePlan("Compliance Per-Property Enterprise"), false);
  assert.equal(isAllInOneSuitePlan("Visitor Speed-Gate Pro"), false);
  assert.equal(isAllInOneSuitePlan("none"), false);

  assert.equal(getVisitorEntitlements("commercial-suite").tier, "cafm");
  assert.equal(getComplianceEntitlements("commercial-suite").tier, "cafm");
  assert.equal(getPpmEntitlements("commercial-suite").tier, "cafm");
  assert.equal(getHelpdeskEntitlements("commercial-suite").tier, "cafm");

  // Compliance-only enterprise plan must NOT unlock Visitor or PPM
  assert.equal(getVisitorEntitlements("Compliance Per-Property Enterprise").tier, "none");
  assert.equal(getPpmEntitlements("Compliance Per-Property Enterprise").tier, "none");

  const token = signSessionToken({ email: EMAIL, roleKey: "owner", isSuperAdmin: false });
  const makeReq = (path: string) =>
    new NextRequest(`http://localhost:3000${path}`, {
      method: "GET",
      headers: {
        cookie: `officex_session_token=${token}; officex_user_email=${encodeURIComponent(EMAIL)}`,
      },
    });

  // 2. Live DB check across all module subscription & console endpoints
  const [rGlobal, rPpmSub, rPpmGrid, rHdSub, rVcSub, rVcDash] = await Promise.all([
    getSub(makeReq(`/api/subscription/status?email=${encodeURIComponent(EMAIL)}`)).then(async (r) => ({
      status: r.status,
      json: await r.json(),
    })),
    getPpmSub(makeReq("/api/ops/ppm/subscription/status")).then(async (r) => ({
      status: r.status,
      json: await r.json(),
    })),
    getPpmGrid(makeReq("/api/ops/ppm?propertyId=ALL")).then(async (r) => ({
      status: r.status,
      json: await r.json(),
    })),
    getHelpdeskSub(makeReq("/api/ops/helpdesk/subscription/status")).then(async (r) => ({
      status: r.status,
      json: await r.json(),
    })),
    getVcSub(makeReq("/api/vc/subscription/status")).then(async (r) => ({
      status: r.status,
      json: await r.json(),
    })),
    getVcDash(makeReq("/api/vc/dashboard")).then(async (r) => ({
      status: r.status,
      json: await r.json(),
    })),
  ]);

  assert.equal(rGlobal.status, 200);
  assert.equal(rGlobal.json.subscribed, true);

  assert.equal(rPpmSub.status, 200);
  assert.equal(rPpmSub.json.subscribed, true, `PPM status must be subscribed: ${JSON.stringify(rPpmSub.json)}`);
  assert.equal(rPpmSub.json.ppmEntitlements?.tier, "cafm");
  assert.equal(rPpmSub.json.unlimited, true);

  assert.equal(rPpmGrid.status, 200, `PPM schedule API must return 200 (not 402): ${JSON.stringify(rPpmGrid.json)}`);

  assert.equal(rHdSub.status, 200);
  assert.equal(rHdSub.json.subscribed, true, `Helpdesk status must be subscribed: ${JSON.stringify(rHdSub.json)}`);
  assert.equal(rHdSub.json.helpdeskEntitlements?.tier, "cafm");

  assert.equal(rVcSub.status, 200);
  assert.equal(rVcSub.json.subscribed, true, `VC status must be subscribed: ${JSON.stringify(rVcSub.json)}`);
  assert.equal(rVcSub.json.visitorSubscribed, true);
  assert.equal(rVcSub.json.complianceSubscribed, true);

  assert.equal(rVcDash.status, 200);
  assert.equal(rVcDash.json.data?.entitlements?.visitor?.tier, "cafm");
  assert.equal(rVcDash.json.data?.entitlements?.compliance?.tier, "cafm");

  console.log("ALL UNIFIED SUBSCRIPTION CHECKS PASSED:", {
    globalPlan: rGlobal.json.plan_name,
    ppm: { subscribed: rPpmSub.json.subscribed, plan: rPpmSub.json.planName, gridStatus: rPpmGrid.status },
    helpdesk: { subscribed: rHdSub.json.subscribed, plan: rHdSub.json.planName },
    vc: { subscribed: rVcSub.json.subscribed, visitor: rVcSub.json.visitorSubscribed, compliance: rVcSub.json.complianceSubscribed },
  });
  process.exit(0);
}

main().catch((err) => {
  console.error("SUITE SUBSCRIPTION CHECK FAILED:", err);
  process.exit(1);
});
