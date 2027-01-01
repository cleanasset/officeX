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
const CDP_PORT = 9235;
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const RUN_ID = `ppmui_${Date.now()}`;
const EMAIL = `${RUN_ID}@qa-ppm.test`;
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
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      } else if (msg.method) {
        this.events.push({ method: msg.method, params: msg.params });
      }
    });
  }
  send(method: string, params: Record<string, any> = {}): Promise<any> {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  drainEvents(method: string) {
    const matched = this.events.filter((e) => e.method === method);
    this.events = this.events.filter((e) => e.method !== method);
    return matched;
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const userDataDir = path.join(process.cwd(), "scratch", `.edge_tmp_${RUN_ID}`);
  let edgeProc: ReturnType<typeof spawn> | null = null;
  let cdp: CdpClient | null = null;

  try {
    const clientId = getDeterministicClientAccountId(EMAIL);
    await ensureTenantOrgRecord(ORG_ID, clientId, EMAIL);
    await pool.query(
      `INSERT INTO users (id, email, password_hash, full_name, role) VALUES ($1, $2, '$2b$10$qaDummyHashPlaceholder00000000000000000000000000000', 'PPM UI Owner', 'owner') ON CONFLICT (id) DO NOTHING`,
      [USER_ID, EMAIL]
    );
    await pool.query(
      `INSERT INTO entitlements (org_id, product_code, edition, status, valid_until, addons) VALUES ($1, 'PPM', 'standalone', 'active', NOW() + interval '30 days', '[]'::jsonb)`,
      [ORG_ID]
    );
    await pool.query(
      `INSERT INTO property (id, org_id, client_account_id, property_code, property_name, property_type, city, address, total_leasable_area_sqft) VALUES ($1, $2, $3, 'PUI1', 'Prism Test Campus', 'office', 'Mumbai', 'BKC', 50000)`,
      [PROP_ID, ORG_ID, clientId]
    );

    const tokenCookie = signSessionToken({ email: EMAIL, roleKey: "owner", isSuperAdmin: false });
    const regAsset = await fetch(`${BASE}/api/ops/assets`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: BASE,
        cookie: `officex_session_token=${encodeURIComponent(tokenCookie)}; officex_org_id=${ORG_ID}`,
      },
      body: JSON.stringify({
        propertyId: PROP_ID,
        name: "Live QA Chiller #9",
        category: "HVAC",
        frequency: "monthly",
        vendorName: "Daikin Service QA",
      }),
    });
    check("Seeded live PPM asset via API", regAsset.status === 200);

    edgeProc = spawn(
      EDGE_PATH,
      [
        `--remote-debugging-port=${CDP_PORT}`,
        `--user-data-dir=${userDataDir}`,
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "about:blank",
      ],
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
      await new Promise((r) => setTimeout(r, 2300));
      const evalRes = await cdp!.send("Runtime.evaluate", {
        expression: `document.body?.innerText || ""`,
        returnByValue: true,
      });
      const text = String(evalRes?.result?.value || "");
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

    await navigateAndCheck("/ops", ["FM Command Centre", "Prism Test Campus"], ["Rajesh Kumar", "38m", "Chiller Bank 1", "Devasya Gold"]);
    await navigateAndCheck("/ops/assets", ["Digital Asset Register", "Live QA Chiller #9", "Prism Test Campus"], ["Devasya Gold"]);
    await navigateAndCheck("/ops/ppm", ["52-Week PPM Preventive Maintenance Schedule", "Live QA Chiller #9", "Prism Test Campus"], ["Devasya Gold"]);
    await navigateAndCheck("/operate/ppm", ["52-Week PPM"], ["34 Active Scheduled Maintenance Tickets"]);
    await navigateAndCheck("/operate/pricing?mode=standalone&module=ppm", ["52-Week PPM & Asset QR", "Buildings Licensed"], []);

    console.log(`\n=== PPM BROWSER UI SUMMARY: ${passed} passed, ${failed} failed ===`);
  } finally {
    if (cdp) cdp.close();
    if (edgeProc) {
      try { edgeProc.kill("SIGKILL"); } catch {}
      await new Promise((r) => setTimeout(r, 800));
    }
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    try {
      await pool.query(`DELETE FROM alert_notifications WHERE org_id = $1`, [ORG_ID]).catch(() => {});
      await pool.query(`DELETE FROM ppm_schedules WHERE org_id = $1`, [ORG_ID]).catch(() => {});
      await pool.query(`DELETE FROM ppm_assets WHERE org_id = $1`, [ORG_ID]).catch(() => {});
      await pool.query(`DELETE FROM entitlements WHERE org_id = $1`, [ORG_ID]).catch(() => {});
      await pool.query(`DELETE FROM vc_subscriptions WHERE org_id = $1`, [ORG_ID]).catch(() => {});
      await pool.query(`DELETE FROM vc_settings WHERE org_id = $1`, [ORG_ID]).catch(() => {});
      await pool.query(`DELETE FROM property WHERE org_id = $1`, [ORG_ID]).catch(() => {});
      await pool.query(`DELETE FROM client_account WHERE org_id = $1`, [ORG_ID]).catch(() => {});
      await pool.query(`DELETE FROM organizations WHERE id = $1`, [ORG_ID]).catch(() => {});
      await pool.query(`DELETE FROM organization WHERE id = $1`, [ORG_ID]).catch(() => {});
      await pool.query(`DELETE FROM users WHERE id = $1`, [USER_ID]).catch(() => {});
      await pool.query(`DELETE FROM audit_logs WHERE action LIKE $1`, [`%${ORG_ID}%`]).catch(() => {});
    } catch {}
    await pool.end();
  }
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
