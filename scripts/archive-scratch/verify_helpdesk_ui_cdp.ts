import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { signSessionToken } from "../src/lib/auth-server";
import {
  ensureTenantOrgRecord,
  getDeterministicClientAccountId,
  getDeterministicOrgId,
  getDeterministicUserId,
} from "../src/lib/rent-roll/ensure-org";

const BASE = process.env.VERIFY_BASE_URL || "http://127.0.0.1:3099";
const CDP_PORT = 9236;
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const RUN_ID = `hdui_${Date.now()}`;
const EMAIL = `${RUN_ID}@qa-hd.test`;
const ORG_ID = getDeterministicOrgId(EMAIL);
const USER_ID = getDeterministicUserId(EMAIL);
const PROP_ID = crypto.randomUUID();

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) {
    passed++;
    console.log(`  [PASS] ${name}${detail ? ` (${detail})` : ""}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${name} -> ${detail || "failed"}`);
  }
}

class CdpClient {
  private ws: WebSocket;
  private id = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();
  private events: Array<{ method: string; params: any }> = [];

  constructor(wsUrl: string) {
    this.ws = new WebSocket(wsUrl);
  }
  async connect() {
    await new Promise<void>((res, rej) => {
      this.ws.addEventListener("open", () => res());
      this.ws.addEventListener("error", (e) => rej(e));
    });
    this.ws.addEventListener("message", (msg) => {
      const data = JSON.parse(String(msg.data));
      if (data.id && this.pending.has(data.id)) {
        const p = this.pending.get(data.id)!;
        this.pending.delete(data.id);
        if (data.error) p.reject(new Error(data.error.message));
        else p.resolve(data.result);
      } else if (data.method) {
        this.events.push({ method: data.method, params: data.params });
      }
    });
  }
  send(method: string, params: Record<string, any> = {}) {
    const reqId = ++this.id;
    return new Promise<any>((resolve, reject) => {
      this.pending.set(reqId, { resolve, reject });
      this.ws.send(JSON.stringify({ id: reqId, method, params }));
    });
  }
  drainEvents(method: string) {
    const out = this.events.filter((e) => e.method === method);
    this.events = this.events.filter((e) => e.method !== method);
    return out;
  }
  close() {
    this.ws.close();
  }
}

