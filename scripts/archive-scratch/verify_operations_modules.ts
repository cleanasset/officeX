import "dotenv/config";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { signSessionToken } from "@/lib/auth-server";
import { GET as getCoreCtx } from "@/app/api/ops/core-context/route";
import { GET as getTickets } from "@/app/api/tickets/route";
import { GET as getRooms } from "@/app/api/ops/helpdesk/rooms/route";
import { GET as getPpm } from "@/app/api/ops/ppm/route";
import { GET as getAssets } from "@/app/api/ops/assets/route";
import { GET as getMeters } from "@/app/api/meters/route";
import { GET as getCamPools } from "@/app/api/cam-pools/route";
import { GET as getDisputes } from "@/app/api/collections/dispute/route";
import { GET as getVcDash } from "@/app/api/vc/dashboard/route";
import { GET as getExceptions } from "@/app/api/exceptions/route";

const EMAIL = "jiyapatel181224@gmail.com";

async function main() {
  const token = signSessionToken({ email: EMAIL, roleKey: "owner", isSuperAdmin: false });
  const call = async (name: string, handler: (req: any) => Promise<Response>, path: string) => {
    const req = new NextRequest(`http://localhost:3000${path}`, {
      method: "GET",
      headers: { cookie: `officex_session_token=${token}; officex_user_email=${encodeURIComponent(EMAIL)}` },
    });
    const res = await handler(req);
    assert.equal(res.status, 200, `${name} returned HTTP ${res.status}`);
    return name;
  };

  const results = await Promise.all([
    call("core-context-ppm", getCoreCtx, "/api/ops/core-context?module=ppm"),
    call("core-context-helpdesk", getCoreCtx, "/api/ops/core-context?module=helpdesk"),
    call("tickets", getTickets, "/api/tickets"),
    call("helpdesk-rooms", getRooms, "/api/ops/helpdesk/rooms"),
    call("ppm-grid", getPpm, "/api/ops/ppm?propertyId=ALL"),
    call("ppm-assets", getAssets, "/api/ops/assets?propertyId=ALL"),
    call("meters", getMeters, "/api/meters"),
    call("cam-pools", getCamPools, "/api/cam-pools"),
    call("disputes", getDisputes, "/api/collections/dispute"),
    call("vc-compliance-dash", getVcDash, "/api/vc/dashboard"),
    call("exceptions", getExceptions, "/api/exceptions"),
  ]);

  console.log("ALL OPERATIONS APIs RETURNED 200:", results);
  process.exit(0);
}

main().catch((err) => {
  console.error("OPERATIONS API CHECK FAILED:", err);
  process.exit(1);
});
