import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const outPdf = path.resolve(
  process.cwd(),
  "client response",
  "Scalezix_Rent_Roll_Use-Case_Closure_Response_17-Dec-2026.pdf"
);
const tmpHtml = path.resolve(process.cwd(), "scratch", "response_report_17dec.html");
const tmpProfile = path.resolve(process.cwd(), `.edge_pdf_17dec_${Date.now()}`);

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>OfficeX Rent Roll — Use-Case Retest Closure & Verification Response</title>
<style>
  @page {
    size: A4 landscape;
    margin: 11mm 12mm 11mm 12mm;
  }
  * { box-sizing: border-box; }
  body {
    font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Arial, sans-serif;
    color: #0f172a;
    font-size: 9pt;
    line-height: 1.38;
    margin: 0;
  }
  .header-bar {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    border-bottom: 2.5px solid #0d7b6c;
    padding-bottom: 7px;
    margin-bottom: 10px;
  }
  .title { font-size: 17pt; font-weight: 800; color: #0f172a; margin: 0 0 2px 0; }
  .subtitle { font-size: 8.4pt; color: #475569; margin: 0; }
  .brand-tag {
    background: #ecfdf5;
    color: #065f46;
    border: 1px solid #a7f3d0;
    font-size: 7.8pt;
    font-weight: 800;
    padding: 4px 10px;
    border-radius: 999px;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    white-space: nowrap;
  }
  .summary-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 10px;
    margin: 8px 0 12px 0;
  }
  .card {
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-left: 4px solid #0d7b6c;
    border-radius: 8px;
    padding: 7px 11px;
  }
  .card-label { font-size: 7.2pt; font-weight: 700; color: #64748b; text-transform: uppercase; }
  .card-val { font-size: 13pt; font-weight: 800; color: #0f172a; margin-top: 2px; }
  h2 {
    font-size: 10.5pt;
    font-weight: 800;
    color: #0f172a;
    margin: 10px 0 5px 0;
    border-left: 3.5px solid #0d7b6c;
    padding-left: 8px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 10px;
    font-size: 8pt;
  }
  th {
    background: #0f172a;
    color: #ffffff;
    text-align: left;
    padding: 5px 7px;
    font-weight: 700;
    font-size: 7.5pt;
    text-transform: uppercase;
    letter-spacing: 0.3px;
  }
  td {
    border-bottom: 1px solid #e2e8f0;
    padding: 5px 7px;
    vertical-align: top;
  }
  tr:nth-child(even) td { background: #f8fafc; }
  .sev {
    display: inline-block;
    padding: 1.5px 5.5px;
    border-radius: 4px;
    font-size: 7pt;
    font-weight: 800;
    text-transform: uppercase;
  }
  .sev-crit { background: #fee2e2; color: #991b1b; }
  .sev-high { background: #ffedd5; color: #9a3412; }
  .sev-med { background: #fef3c7; color: #92400e; }
  .sev-low { background: #e0f2fe; color: #075985; }
  .status-pill {
    display: inline-block;
    padding: 1.5px 7px;
    border-radius: 999px;
    background: #dcfce7;
    color: #166534;
    border: 1px solid #86efac;
    font-size: 7pt;
    font-weight: 800;
    white-space: nowrap;
  }
  .page-break { page-break-before: always; }
  .confirm-box {
    background: #f8fafc;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    padding: 8px 12px;
    margin-bottom: 8px;
  }
  .confirm-box h3 { font-size: 9.2pt; margin: 0 0 4px 0; color: #0d7b6c; }
  .confirm-box ul { margin: 0; padding-left: 16px; }
  .confirm-box li { margin-bottom: 3px; font-size: 8pt; }
  .note-ok {
    background: #ecfdf5;
    border: 1px solid #a7f3d0;
    border-left: 4px solid #0d7b6c;
    border-radius: 8px;
    padding: 6px 10px;
    font-size: 8pt;
    margin-top: 6px;
  }
  .note-warn {
    background: #fffbeb;
    border: 1px solid #fde68a;
    border-left: 4px solid #d97706;
    border-radius: 8px;
    padding: 6px 10px;
    font-size: 8pt;
    margin-top: 6px;
  }
  .footer {
    margin-top: 7px;
    padding-top: 4px;
    border-top: 1px solid #cbd5e1;
    display: flex;
    justify-content: space-between;
    font-size: 7.2pt;
    color: #64748b;
  }
  code {
    background: #e2e8f0;
    padding: 0 3px;
    border-radius: 3px;
    font-family: Consolas, monospace;
    font-size: 7.5pt;
  }
</style>
</head>
<body>

  <!-- PAGE 1: EXECUTIVE SUMMARY + USE CASE RESULTS -->
  <div class="header-bar">
    <div>
      <h1 class="title">OfficeX Rent Roll — Multi-Use-Case Retest Closure Response</h1>
      <p class="subtitle">
        To: OfficeX Client Team &nbsp;·&nbsp; From: Scalezix Ventures LLP &nbsp;·&nbsp; Ref: WO-OFFICEX-SCL-001 &nbsp;·&nbsp; Date: 17 Dec 2026 &nbsp;·&nbsp; Response to Retest Report (16 Dec 2026)
      </p>
    </div>
    <span class="brand-tag">All 22 Open Defects Fixed &amp; Verified</span>
  </div>

  <p style="margin:0 0 7px 0; font-size:8.4pt; color:#334155;">
    Following the <strong>16 Dec 2026 Multi-Use-Case Retest Report</strong>, Scalezix Ventures LLP has resolved and empirically verified all <strong>22 open items</strong> across all 5 business models (<strong>UC1–UC5</strong>), plus cross-cutting security (<strong>RR-23</strong>, <strong>RR-24</strong>, <strong>RR-42</strong>), GST invoice PDF parity, multi-role isolation (Owner, Third-Party PM, Tenant, Super Admin), and UI validation. All 20 previously closed defects (<strong>RR-01–RR-22</strong>) remain intact.
  </p>

  <div class="summary-grid">
    <div class="card">
      <div class="card-label">16-Dec Defects Resolved</div>
      <div class="card-val">22 / 22 Fixed</div>
    </div>
    <div class="card">
      <div class="card-label">Use Cases Verified (UC1–UC5)</div>
      <div class="card-val">5 / 5 Passed</div>
    </div>
    <div class="card">
      <div class="card-label">Automated API &amp; Math QA</div>
      <div class="card-val">145 / 145 Passed</div>
    </div>
    <div class="card">
      <div class="card-label">Multi-Role Chrome UI E2E</div>
      <div class="card-val">40 / 40 Passed</div>
    </div>
  </div>

  <h2>1. Use-Case Retest Resolution Summary (UC1 – UC5 &amp; Cross-Cutting)</h2>
  <table>
    <thead>
      <tr>
        <th style="width:17%;">Use Case / Scope</th>
        <th style="width:11%;">Closed IDs</th>
        <th style="width:10%;">Status</th>
        <th style="width:62%;">Verified Behaviour After Fixes (Local Build + Live DB + Chromium E2E)</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><strong>UC1 — Standalone Building</strong></td>
        <td>RR-39, RR-28</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Corporate tenants now default to <strong>10% TDS (Section 194-I)</strong> in Contract Wizard (<code>rent_only_194i</code>). Pro-rated Dec leases are included cleanly in Billing Run batch headers and breakdowns with <code>₹0</code> reconciliation diff. Removed hidden <code>60/90/45</code>-day fit-out fallbacks so Month-1 rent bills unless fit-out days are entered.</td>
      </tr>
      <tr>
        <td><strong>UC2 — One Owner, Two States</strong></td>
        <td>RR-29, RR-35</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Fixed lump-sum rent (<code>₹11,00,000</code>) is stored verbatim via <code>base_rent_rate</code> and billed/displayed at exact <code>₹11,00,000</code> (never converted to rounded ₹/sq ft <code>₹11,04,000</code>). Existing corporate tenants (same PAN + phone) can be linked to another building/state with a distinct state GSTIN, while duplicate identical GSTINs remain blocked (<code>409</code>). Cross-state Invoice PDFs compute IGST 18% vs intra-state CGST 9% + SGST 9% accurately.</td>
      </tr>
      <tr>
        <td><strong>UC3 — Multi-Tower Business Park</strong></td>
        <td>RR-27, RR-31, RR-36, RR-37, RR-41</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>2-tower campus creates exact 2 buildings (0 phantom Tower 1). Step 2 units/floors, Step 3 tenants, and Step 4 lease unit pickers remain strictly isolated per owner/property/tower. Top header <strong>PropertySelector</strong> updates live without refresh; standalone <strong>Add Tenant</strong> links strictly via property/tower selector; contract header badges show exact tower &amp; unit area.</td>
      </tr>
      <tr>
        <td><strong>UC4 — Managed Office Operator</strong></td>
        <td>RR-32, RR-38, RR-28, RR-40, RR-41</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Subdividing a floor (E1 + E2) preserves every unit and planned floor share cleanly. Seat-based leases enforce workstation capacity (<code>95 &gt; 80</code> and cumulative <code>75+10=85 &gt; 80</code> blocked <code>422</code>), display seats in Rent Roll Register, include per-seat revenue in Billing Runs, and capture payable Landlord <strong>Head Leases</strong> on <code>/operate/head-leases</code> with live net margin calculation.</td>
      </tr>
      <tr>
        <td><strong>UC5 — Co-Working Operator</strong></td>
        <td>RR-34, RR-33, RR-30</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>LLP onboarding accepts 7-char LLPINs (e.g., <code>AAB-1201</code>) in both UI and tax-validation APIs. Shared desk zones permit multiple concurrent member contracts up to desk capacity (keeping shared zone occupied until the final member terminates). Contract unit dropdowns strictly list only the selected owner/building's units.</td>
      </tr>
      <tr>
        <td><strong>Cross-Cutting Security, Billing &amp; All Roles</strong></td>
        <td>RR-23, RR-24, RR-42, RR-19, RR-25, RR-26, RR-11</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Auth tokens and role flags use HMAC-signed <code>HttpOnly; SameSite=Lax</code> cookies exclusively (zero token/role authority in <code>document.cookie</code> or <code>localStorage</code>). Dashboard/notification polling never generates unplanned drafts (<strong>RR-42</strong>). Verified real end-to-end Chrome flows for <strong>Owner</strong>, <strong>Third-Party PM</strong>, <strong>Tenant Portal</strong>, and <strong>Super Admin</strong> with 0 HTTP 500s.</td>
      </tr>
    </tbody>
  </table>

  <!-- PAGE 2: CRITICAL & HIGH DEFECTS -->
  <div class="page-break"></div>
  <h2>2. Critical &amp; High Priority Defects — Closure Details (11 Items)</h2>
  <table>
    <thead>
      <tr>
        <th style="width:7%;">ID</th>
        <th style="width:8%;">Severity</th>
        <th style="width:23%;">Defect Summary</th>
        <th style="width:10%;">Status</th>
        <th style="width:52%;">Implemented Fix &amp; Verification Proof</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><strong>RR-27</strong></td>
        <td><span class="sev sev-crit">Critical</span></td>
        <td>Tenant created for one owner's park saved under another owner's building</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Fixed wizard tenant onboarding property binding so <code>property_id</code> is locked to the active owner's property/tower rather than falling back across list order; backend enforces org ownership check before saving. Verified across Owner A vs Owner B sessions.</td>
      </tr>
      <tr>
        <td><strong>RR-28</strong></td>
        <td><span class="sev sev-crit">Critical</span></td>
        <td>Billing batch header totals omit seat-based &amp; pro-rated leases</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Updated <code>GET /api/billing-runs</code> summary aggregation across all billable leases (Fixed + Pro-rated + Per-Seat) and raised <code>POST</code> batch contract limit from 50 to 1,000. Verified <code>total_taxable</code> reconciles with breakdown with <code>reconciliation_diff = 0</code>.</td>
      </tr>
      <tr>
        <td><strong>RR-23</strong></td>
        <td><span class="sev sev-high">High</span></td>
        <td>Login token &amp; role readable by page scripts (cookies/storage)</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Removed all JS-readable <code>officex_auth</code>, <code>officex_role</code>, <code>officex_user_role</code>, and <code>officex_admin</code> client writes across UI forms/layouts. Session &amp; roles live strictly in HMAC-signed <code>HttpOnly</code> cookies; verified invisible in <code>document.cookie</code> and forged role cookies rejected (<code>403</code>).</td>
      </tr>
      <tr>
        <td><strong>RR-19</strong></td>
        <td><span class="sev sev-high">High</span></td>
        <td>Owner data separation across tenants, units &amp; floors</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Closed all three cross-owner mixing paths (RR-27, RR-30, RR-31) plus cross-org IDOR matrix (<code>GET/PATCH/POST</code> properties, buildings, spaces, occupants, contracts, PDFs, invoices, credit notes) and verified Third-Party PM delegation stays confined to delegated properties.</td>
      </tr>
      <tr>
        <td><strong>RR-29</strong></td>
        <td><span class="sev sev-high">High</span></td>
        <td>Fixed rent ₹11,00,000 rounded to ₹92/sq ft = ₹11,04,000</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Preserved exact <code>fixed</code> lump-sum charge basis in contract storage, Rent Roll Register (<code>monthly_base_rent = 1100000</code>, <code>current_rate_per_sqft = null</code>), Stacking Plan, Billing Runs, and Tax PDFs without area-rate rounding.</td>
      </tr>
      <tr>
        <td><strong>RR-30</strong></td>
        <td><span class="sev sev-high">High</span></td>
        <td>New Contract unit list shows every owner's units</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td><code>GET /api/spaces</code> and <code>PropertyHierarchyModal</code> strictly scope returned spaces to the authenticated owner's org (and authorized delegated properties/buildings for PMs) and active property selection.</td>
      </tr>
      <tr>
        <td><strong>RR-31</strong></td>
        <td><span class="sev sev-high">High</span></td>
        <td>Units step first shows another owner's building floors</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Reset <code>spacesList</code>, <code>buildingsList</code>, <code>floorBreakdown</code>, and active property selections cleanly whenever opening or creating a new property/campus so Step 2 displays strictly the active property's buildings and floors.</td>
      </tr>
      <tr>
        <td><strong>RR-32</strong></td>
        <td><span class="sev sev-high">High</span></td>
        <td>Saving a second unit on a floor deletes the first unit</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Preserved explicit user suites during floor subdivision, restricted full-floor placeholder replacement strictly to unleased full-floor placeholders, and added <code>preserveStep1Config</code> so saving Suite 1 no longer shrinks floor area capacity or hides Step 2 when adding Suite 2.</td>
      </tr>
      <tr>
        <td><strong>RR-33</strong></td>
        <td><span class="sev sev-high">High</span></td>
        <td>Co-working shared desk zone allows only one member</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Enabled multiple concurrent active seat-based contracts on shared desk units up to <code>workstations_count</code> (e.g. 10 + 65 &le; 80 allowed, 85 &gt; 80 blocked <code>422</code>). Terminating 1 member preserves occupancy while other members remain active; terminating the last releases the unit.</td>
      </tr>
      <tr>
        <td><strong>RR-34</strong></td>
        <td><span class="sev sev-high">High</span></td>
        <td>LLP owners &amp; operators rejected (LLPIN AAB-1201 fails 21-char CIN check)</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Updated tax validation schema (<code>validate-tax-id</code>, bulk import, and modal forms) to recognize LLP ownership and validate standard 7-character alphanumeric LLPINs (e.g., <code>AAB-1201</code> / <code>AAA1234</code>), while showing clear rose inline alerts on invalid values like <code>BAD1</code>.</td>
      </tr>
      <tr>
        <td><strong>RR-35</strong></td>
        <td><span class="sev sev-high">High</span></td>
        <td>Same tenant company blocked from leasing in a second state/building</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Added Owner's Existing Tenant Portfolio Directory picker in Step 3 (<code>include_org_directory=1</code>, strictly same-owner scoped) and allowed same PAN + mobile with a distinct state GSTIN across properties/states, while rejecting exact duplicate GSTINs (<code>409</code>).</td>
      </tr>
    </tbody>
  </table>

  <!-- PAGE 3: MEDIUM & LOW DEFECTS + EXTRA HARDENING -->
  <div class="page-break"></div>
  <h2>3. Medium &amp; Low Priority Defects + End-to-End Audit Fixes (11 Items + Additional Hardening)</h2>
  <table>
    <thead>
      <tr>
        <th style="width:7%;">ID</th>
        <th style="width:8%;">Severity</th>
        <th style="width:23%;">Defect Summary</th>
        <th style="width:10%;">Status</th>
        <th style="width:52%;">Implemented Fix &amp; Verification Proof</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><strong>RR-24</strong></td>
        <td><span class="sev sev-med">Medium</span></td>
        <td>Tenant portal <code>invite_token</code> exposed in tenant list API</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Confirmed <code>GET /api/rent-roll/tenants</code> omits <code>invite_token</code> completely; tokens are generated strictly on-demand via <code>POST /api/rent-roll/tenants/invite</code>.</td>
      </tr>
      <tr>
        <td><strong>RR-36</strong></td>
        <td><span class="sev sev-med">Medium</span></td>
        <td>Property scope selector shows 0 properties</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Fixed <code>PropertySelector</code> response parsing &amp; event synchronization (<code>officex-rent-roll-updated</code>) so newly created properties appear immediately without manual page refresh. Also fixed <code>/invite</code> storing property UUID rather than name string in scope storage.</td>
      </tr>
      <tr>
        <td><strong>RR-37</strong></td>
        <td><span class="sev sev-med">Medium</span></td>
        <td>Standalone Add Tenant not linked to property &amp; shows non-existent 5L asset</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Removed fallback placeholder asset labels (and <code>500000</code> hardcoded default) and added explicit property/tower/unit selection directly inside the standalone Add Tenant flow.</td>
      </tr>
      <tr>
        <td><strong>RR-38</strong></td>
        <td><span class="sev sev-med">Medium</span></td>
        <td>No seat capacity cap on contracts &amp; seats missing from register</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td><code>POST /api/contracts</code> enforces cumulative active seats &le; space <code>workstations_count</code> (returning HTTP <code>422</code> on overflow), and <code>GET /api/rent-roll/register</code> populates active contracted seat counts &amp; rate per seat accurately.</td>
      </tr>
      <tr>
        <td><strong>RR-39</strong></td>
        <td><span class="sev sev-med">Medium</span></td>
        <td>TDS defaults to <code>No TDS / Exempt</code> on new corporate contracts</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Updated Contract Wizard defaults to <strong>Section 194-I (10% on Rent)</strong> cleanly aligned with preview calculations and backend <code>calculateBilling</code>.</td>
      </tr>
      <tr>
        <td><strong>RR-40</strong></td>
        <td><span class="sev sev-med">Medium</span></td>
        <td>Managed office head-lease (landlord payable) missing &amp; margin unavailable</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Added payable <code>head_lease</code> direction support via <code>/operate/head-leases</code> and Contract Wizard, excluded payables from member billing/occupancy/forecast/register/stacking, and computed live Operator Margin (e.g., <code>₹9,30,000 - ₹5,00,000 = ₹4,30,000</code>).</td>
      </tr>
      <tr>
        <td><strong>RR-42</strong></td>
        <td><span class="sev sev-med">Medium</span></td>
        <td>3 unplanned draft invoices appeared without pressing Generate</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td><strong>Root Cause Confirmed:</strong> Polling endpoints (<code>GET /api/notifications</code> &amp; <code>GET /api/portal/summary</code>) previously called <code>triggerOpportunisticAutoBilling()</code>. Replaced with read-only buffer-release check (<code>releaseExpiredBufferInvoices</code>) — zero invoices are ever created without explicit Generate/Schedule trigger.</td>
      </tr>
      <tr>
        <td><strong>RR-11</strong></td>
        <td><span class="sev sev-low">Low</span></td>
        <td>Western digit grouping on formula / CAM lines</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>All currency displays in Contract Wizard, Register, Billing Run, Head Leases, and Invoices consistently use Indian numbering grouping (<code>en-IN</code>).</td>
      </tr>
      <tr>
        <td><strong>RR-25</strong></td>
        <td><span class="sev sev-low">Low</span></td>
        <td>Register API accepts invalid <code>as_of_date=bad-date</code></td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td><code>GET /api/rent-roll/register</code> validates strict <code>YYYY-MM-DD</code> calendar dates and returns HTTP <code>400</code> on malformed inputs.</td>
      </tr>
      <tr>
        <td><strong>RR-26</strong></td>
        <td><span class="sev sev-low">Low</span></td>
        <td>Address autocomplete saves mismatched place / synthetic PIN <code>100011</code></td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Added synthetic PIN filtering and exact locality prioritization in <code>/api/geocode</code>; verified live query for <code>Nehru Place, New Delhi</code> returns clean results without <code>100011</code>.</td>
      </tr>
      <tr>
        <td><strong>RR-41</strong></td>
        <td><span class="sev sev-low">Low</span></td>
        <td>Wrong tower &amp; area labels in Lease Contract header</td>
        <td><span class="status-pill">Fixed &amp; Verified</span></td>
        <td>Scoped building &amp; area header resolution cleanly to the currently selected space/unit &amp; building, displaying actual unit area (e.g. 6,000 sq ft) and exact tower name.</td>
      </tr>
    </tbody>
  </table>

  <div class="note-ok">
    <strong>Additional Audit &amp; Multi-Role Hardening Applied &amp; Verified:</strong> Removed fake placeholder PAN/GSTIN/CIN strings from Invoice JSON/PDF (keeping unregistered parties blank), fixed multi-state IGST 18% vs CGST+SGST tax calculation on Invoice PDFs, stripped <code>?admin=1</code> URL bypass on Contract PDFs, blocked Credit Notes on draft/over-credit invoices, excluded drafts &amp; over-allocations from FIFO payments, added period filtering to Owner Statements &amp; P&amp;L, enforced DB persistence on Step 5 Third-Party PM delegation, guarded <code>property_id</code> UUID inputs in Invoices/Payments APIs, and fixed cookie banner overlay blocking modal buttons.
  </div>

  <!-- PAGE 4: WRITTEN ENGINEERING CONFIRMATIONS & CLEANUP -->
  <div class="page-break"></div>
  <h2>4. Written Security, Password Storage &amp; Database Confirmations (Section 4 Requests)</h2>

  <div class="confirm-box">
    <h3>A. How Passwords &amp; Sessions Are Stored (Written Confirmation)</h3>
    <ul>
      <li><strong>Password Hashing:</strong> Local user passwords are never stored in plain text. Every password created via Sign-Up, Password Reset, or Invitation Activation is hashed server-side using <code>bcryptjs</code> with <strong>12 salt rounds</strong> (<code>$2b$12$...</code> via <code>src/lib/password-utils.ts</code>), or authenticated directly through <strong>Supabase Auth</strong> (<code>signInWithPassword</code>). Sentinel placeholder records (e.g., <code>INVITED_DELEGATION</code>, <code>GOOGLE_OAUTH_MANAGED</code>) cannot authenticate via password.</li>
      <li><strong>Session Cookies &amp; Authority:</strong> Successful login sets HMAC-SHA256 signed cookies (<code>officex_session_token</code> and session metadata) with <code>HttpOnly</code>, <code>SameSite=Lax</code>, and <code>Secure</code> (production) flags. API routes and middleware (<code>src/proxy.ts</code>) derive identity and role strictly server-side — ignoring browser-tampered cookies, query parameters, or <code>localStorage</code>.</li>
    </ul>
  </div>

  <div class="confirm-box">
    <h3>B. Strict Cross-Account &amp; Cross-Role Isolation Confirmation</h3>
    <ul>
      <li><strong>Multi-Owner Isolation:</strong> Every Rent Roll API (<code>properties</code>, <code>buildings</code>, <code>spaces</code>, <code>tenants</code>, <code>contracts</code>, <code>register</code>, <code>stacking</code>, <code>forecast</code>, <code>mis</code>, <code>pnl</code>, <code>owner-statements</code>, <code>billing-runs</code>, <code>invoices</code>, <code>payments</code>, <code>adjustment-notes</code>, PDFs) filters strictly by the authenticated owner's verified organization (<code>org_id</code>) and verified resource ownership. Tested across Owner A vs Owner B across 14+ IDOR endpoints — all unauthorized requests fail closed with HTTP <code>403</code>/<code>404</code>.</li>
      <li><strong>Third-Party PM &amp; Tenant Scoping:</strong> Delegated Property Managers see strictly the delegated property(ies)/floors assigned by the owner and cannot exceed configured authority (<code>restricted</code> / <code>draft_only</code> invoicing enforced <code>403</code>). Tenant Portal users see only their own issued invoices and cannot view drafts (<code>403</code>), other tenants' PDFs (<code>403</code>), or Owner/Admin APIs (<code>401/403</code>).</li>
    </ul>
  </div>

  <div class="confirm-box">
    <h3>C. Verification Metrics Across Automated &amp; Live Chromium Runs</h3>
    <ul>
      <li><strong>Automated Rent Roll &amp; Security Suites:</strong> <code>test_rent_roll_exhaustive_qa.ts</code> (<strong>85/85 passed</strong>), <code>verify_uc1_to_uc5_e2e.ts</code> (<strong>32/32 passed</strong>), <code>verify_rent_roll_retest_pdf.ts</code> (<strong>17/17 passed</strong>), <code>test_rent_roll_7_fixes.ts</code> (<strong>11/11 passed</strong>) — <strong>145/145 backend &amp; math checks passed</strong>.</li>
      <li><strong>Live Interactive Chromium Multi-Role E2E:</strong> Owner (Campus Multi-Tower, Delegation, Billing Run, Credit Notes, Payments), Third-Party PM (<code>/invite</code> &rarr; <code>/dashboard/pm</code>), Tenant (<code>/invite</code> &rarr; <code>/portal/*</code>, Disputes, PDFs), and Super Admin (<code>/admin</code> UI &amp; auth guards) — <strong>40/40 checks passed, 0 React/hydration errors, 0 HTTP 500s</strong>.</li>
      <li><strong>TypeScript &amp; Production Build:</strong> <code>npx tsc --noEmit</code> returned <strong>0 errors</strong>; <code>npx next build --webpack</code> compiled cleanly (<strong>352/352 static pages</strong>).</li>
    </ul>
  </div>

  <div class="note-warn">
    <strong>QA Test Data &amp; Live Deployment Note:</strong> All verification test records in our connected QA/local PostgreSQL environment have been verified deleted (<strong>0</strong> <code>QA UC...</code> properties, <strong>0</strong> <code>QA UC...</code> occupants, <strong>0</strong> <code>LEAS-90432 / 07780 / 27121 / 92855 / 38480 / 78680</code> contracts, and <strong>0</strong> active temporary test invoices). Please ensure these committed updates are deployed to <code>www.officex.pro</code> and confirm the 16-Dec production retest dummy records (<code>QA UC...</code> &amp; the 3 unplanned draft invoices from 16 Dec) are cleared on production before client sign-off retest.
  </div>

  <div class="footer">
    <span>Scalezix Ventures LLP · Rent Roll Closure &amp; Multi-Role Verification Report</span>
    <span>Prepared 17 Dec 2026 · All 22 Open Defects Resolved · 145/145 Automated + 40/40 Live Chromium Checks Passed</span>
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