async function main() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  const userDataDir = path.join(process.cwd(), `.edge_tmp_hdui_${Date.now()}`);
  let edgeProc: ReturnType<typeof spawn> | null = null;
  let cdp: CdpClient | null = null;

  try {
    await ensureTenantOrgRecord(ORG_ID, undefined, EMAIL);
    await pool.query(
      `INSERT INTO users (id, email, password_hash, full_name) VALUES ($1, $2, 'qa_test_hash_only', 'QA Helpdesk UI') ON CONFLICT DO NOTHING`,
      [USER_ID, EMAIL]
    );
    await pool.query(
      `INSERT INTO organization_memberships (organization_id, user_id, role, status) VALUES ($1, $2, 'owner', 'active') ON CONFLICT DO NOTHING`,
      [ORG_ID, USER_ID]
    );
    await pool.query(
      `INSERT INTO property (id, org_id, client_account_id, property_code, property_name, property_type, city, total_leasable_area_sqft)
       VALUES ($1, $2, $3, 'PRISMHD', 'Prism Helpdesk Plaza', 'office', 'Pune', '20000.00') ON CONFLICT DO NOTHING`,
      [PROP_ID, ORG_ID, getDeterministicClientAccountId(EMAIL)]
    );
    await pool.query(
      `INSERT INTO vc_subscriptions (org_id, org_name, plan_name, billing_cycle, amount, currency, status, starts_at, ends_at)
       VALUES ($1, 'QA HD UI', 'Tenant Helpdesk & Rooms (1 Building)', 'monthly', '3499.00', 'INR', 'active', NOW(), NOW() + interval '30 days')`,
      [ORG_ID]
    );

    const tokenCookie = signSessionToken({ email: EMAIL, roleKey: "owner", isSuperAdmin: false });
    const headers = {
      Origin: BASE,
      "Content-Type": "application/json",
      Cookie: `officex_session_token=${encodeURIComponent(tokenCookie)}; officex_org_id=${ORG_ID}`,
    };

    const tRes = await fetch(`${BASE}/api/tickets`, {
      method: "POST",
      headers,
      body: JSON.stringify({ corePropertyId: PROP_ID, title: "Live QA AC Fault", category: "HVAC", priority: "Critical" }),
    });
    const rRes = await fetch(`${BASE}/api/ops/helpdesk/rooms`, {
      method: "POST",
      headers,
      body: JSON.stringify({ action: "create_room", corePropertyId: PROP_ID, roomName: "Summit Boardroom QA", capacity: 16 }),
    });
    const qRes = await fetch(`${BASE}/api/ops/helpdesk/qr-zones`, {
      method: "POST",
      headers,
      body: JSON.stringify({ corePropertyId: PROP_ID, floorOrZone: "Lobby", zoneName: "Lobby Desk Zone QA", defaultCategory: "HVAC" }),
    });
    const qJson = await qRes.json();
    const qrToken = qJson?.zone?.qrToken;
    check("Seeded live ticket, room & QR zone via API", tRes.status === 201 && rRes.status === 201 && qRes.status === 201 && Boolean(qrToken));

    edgeProc = spawn(
      EDGE_PATH,
      [`--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${userDataDir}`, "--headless=new", "--no-sandbox", "--disable-gpu", "about:blank"],
      { stdio: "ignore" }
    );

    let wsUrl = "";
    for (let i = 0; i < 20; i++) {
      try {
        const tabs = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
        const page = tabs.find((t: any) => t.type === "page");
        if (page?.webSocketDebuggerUrl) {
          wsUrl = page.webSocketDebuggerUrl;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 300));
    }
    if (!wsUrl) throw new Error("Edge CDP failed to open");

    cdp = new CdpClient(wsUrl);
    await cdp.connect();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");

    await cdp.send("Network.setCookie", {
      name: "officex_session_token",
      value: encodeURIComponent(tokenCookie),
      domain: "127.0.0.1",
      path: "/",
      httpOnly: true,
    });
    await cdp.send("Network.setCookie", {
      name: "officex_org_id",
      value: ORG_ID,
      domain: "127.0.0.1",
      path: "/",
    });

    const navigateAndCheck = async (urlPath: string, expected: string[], forbidden: string[] = []) => {
      cdp!.drainEvents("Network.responseReceived");
      cdp!.drainEvents("Runtime.exceptionThrown");
      await cdp!.send("Page.navigate", { url: `${BASE}${urlPath}` });
      let text = "";
      for (let i = 0; i < 16; i++) {
        await new Promise((r) => setTimeout(r, 350));
        const evalRes = await cdp!.send("Runtime.evaluate", { expression: `document.body?.innerText || ""`, returnByValue: true });
        text = String(evalRes?.result?.value || "");
        if (expected.every((s) => text.toLowerCase().includes(s.toLowerCase()))) break;
      }
      const ex = cdp!.drainEvents("Runtime.exceptionThrown");
      const r500 = cdp!.drainEvents("Network.responseReceived").filter((e) => (e.params?.response?.status || 0) >= 500);
      for (const s of expected) {
        check(`${urlPath} renders "${s}"`, text.toLowerCase().includes(s.toLowerCase()), `len=${text.length}`);
      }
      for (const f of forbidden) {
        check(`${urlPath} does NOT show dummy "${f}"`, !text.toLowerCase().includes(f.toLowerCase()));
      }
      check(`${urlPath} zero JS exceptions & HTTP 500s`, ex.length === 0 && r500.length === 0, `ex=${ex.length},500=${r500.length}`);
    };

    await navigateAndCheck("/ops/helpdesk", ["Helpdesk Command Centre", "Live QA AC Fault", "Prism Helpdesk Plaza"], ["Rajesh Kumar"]);
    await navigateAndCheck("/ops/sla", ["Live Helpdesk SLA Analytics", "Category SLA Adherence"], ["94.2%", "91.5%", "₹5,000"]);
    await navigateAndCheck("/ops/rooms", ["Meeting Rooms & Common Amenities", "Summit Boardroom QA"], []);
    await navigateAndCheck(`/ticket/${encodeURIComponent(qrToken)}`, ["Lobby Desk Zone QA", "Prism Helpdesk Plaza"], []);
    await navigateAndCheck("/operate/pricing?mode=standalone&module=helpdesk", ["Tenant Helpdesk & Rooms", "Buildings Licensed"], []);

    console.log(`\n=== HELPDESK BROWSER UI SUMMARY: ${passed} passed, ${failed} failed ===`);
  } finally {
    if (cdp) cdp.close();
    if (edgeProc) {
      try { edgeProc.kill("SIGKILL"); } catch {}
      await new Promise((r) => setTimeout(r, 800));
    }
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    await pool.query(`DELETE FROM alert_notifications WHERE org_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM tenant_broadcasts WHERE org_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM amenity_bookings WHERE org_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM amenity_rooms WHERE org_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM helpdesk_qr_zones WHERE org_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM helpdesk_ticket_events WHERE org_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM helpdesk_tickets WHERE org_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM entitlements WHERE org_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM vc_subscriptions WHERE org_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM organization_memberships WHERE organization_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM property WHERE org_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM client_account WHERE org_id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM organizations WHERE id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM organization WHERE id = $1`, [ORG_ID]).catch(() => {});
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER_ID]).catch(() => {});
    await pool.query(`DELETE FROM audit_logs WHERE action LIKE $1`, [`%${ORG_ID}%`]).catch(() => {});
    await pool.end();
    if (failed > 0) process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
