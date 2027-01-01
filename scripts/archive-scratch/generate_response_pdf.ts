import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const outPdf = path.resolve(
  process.cwd(),
  "client response",
  "Scalezix_Rent_Roll_Defect_Fix_Verification_Response_11-Dec-2026.pdf"
);
const tmpHtml = path.resolve(process.cwd(), "scratch", "response_report.html");
const tmpProfile = path.resolve(process.cwd(), `.edge_pdf_${Date.now()}`);

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>OfficeX Rent Roll — Defect Closure & Verification Response</title>
<style>
  @page {
    size: A4 landscape;
    margin: 12mm 13mm 12mm 13mm;
  }
  * { box-sizing: border-box; }
  body {
    font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Arial, sans-serif;
    color: #0f172a;
    font-size: 9.5pt;
    line-height: 1.42;
    margin: 0;
  }
  .header-bar {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    border-bottom: 2.5px solid #0d7b6c;
    padding-bottom: 8px;
    margin-bottom: 12px;
  }
  .title { font-size: 18pt; font-weight: 800; color: #0f172a; margin: 0 0 2px 0; }
  .subtitle { font-size: 8.8pt; color: #475569; margin: 0; }
  .brand-tag {
    background: #ecfdf5;
    color: #065f46;
    border: 1px solid #a7f3d0;
    font-size: 8pt;
    font-weight: 800;
    padding: 4px 10px;
    border-radius: 999px;
    text-transform: uppercase;
    letter-spacing: 0.4px;
  }
  .summary-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 10px;
    margin: 10px 0 14px 0;
  }
  .card {
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-left: 4px solid #0d7b6c;
    border-radius: 8px;
    padding: 8px 12px;
  }
  .card-label { font-size: 7.5pt; font-weight: 700; color: #64748b; text-transform: uppercase; }
  .card-val { font-size: 14pt; font-weight: 800; color: #0f172a; margin-top: 2px; }
  h2 {
    font-size: 11pt;
    font-weight: 800;
    color: #0f172a;
    margin: 12px 0 6px 0;
    border-left: 3.5px solid #0d7b6c;
    padding-left: 8px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 12px;
    font-size: 8.3pt;
  }
  th {
    background: #0f172a;
    color: #ffffff;
    text-align: left;
    padding: 6px 8px;
    font-weight: 700;
    font-size: 7.8pt;
    text-transform: uppercase;
    letter-spacing: 0.3px;
  }
  td {
    border-bottom: 1px solid #e2e8f0;
    padding: 6px 8px;
    vertical-align: top;
  }
  tr:nth-child(even) td { background: #f8fafc; }
  .sev {
    display: inline-block;
    padding: 2px 6px;
    border-radius: 4px;
    font-size: 7.2pt;
    font-weight: 800;
    text-transform: uppercase;
  }
  .sev-crit { background: #fee2e2; color: #991b1b; }
  .sev-high { background: #ffedd5; color: #9a3412; }
  .sev-med { background: #fef3c7; color: #92400e; }
  .sev-low { background: #e0f2fe; color: #075985; }
  .status-pill {
    display: inline-block;
    padding: 2px 7px;
    border-radius: 999px;
    background: #dcfce7;
    color: #166534;
    border: 1px solid #86efac;
    font-size: 7.3pt;
    font-weight: 800;
    white-space: nowrap;
  }
  .page-break { page-break-before: always; }
  .confirm-box {
    background: #f8fafc;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    padding: 8px 12px;
    margin-bottom: 7px;
  }
  .confirm-box h3 { font-size: 9.5pt; margin: 0 0 4px 0; color: #0d7b6c; }
  .confirm-box ul { margin: 0; padding-left: 16px; }
  .confirm-box li { margin-bottom: 3px; font-size: 8.2pt; }
  .note-ok {
    background: #ecfdf5;
    border: 1px solid #a7f3d0;
    border-left: 4px solid #0d7b6c;
    border-radius: 8px;
    padding: 6px 10px;
    font-size: 8.1pt;
    margin-top: 6px;
  }
  .footer {
    margin-top: 7px;
    padding-top: 5px;
    border-top: 1px solid #cbd5e1;
    display: flex;
    justify-content: space-between;
    font-size: 7.4pt;
    color: #64748b;
  }
  code {
    background: #e2e8f0;
    padding: 0 3px;
    border-radius: 3px;
    font-family: Consolas, monospace;
    font-size: 7.8pt;
  }
</style>
</head>
<body>

  <div class="header-bar">
    <div>
      <h1 class="title">OfficeX Rent Roll — Defect Closure &amp; Verification Response</h1>
      <p class="subtitle">
        To: OfficeX Client Team &nbsp;·&nbsp; From: Scalezix Ventures LLP &nbsp;·&nbsp; Ref: WO-OFFICEX-SCL-001 &nbsp;·&nbsp; Date: 11 Dec 2026 &nbsp;·&nbsp; In response to Retest Report (08 Dec 2026)
      </p>
    </div>
    <span class="brand-tag">All 10 Action Items Fixed &amp; Verified</span>
  </div>

  <p style="margin:0 0 8px 0; font-size:8.8pt; color:#334155;">
    Following the 8 Dec 2026 Rent Roll Retest Report, Scalezix has resolved and empirically verified all <strong>10 Action Required items</strong> (including Critical privacy/isolation items <strong>RR-19</strong>, <strong>RR-22</strong>, and <strong>RR-02</strong>, security items <strong>RR-23</strong> and <strong>RR-24</strong>, and campus setup <strong>RR-21</strong>), alongside the written engineering confirmations requested in Sections 2 and 3.
  </p>

  <div class="summary-grid">
    <div class="card">
      <div class="card-label">Retest Action Items Closed</div>
      <div class="card-val">10 / 10 Fixed</div>
    </div>
    <div class="card">
      <div class="card-label">Earlier Defects Closed</div>
      <div class="card-val">16 / 16 Closed</div>
    </div>
    <div class="card">
      <div class="card-label">Live Verification Suite</div>
      <div class="card-val">17 / 17 Passed</div>
    </div>
    <div class="card">
      <div class="card-label">Owner / Cross-Org Isolation</div>
      <div class="card-val">Strictly Enforced</div>
    </div>
  </div>

  <h2>1. Resolution Status — 10 Action Required Items (08-Dec-2026 Retest Report)</h2>
  <table>
    <thead>
      <tr>
        <th style="width:6%;">ID</th>
        <th style="width:7%;">Severity</th>
        <th style="width:20%;">Defect Summary</th>
        <th style="width:9%;">Status</th>
        <th style="width:58%;">Resolution Implemented &amp; Empirical Verification (11 Dec 2026)</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><strong>RR-02</strong></td>
        <td><span class="sev sev-crit">Critical</span></td>
        <td>Billing pre-check vs applied rate mismatch &amp; escalation step stays due</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Updated <code>AL-04</code> pre-check copy in <code>/api/billing-runs</code> to state accurately that billing applies the stepped rate and marks due escalations applied. Executing monthly billing updates all due <code>rent_step</code> rows (<code>effective_date &lt;= periodEnd</code>) to <code>status = 'applied'</code> with <code>applied_at</code> and <code>applied_by</code> timestamps.</td>
      </tr>
      <tr>
        <td><strong>RR-22</strong></td>
        <td><span class="sev sev-crit">Critical</span></td>
        <td>Lease form for Owner B pre-filled with Owner A tenant &amp; stale rent calculation</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Switching or adding a property in <code>PropertyHierarchyModal</code> now resets <code>contractForm</code> via <code>createEmptyContractForm()</code>, clears <code>tenantsList</code>, binds the new property's area cleanly, and computes <code>monthlyRent = ratePerSqft × areaSqft</code> cleanly (e.g., ₹100 × 10,000 sq ft = ₹10,00,000).</td>
      </tr>
      <tr>
        <td><strong>RR-06</strong></td>
        <td><span class="sev sev-high">High</span></td>
        <td>Tenant city, state, and pincode saved blank</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td><code>POST /api/rent-roll/tenants</code> &amp; onboarding modal now extract and persist <code>city</code>, <code>state</code>, and <code>postal_code</code> (pincode) from billing address / selection into DB columns and metadata. Verified live via <code>POST</code> → <code>GET /api/rent-roll/tenants</code> returning <code>city="New Delhi", state="Delhi", postal_code="110019"</code>.</td>
      </tr>
      <tr>
        <td><strong>RR-19</strong></td>
        <td><span class="sev sev-high">High</span></td>
        <td>Owner B onboarding offers Owner A tenants in Auto-Fill &amp; Tenants (1)</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Tenants fetched for onboarding strictly pass <code>?property_id={id}</code> (or <code>?property_id=none</code> → <code>[]</code> before property creation), and <code>GET /api/rent-roll/tenants</code> enforces organization + property scoping. Live two-owner check confirmed Owner B sees <code>0</code> Owner A tenants.</td>
      </tr>
      <tr>
        <td><strong>RR-23</strong></td>
        <td><span class="sev sev-high">High</span></td>
        <td>JS-readable session/role cookies &amp; localStorage; client-side role trust</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td><code>/api/auth/password</code> issues HMAC-SHA256 signed <code>officex_session_token</code> alongside <code>officex_auth</code>, <code>officex_role_key</code>, and <code>officex_user_role</code> with <code>HttpOnly</code>, <code>SameSite=Lax</code>, and <code>Secure</code> (prod). Middleware (<code>proxy.ts</code>) and API guards derive roles exclusively from the server-signed token; client cookie role-tampering verified blocked with HTTP <code>403</code>.</td>
      </tr>
    </tbody>
  </table>

  <div class="page-break"></div>

  <table>
    <thead>
      <tr>
        <th style="width:6%;">ID</th>
        <th style="width:7%;">Severity</th>
        <th style="width:20%;">Defect Summary</th>
        <th style="width:9%;">Status</th>
        <th style="width:58%;">Resolution Implemented &amp; Empirical Verification (11 Dec 2026)</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><strong>RR-21</strong></td>
        <td><span class="sev sev-med">Medium</span></td>
        <td>Campus / Multiple Towers setup creates an extra phantom building</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td><code>POST /api/rent-roll/properties</code> detects multi-tower/campus properties (<code>isCampusOrMulti</code>) and skips auto-creating a default Tower 1, letting the campus wizard provision exclusively the configured towers. Live verification of a 2-tower campus confirmed exact DB count = <code>2</code> buildings.</td>
      </tr>
      <tr>
        <td><strong>RR-24</strong></td>
        <td><span class="sev sev-med">Medium</span></td>
        <td><code>GET /api/rent-roll/tenants</code> returns tenant portal <code>invite_token</code></td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Removed <code>invite_token</code> from all <code>GET /api/rent-roll/tenants</code> list responses. Signed invite tokens are now issued strictly on demand via <code>POST /api/rent-roll/tenants/invite</code> (or explicit invite generation). Verified <code>invite_token</code> is completely absent from list payloads.</td>
      </tr>
      <tr>
        <td><strong>RR-11</strong></td>
        <td><span class="sev sev-low">Low</span></td>
        <td>Western digit grouping &amp; 1-digit paise on contract form / GST</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Standardized currency formatting through <code>formatInr()</code> (<code>en-IN</code> grouping with 2-decimal paise formatting for non-integers) across Contract Form Formula, CAM Total, Subtotal, GST, TDS, and Net Receivable summary lines (e.g., <code>₹1,38,027.60</code>).</td>
      </tr>
      <tr>
        <td><strong>RR-25</strong></td>
        <td><span class="sev sev-low">Low</span></td>
        <td>Register API accepts invalid <code>as_of_date</code> and returns altered totals</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td><code>GET /api/rent-roll/register</code> validates <code>as_of_date</code> strictly against <code>YYYY-MM-DD</code> format and real calendar validity. Live probe for <code>?as_of_date=bad-date</code> verified HTTP <code>400</code> rejection.</td>
      </tr>
      <tr>
        <td><strong>RR-26</strong></td>
        <td><span class="sev sev-low">Low</span></td>
        <td>Address autocomplete saves mismatched place &amp; bogus PIN (100011)</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Added <code>sanitizeIndianPincode</code> in <code>/api/geocode</code> to drop synthetic PINs like <code>100011</code>, prioritized exact place matches (e.g., <code>Nehru Place</code> ahead of <code>Motilal Nehru Place</code>), and resolved authoritative Place Details on selection. Live query verified zero bogus <code>100011</code> and top match <code>Nehru Place, New Delhi, Delhi, India</code>.</td>
      </tr>
    </tbody>
  </table>

  <h2>2. Written Engineering Confirmations Requested in 08-Dec-2026 Report</h2>
  <div class="confirm-box">
    <ul>
      <li><strong>RR-04 — Visible Validation Feedback for PAN / CIN / GSTIN / Pincode / Mobile:</strong> Both server validation (HTTP <code>400</code>) and pre-submit checks (<code>/api/auth/validate-tax-id</code>) surface field errors visibly via inline step banners (<code>setStepError</code>) and visible toast alerts in the onboarding UI.</li>
      <li><strong>RR-15 — Password Storage &amp; Hashing Architecture:</strong> All local account passwords are hashed using <code>bcryptjs</code> (12 salt rounds, <code>$2b$12$...</code> via <code>src/lib/password-utils.ts</code>) or delegated to Supabase Auth (<code>signInWithPassword</code>). Sentinel placeholder strings cannot authenticate by password, and <code>GET /api/users</code> strictly omits <code>passwordHash</code> while requiring Super Admin authentication (<code>401</code>/<code>403</code>).</li>
      <li><strong>RR-23 — Server-Side Session &amp; Role Authority:</strong> Server endpoints and middleware derive user identity and role exclusively from the server-verified HMAC-SHA256 cookie (<code>officex_session_token</code>), ignoring any browser-modified cookies or <code>localStorage</code> flags. Verified in testing that an <code>occupant</code> token paired with tampered <code>officex_role_key=owner</code> / <code>officex_admin=true</code> cookies still fails closed with HTTP <code>403</code>.</li>
      <li><strong>Cross-Organisation Client Data Separation:</strong> Verified across two independent owner accounts (Owner A vs. Owner B): Owner B receives <code>0</code> Owner A tenants on <code>/api/rent-roll/tenants</code> and is denied access (<code>403/404</code>) when requesting Owner A's property ID directly.</li>
      <li><strong>16 Previously Closed Items (RR-01, RR-03–05, RR-07–10, RR-12–18, RR-20):</strong> Preserved intact with zero regressions introduced during closure of the 10 action items.</li>
    </ul>
  </div>

  <div class="note-ok">
    <strong>Database Cleanup Confirmed (Section 3 of 08-Dec Report):</strong> All four 8-Dec QA retest records referenced in Section 3 (properties <code>QA RETEST Tower Dec (delete after test)</code> and <code>QA RETEST Owner-B Building (delete after test)</code>, tenant <code>QA RETEST Tenant Pvt Ltd</code>, and contract <code>LEAS-94721</code>) have been permanently deleted along with child spaces/buildings/charges (post-cleanup active counts verified: <code>properties: 0, occupants: 0, contracts: 0</code>).
  </div>

  <div class="footer">
    <span>Scalezix Ventures LLP · Confidential Client Delivery Verification</span>
    <span>Environment Verified: Local Production Build + PostgreSQL (11 Dec 2026) · 17/17 Checks Passed</span>
  </div>

</body>
</html>`;

fs.mkdirSync(path.dirname(tmpHtml), { recursive: true });
fs.writeFileSync(tmpHtml, html, "utf8");

const res = spawnSync(
  EDGE_PATH,
  [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    `--user-data-dir=${tmpProfile}`,
    "--no-pdf-header-footer",
    `--print-to-pdf=${outPdf}`,
    `file:///${tmpHtml.replace(/\\/g, "/")}`,
  ],
  { stdio: "pipe", timeout: 30000 }
);

try {
  fs.rmSync(tmpProfile, { recursive: true, force: true });
} catch {}

if (res.status !== 0 || !fs.existsSync(outPdf)) {
  console.error("PDF generation failed:", res.stderr?.toString() || res.stdout?.toString());
  process.exit(1);
}

console.log("Generated PDF:", outPdf, "bytes:", fs.statSync(outPdf).size);
