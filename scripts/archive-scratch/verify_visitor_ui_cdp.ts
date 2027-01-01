import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { signSessionToken } from "../src/lib/auth-server";
import { ensureTenantOrgRecord, getDeterministicClientAccountId, getDeterministicOrgId, getDeterministicUserId } from "../src/lib/rent-roll/ensure-org";

const BASE = "http://127.0.0.1:3000";
const CDP_PORT = 9231;
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const RUN_ID = `vcui_${Date.now()}`;
const EMAIL = `${RUN_ID}@qa-visitor.test`;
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
    console.error(`  [FAIL] ${name} -> ${detail || "assertion failed"}`);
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
    await new Promise<void>((resolve, reject) => {
      this.ws.addEventListener("open", () => resolve());
      this.ws.addEventListener("error", (e) => reject(e));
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
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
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
    // 0. Clean any leftover vqa_* test orgs (from prior failed cleanup on alert_notifications)
    const staleOrgs = await pool.query(`SELECT id FROM organizations WHERE slug LIKE 'vqa_%'`);
    for (const r of staleOrgs.rows) {
      const oid = r.id;
      await pool.query(`DELETE FROM alert_notifications WHERE org_id = $1`, [oid]).catch(() => {});
      await pool.query(`DELETE FROM vc_access_events WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id = $1)`, [oid]).catch(() => {});
      await pool.query(`DELETE FROM vc_approvals WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id = $1)`, [oid]).catch(() => {});
      await pool.query(`DELETE FROM vc_vehicles WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id = $1)`, [oid]).catch(() => {});
      await pool.query(`DELETE FROM vc_access_passes WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id = $1)`, [oid]).catch(() => {});
      await pool.query(`DELETE FROM vc_visits WHERE org_id = $1`, [oid]).catch(() => {});
      await pool.query(`DELETE FROM vc_visitors WHERE org_id = $1`, [oid]).catch(() => {});
      await pool.query(`DELETE FROM vc_watchlist WHERE org_id = $1`, [oid]).catch(() => {});
      await pool.query(`DELETE FROM vc_settings WHERE org_id = $1`, [oid]).catch(() => {});
      await pool.query(`DELETE FROM vc_subscriptions WHERE org_id = $1`, [oid]).catch(() => {});
      await pool.query(`DELETE FROM property WHERE org_id = $1`, [oid]).catch(() => {});
      await pool.query(`DELETE FROM organization_memberships WHERE organization_id = $1`, [oid]).catch(() => {});
      await pool.query(`DELETE FROM client_account WHERE org_id = $1`, [oid]).catch(() => {});
      await pool.query(`DELETE FROM organizations WHERE id = $1`, [oid]).catch(() => {});
      await pool.query(`DELETE FROM organization WHERE id = $1`, [oid]).catch(() => {});
    }
    await pool.query(`DELETE FROM users WHERE email LIKE 'vqa_%@qa-visitor.test'`).catch(() => {});

    // 1. Seed fresh browser QA org + property + 1 pre-registered pass
    const clientId = getDeterministicClientAccountId(EMAIL);
    await ensureTenantOrgRecord(ORG_ID, clientId, EMAIL);
    await pool.query(
      `INSERT INTO users (id, email, password_hash, full_name, role) VALUES ($1, $2, '$2b$10$qaDummyHashPlaceholder00000000000000000000000000000', 'Browser QA Owner', 'owner') ON CONFLICT (id) DO NOTHING`,
      [USER_ID, EMAIL]
    );
    await pool.query(
      `INSERT INTO vc_subscriptions (org_id, org_name, plan_name, status, amount, ends_at) VALUES ($1, $2, 'Speed-Gate Pro (1 building)', 'active', 2999, NOW() + interval '30 days')`,
      [ORG_ID, `${RUN_ID} Org`]
    );
    await pool.query(
      `INSERT INTO property (id, org_id, client_account_id, property_code, property_name, property_type, city, address, total_leasable_area_sqft) VALUES ($1, $2, $3, 'BQA1', 'Horizon Browser Tower', 'office', 'Mumbai', 'BKC', 10000)`,
      [PROP_ID, ORG_ID, clientId]
    );
    await pool.query(
      `INSERT INTO vc_settings (org_id, approval_rules) VALUES ($1, $2::jsonb) ON CONFLICT (org_id) DO UPDATE SET approval_rules = EXCLUDED.approval_rules`,
      [ORG_ID, JSON.stringify({ visitor_property_ids: [PROP_ID], visitor_licensed_building_count: 1 })]
    );

    const tokenCookieVal = signSessionToken({ email: EMAIL, roleKey: "owner", isSuperAdmin: false });
    const regRes = await fetch(`${BASE}/api/vc/visitors`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: BASE,
        cookie: `officex_session_token=${encodeURIComponent(tokenCookieVal)}; officex_org_id=${ORG_ID}`,
      },
      body: JSON.stringify({
        name: "Aarav Guest UI",
        company: "Zenith Tech",
        mobile: "9819001122",
        email: "aarav.private@zenith.example",
        hostName: "Browser QA Owner",
        propertyId: PROP_ID,
        propertyName: "Horizon Browser Tower",
        visitStart: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
        visitEnd: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
      }),
    });
    const regJson = await regRes.json();
    const passToken = regJson?.data?.qrToken;
    const passNumber = regJson?.data?.passNumber;
    check("Seeded browser test visitor pass", Boolean(passToken && passNumber), `${passNumber}`);

    // 2. Launch headless Edge with CDP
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
        const listRes = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
        const tabs = await listRes.json();
        const pageTab = tabs.find((t: any) => t.type === "page");
        if (pageTab?.webSocketDebuggerUrl) {
          wsUrl = pageTab.webSocketDebuggerUrl;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 300));
    }
    if (!wsUrl) throw new Error("Failed to connect to Edge CDP");

    cdp = new CdpClient(wsUrl);
    await cdp.connect();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");

    const navigateAndCheck = async (urlPath: string, expectedTexts: string[], forbiddenTexts: string[] = []) => {
      cdp!.drainEvents("Network.responseReceived");
      cdp!.drainEvents("Runtime.exceptionThrown");
      await cdp!.send("Page.navigate", { url: `${BASE}${urlPath}` });
      await new Promise((r) => setTimeout(r, 2200));
      const evalRes = await cdp!.send("Runtime.evaluate", {
        expression: `JSON.stringify({ text: document.body?.innerText || "", svgCount: document.querySelectorAll("svg").length, imgCount: document.querySelectorAll("img").length })`,
        returnByValue: true,
      });
      const parsed = JSON.parse(evalRes?.result?.value || "{}");
      const text: string = parsed.text || "";
      const exceptions = cdp!.drainEvents("Runtime.exceptionThrown");
      const responses = cdp!.drainEvents("Network.responseReceived").map((e) => ({
        url: e.params?.response?.url,
        status: e.params?.response?.status,
      }));
      const server500s = responses.filter((r) => r.status >= 500);
      for (const exp of expectedTexts) {
        check(`${urlPath} renders "${exp}"`, text.toLowerCase().includes(exp.toLowerCase()), `len=${text.length}`);
      }
      for (const forb of forbiddenTexts) {
        check(`${urlPath} does NOT leak/show "${forb}"`, !text.includes(forb));
      }
      check(`${urlPath} zero JS uncaught exceptions & zero HTTP 500s`, exceptions.length === 0 && server500s.length === 0, `ex=${exceptions.length},500s=${JSON.stringify(server500s)}`);
    };

    // 3A. Test Public /pass/[token] WITHOUT session cookie!
    console.log("\n=== Headless Browser Public /pass/[token] Check ===");
    await navigateAndCheck(
      `/pass/${encodeURIComponent(passToken)}`,
      ["Aarav Guest UI", passNumber, "Horizon Browser Tower"],
      ["aarav.private@zenith.example", "9819001122", ORG_ID, "OXP-"]
    );

    // 3B. Set HttpOnly session cookie via CDP & inspect authenticated VC pages
    await cdp.send("Network.setCookie", {
      name: "officex_session_token",
      value: encodeURIComponent(tokenCookieVal),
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

    console.log("\n=== Headless Browser Authenticated Visitor Console Pages ===");
    const dummyStrings = ["Devasya Gold", "Anand Mahindra", "Kunal Singhal", "Boon Edam Demo Pass"];
    await navigateAndCheck("/vc/dashboard", ["Horizon Browser Tower", "Visitor Operational Radar"], dummyStrings);
    await navigateAndCheck("/vc/visitors", ["Aarav Guest UI", passNumber], dummyStrings);
    await navigateAndCheck("/vc/visitors/pre-register", ["Pre-Register", "Horizon Browser Tower"], dummyStrings);
    await navigateAndCheck("/vc/visitors/check-in", ["Reception", "Verify"], dummyStrings);
    await navigateAndCheck("/vc/visitors/live", ["Live"], dummyStrings);
    await navigateAndCheck("/vc/visitors/approvals", ["Approval"], dummyStrings);
    await navigateAndCheck("/vc/visitors/watchlist", ["Watchlist"], dummyStrings);
    await navigateAndCheck("/vc/visitors/emergency", ["Emergency"], dummyStrings);
    await navigateAndCheck("/vc/visitors/contractor", ["Contractor"], dummyStrings);
    await navigateAndCheck("/vc/visitors/delivery", ["Delivery"], dummyStrings);
    await navigateAndCheck("/vc/visitors/access-events", ["Turnstile"], dummyStrings);

    // 3C. Check /operate/visitors (marketing + live telemetry) shows ZERO fake telemetry rows when signed out
    await cdp.send("Network.deleteCookies", { name: "officex_session_token", domain: "127.0.0.1" });
    await navigateAndCheck("/operate/visitors", ["Touchless Visitor Flow"], ["PASS-QR-88911", "Rajesh Khurana"]);

    console.log(`\n=== BROWSER UI SUMMARY: ${passed} passed, ${failed} failed ===`);
  } finally {
    if (cdp) cdp.close();
    if (edgeProc) {
      try { edgeProc.kill("SIGKILL"); } catch {}
      await new Promise((r) => setTimeout(r, 800));
    }
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    try {
      await pool.query(`DELETE FROM alert_notifications WHERE org_id = $1`, [ORG_ID]).catch(() => {});
      await pool.query(`DELETE FROM vc_access_events WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id = $1)`, [ORG_ID]).catch(() => {});
      await pool.query(`DELETE FROM vc_approvals WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id = $1)`, [ORG_ID]).catch(() => {});
      await pool.query(`DELETE FROM vc_vehicles WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id = $1)`, [ORG_ID]).catch(() => {});
      await pool.query(`DELETE FROM vc_access_passes WHERE visit_id IN (SELECT id FROM vc_visits WHERE org_id = $1)`, [ORG_ID]).catch(() => {});
      await pool.query(`DELETE FROM vc_visits WHERE org_id = $1`, [ORG_ID]).catch(() => {});
      await pool.query(`DELETE FROM vc_visitors WHERE org_id = $1`, [ORG_ID]).catch(() => {});
      await pool.query(`DELETE FROM vc_settings WHERE org_id = $1`, [ORG_ID]).catch(() => {});
      await pool.query(`DELETE FROM vc_subscriptions WHERE org_id = $1`, [ORG_ID]).catch(() => {});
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
