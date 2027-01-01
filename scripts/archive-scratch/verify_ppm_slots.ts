import "dotenv/config";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { signSessionToken } from "@/lib/auth-server";
import { assertPpmPropertySlotAllowed } from "@/lib/ppm/ppm-engine";
import { GET as getCoreCtx } from "@/app/api/ops/core-context/route";
import { GET as getPpm } from "@/app/api/ops/ppm/route";
import { GET as getAssets } from "@/app/api/ops/assets/route";

const EMAIL = "jiyapatel181224@gmail.com";

async function main() {
  const token = signSessionToken({ email: EMAIL, roleKey: "owner", isSuperAdmin: false });
  const makeReq = (path: string) =>
    new NextRequest(`http://localhost:3000${path}`, {
      method: "GET",
      headers: {
        cookie: `officex_session_token=${token}; officex_user_email=${encodeURIComponent(EMAIL)}`,
      },
    });

  const ctxRes = await getCoreCtx(makeReq("/api/ops/core-context?module=ppm"));
  assert.equal(ctxRes.status, 200);
  const ctxJson = await ctxRes.json();
  const props: Array<{ id: string; propertyName: string }> = ctxJson.data?.properties || [];
  assert.equal(ctxJson.data?.ppmQuota?.unlimited, true, "Commercial Suite should have unlimited building slots");
  assert.ok(props.length >= 3, "Expected all 3 owned properties visible in Commercial Suite");

  for (const p of props) {
    const slotErr = await assertPpmPropertySlotAllowed(
      ctxJson.data?.properties?.[0] ? "8970e102-5e4d-4233-a1c8-897d2a907544" : "",
      p.id,
      false,
      EMAIL
    );
    assert.equal(slotErr, null, `Commercial Suite should allow building ${p.propertyName}`);
  }

  const [ppmRes, assetsRes] = await Promise.all([
    getPpm(makeReq("/api/ops/ppm?propertyId=ALL")),
    getAssets(makeReq("/api/ops/assets?propertyId=ALL")),
  ]);
  assert.equal(ppmRes.status, 200);
  assert.equal(assetsRes.status, 200);

  console.log("PPM SLOT & SUITE CHECK PASSED:", {
    propertiesCount: props.length,
    unlimited: ctxJson.data?.ppmQuota?.unlimited,
    ppmGridStatus: ppmRes.status,
    assetsStatus: assetsRes.status,
  });
  process.exit(0);
}

main().catch((err) => {
  console.error("PPM SLOT CHECK FAILED:", err);
  process.exit(1);
});
