@AGENTS.md

# OfficeX — Current Platform Truth & End-to-End Flow Guide (Updated 27 Dec 2026)

> **CRITICAL — DO NOT TRUST OLD DOCS IN THIS REPO:**
> `ROADMAP.md` (Oct 2026), `STATE.md` (Oct 2026), `OFFICEX_COMPLETE_PLATFORM_GUIDE_AND_WORKFLOWS.md`, and older Oct/Nov files in `client response/` are **OUTDATED** (for example, they still describe `/onboarding` as active and Visitor/Compliance/Helpdesk/PPM as unbuilt — all false today).
> **Trust THIS file + the live source code in `src/` first.** Use `client response/` ONLY to check client business intent/specs (`V2.1`, `V1.0`, `Compliance PDF`, `Visitor Spec`), never to assume what is or isn't built.

> **Strict rules:**
> - Never run `git push` (user-only).
> - Never print, commit, or copy real passwords, DB passwords, API keys, or `.env` values.
> - Always verify TypeScript edits with `npx tsc --noEmit` and check real runtime/DB/schema names before writing code.
> - Never touch Office Marketplace or FM Marketplace business logic unless explicitly asked.

---

## 1. Whole-Platform Snapshot (All Pillars & Live Status as of 27 Dec 2026)

OfficeX (`https://www.officex.pro`) is a **multi-tenant CRE & FM ecosystem** built on **Next.js 16 (App Router, `src/proxy.ts` instead of `middleware.ts`) + React 19 + TypeScript + Drizzle ORM (PostgreSQL / Supabase) + Razorpay + Nodemailer SMTP**.

| Pillar / Module | Primary Routes | Real Storage | Real Code State (Honest) |
|---|---|---|---|
| **1. Rent Roll & CAM** *(Standalone Focus)* | `/operate/rent-roll`, `/properties/*`, `/operate/*`, `/portal/*`, `/approvals`, `/settings/*`, `/dashboard/*` | **39 PG tables** (`src/db/rent-roll-schema.ts`) + targeted `system_kv_store` | **Core strong (~71% overall / ~85% core flow).** Few small edge bugs remain (listed in §6). |
| **2. Office Marketplace & Broker** | `/marketplace/*`, `/public/wizard`, `/broker/*` | **12 PG tables** (`src/db/marketplace-schema.ts`) + `all_properties_master.json` (20.45 MB) | **~72% built.** Search, listings, moderation, Razorpay instant booking, LOI→Lease bridge & RERA broker KYC work. Gaps: city SEO pages are redirects, `/public/property/compare` hardcoded, legacy `/app/marketplace` mock. |
| **3. FM Marketplace & Vendor** | `/fm-marketplace/*`, `/vendor/*`, `/managed-services` | **4 PG vendor tables** + **KV** arrays (`src/lib/rfq-store.ts`) | **~50% built.** Sub-routes & vendor KYC/reviews/work logs work. Gaps: main `/fm-marketplace` directory & inline RFQ modal are hardcoded/unwired; `/api/payouts` simulates `TX-*` IDs (no Razorpay Route); `/managed-services` static marketing. |
| **4. Visitor Management SaaS** | `/vc/visitors/*`, `/vc/badges`, `/vc/dashboard`, `/pass/[token]` | **PG `vc_*` tables** (`src/db/visitor-compliance-schema.ts`) | **~85% core.** Pre-reg, QR pass, check-in/out, watchlist, PTW check, emergency roll call, retention & hardened Razorpay verify work. Gaps: no live SMS/WhatsApp gateway, legacy `/api/v1/visits*` KV duplicates remain. |
| **5. Compliance Management SaaS** | `/vc/compliance/*` (13 pages) | **PG `cm_*` tables** (`src/db/visitor-compliance-schema.ts`) | **~82% core.** All 14 PDF modules live on PG (+ PDF/DOCX text parse). Gaps: GET `/api/cm/*` lacks sub gate, `cm_capa.ownerId` overloaded as `orgId`, no image OCR, duplicate KV stores (`/api/compliance/certificates`, `/api/v1/compliance/*`). |
| **6. Helpdesk & Rooms SaaS** | `/ops/helpdesk`, `/ops/rooms`, `/ops/sla`, `/portal/helpdesk`, `/ticket/[token]` | **PG** (`src/db/helpdesk-schema.ts`) | **~80% core.** Tickets, SLA, QR zones, room bookings & broadcasts live. Gaps: verify skips `rzp.orders.fetch`; 4 sibling `/ops/*` pages (`activity`, `attendance`, `outcomes`, `contracts`) are static mocks. |
| **7. PPM & Asset Mgmt SaaS** | `/ops/ppm`, `/ops/assets` | **PG** (`src/db/ppm-schema.ts`) | **~78% core.** 52-week schedule, checklists, overdue alerts & QR asset passports live. Gaps: no `/assets/*` UI route, verify skips `rzp.orders.fetch`, no photo storage/cron. |
| **8. Auth, Pricing, Admin & Site** | `/login`, `/signup`, `/invite`, `/operate/pricing`, `/admin/*`, `/`, `/contact`, `/calq` | **Supabase Auth + PG + KV + `/tmp` OTP file** | **Core live, notable gaps:** `otp-store.ts` uses `/tmp/data/otps.json` (fragile on Vercel); SMS OTP offline; `/admin/{rbac,ai,settings}` are UI stubs; public `EnquiryForm`, `/support`, `/careers` save to `localStorage`/`setTimeout` only. |

**Pricing rules (do NOT break):**
- **Rent Roll standalone:** `/operate/rent-roll/pricing` → `₹1/sq.ft/mo`, uncapped, unlocks `commercial-suite` (Rent Roll ONLY — **must NOT unlock other 5 modules**).
- **All-in-One CAFM:** `/operate/pricing` → 3 fixed tiers (15% off annual): Essentials `₹19,999/mo` (≤25k sq.ft), Pro `₹39,999/mo` (≤1L sq.ft), Enterprise IWMS `₹79,999/mo` (≤5L sq.ft).
- **Compliance:** `₹1,500/property/mo` (15% off annual). **Visitors:** `₹1,499/building/mo`. **PPM/Helpdesk:** flat per building.
- **Test coupon (QA only — disable before public launch):** `OFFICEX001` (`100% OFF`, global, `applicablePlans: ["all"]`, sole default seeded coupon in `src/lib/subscription-billing.ts`).

---

## 2. Canonical Rent Roll End-to-End Flow (How It Actually Works Today)

```
1. AUTH & ROLE ROUTING
   /login | /signup | Google OAuth | Forgot Password (6-digit OTP) | /invite?token=…
     └─> HMAC-SHA256 HttpOnly cookie `officex_session_token` (src/lib/auth-server.ts)
     └─> /api/users/me returns workspace memberships & role dashboard:
         owner → /dashboard/owner | pm → /dashboard/pm | finance → /dashboard/finance | tenant → /portal

2. SUBSCRIPTION GATE (Free Property Tier vs Paid Financial Suite)
   ├─ Unsubscribed Owner:
   │    • CAN access /properties, /properties/registry, add properties/units/tenants,
   │      and ONLY the "Property & Lease Registry" tab on /properties/rent-roll.
   │    • BLOCKED (SubscriptionGate): /operate/rent-roll/register, /operate/invoices,
   │      /operate/billing-runs, /operate/collections, /operate/owner-statements,
   │      /operate/forecast, /operate/pnl, /operate/mis, Export CSV, KPI values.
   └─ Subscribed (`commercial-suite` or All-in-One CAFM): unlocks financial engine.

3. PROPERTY, TOWER & SPACE SETUP (ONE canonical modal: PropertyHierarchyModal.tsx)
   Entry points: /dashboard/owner, /properties, /properties/registry, /properties/rent-roll,
                 /properties/tenants, /spaces, /spaces/new (close/save → /properties/rent-roll)
   • Tab 1: Property & Towers (Single-Tenant | Multi-Tenant | Campus; SPV PAN/GSTIN/CIN/LLPIN; address autocomplete)
   • Tab 2: Spaces & Units (all 14 spaceTypeEnum values incl. retail→shop, warehouse, shed, desk, suite)
     - 3 occupancy modes: `vacant` | `occupied` | `occupied_self` (saved in `source_row_id` JSON as "Self-Occupied / Offline")
     - Unit deletion blocked with HTTP 409 (`ACTIVE_LEASE_LINKED`) if active/future/notice/holding_over lease exists.
     - Wizard draft hook (`src/lib/rent-roll/wizard-draft.ts`) skips auto-opening when URL has `?tab=`, `?view=`, or `?id=`.
   • Bulk Import (ONE live importer: RentRollExcelImporterModal.tsx → POST /api/rent-roll/bulk-import):
     - 49-column template (includes 5 RR-62 fields: Lease Type, Possession Date, RCD, MG Rent, Turnover Share % + 13 optional).
     - Live Step 3 Preview validates PAN/GSTIN/CIN/LLPIN/PIN/phone/area/RCD + intra-batch overlaps before upload.
     - Runs in a single `db.transaction` (`maxDuration = 300`); preserves vacant rows; saves `trade_name`; sanitizes SQL errors.
     - Seat-based units allow DIFFERENT tenants concurrently, while blocking duplicate overlapping leases for the SAME tenant.

4. TENANTS / OCCUPANTS (/properties/tenants, alias /occupants)
   • Legal Name + distinct Trade Name + PAN + GSTIN (same PAN with different-state GSTIN allowed for multi-branch) + CIN/LLPIN.
   • Counterparty Guard: Owner cannot lease to self (matching email/phone/PAN/GSTIN → HTTP 400).
   • `GET /api/rent-roll/tenants` omits `invite_token`; signed opaque `/invite?token=…` issued only on POST/invite action.
   • Golden Rule: Rent NEVER lives on the Space/Unit — it always lives on the Lease Contract (`contract` + `contract_space` + `contract_charge` + `rent_step`).

5. CONTRACTS, APPROVALS, BILLING, PAYMENTS & STATEMENTS
   • Lease terms: area / seat / hybrid / fixed / charges_only / revenue_share (MG + turnover %), fitout/RCD, escalations, deposit.
   • Maker-Checker Inbox (/approvals): Maker cannot self-approve; Leasing Manager sees `"Confidential"` for rent/rate/CAM/deposit.
   • Billing Runs (/operate/billing-runs) & Invoices (/operate/invoices): CGST/SGST vs IGST (SAC 997212/997221), TDS default 10% (194-I) / 2% (194-C), Credit/Debit Notes (/operate/credit-notes).
   • Tenant Portal (/portal/* — 10 isolated pages): own lease, GST invoices (HTML print-to-PDF), NEFT/RTGS UTR or Razorpay checkout, disputes, docs, helpdesk, sub-users. Auto-kicks to `/login?reason=property_deleted` if property purged.
   • Verification & Reconciliation: /operate/payments, /operate/collections (0-30/31-60/61-90/90+ aging), /operate/sync/bank-reconcile (CSV + HDFC/ICICI VAN webhook), /operate/owner-statements, /operate/pnl, /operate/mis, /operate/forecast, /operate/stacking, /operate/exceptions, /operate/snapshots.
   • Property Delete Flow: Unit delete (409 guard) · Sold Floors (`sell_floors` change request) · Property delete queues as `pending_deletion` (Owner self-restore OR Super Admin reject/permanent purge in `/admin`).

6. TEAM ROLES, 3RD-PARTY PM DELEGATION & ERP SYNC
   • Team invites: /settings → **Team & Roles** (`POST /api/settings/users`, 19 RBAC roles, PG-persisted, property-scoped).
   • 3rd-Party PM mandates: /settings/delegation (`direct_to_owner` vs `operator_collects` + fee % + 7 rights) → PM home `/dashboard/pm`.
   • ERP Sync (/dashboard/owner/banking):
     - TallyPrime: LIVE direct XML push (`http://localhost:9000` + local Windows bridge).
     - HostBooks: 1-click CSV export + webhook POST (no self-serve API key UI inside HostBooks; live push needs Partner API docs).
```

---

## 3. Compliance & Visitor Rules (Primary vs Legacy)
- **PRIMARY (Real PostgreSQL):** `/vc/compliance/*` (`/api/cm/*`) and `/vc/visitors/*` (`/api/vc/*`).
- **LEGACY / AVOID:** `/ops/compliance` (ungated wrapper), `/properties/compliance` & `/compliance` (KV `/api/compliance/certificates`), `/api/v1/compliance/*` (KV), `/api/v1/visits*` (KV).

---

## 4. Deleted / Retired Files & Routes (NEVER Recreate or Link To!)
Already deleted from the repo:
- `src/app/onboarding/` *(removed from `src/proxy.ts` & `permissions.ts` too)*
- `src/app/profile/complete/` *(6,698-line duplicate wizard)*
- `src/app/operate/imports/`, `src/app/import/`, `src/components/rent-roll/DataImportView.tsx`
- `src/app/properties/[id]/buildings/new/`
- `src/components/rent-roll/ContractWizardModal.tsx` *(1,776 lines)*
- `src/components/rent-roll/MasterDataModal.tsx` *(657 lines)*
- `src/app/api/rent-roll/onboarding-commit/route.ts` *(541 lines)*
- `src/app/properties/add/`, `src/app/properties/organization/`, `src/app/rent-roll/`
- `OfficeX_Bulk_Rent_Roll_Template_10_Properties.xlsx` *(exact duplicate)*, `.officex_subscriptions.json`

---

## 5. Known Remaining Gaps / Real Bugs (Be Honest — Do NOT Claim Fixed Until Patched!)
- **Rent Roll logged-in leftovers:**
  1. `bulk-import/route.ts`: no max row cap; sets `contract_status = "active"` & `space = "occupied"` immediately even though `approval_status = "submitted"` (`RR-49`); overlap check ignores secondary `contract_space` units.
  2. `GET /api/settings/users`: builds `inviteUrl` but omits `invite_url` in JSON response (`Copy Invite` vanishes after refresh).
  3. `GET /api/billing-runs`: `.limit(50)` vs `1000` on POST; `.find()` grabs 1 invoice per contract in Split Mode; UI labels total `"Rent Invoices"`.
  4. `api/invoices/**` and `api/billing-runs/**` don't call `writeRentRollAuditLog`.
  5. 4 CSV exports miss `\uFEFF` UTF-8 BOM (`properties/rent-roll/page.tsx:473`, `api/mis/export/route.ts:397`, `api/settings/audit/route.ts:127`, `reporting/mis/page.tsx:367`).
  6. Legacy `/reporting/mis/page.tsx` still has hardcoded mock numbers (use `/operate/mis`).
  7. Duplicate PG-vs-KV endpoints still coexist: meter readings, snapshots, seat counts, CAM pools.
  8. `Sidebar.tsx` still links to redirect stubs (`/operate/seats`, `/portal/contracts`).
- **Two public Rent Roll pages (`/operate/rent-roll`, `/operate/rent-roll/pricing`):**
  - `RentRollPricingTable.tsx` shows stale `localStorage` `✓ Signed In` badge when signed out; Subscribe button omits GST; silent `10,000` snap; tablet `768–1023px` nav dead zone; contradicting FAQs; `/compliance` footer link redirects to login; `app.officex.in` typo; missing page metadata/a11y tags; `CountryPhoneInput` ALL-CAPS label.
- **Security / Infra / Phase 2:**
  - Hardcoded DB password literal in 5 files (`run-migration.ts`, `db/index.ts`, `apply-p0-migration.ts`, `admin-db.ts`, `cloud-db-sync.ts`) — rotate & move to env vars.
  - Global `Access-Control-Allow-Origin: *` and missing `crons` array in `vercel.json`.
  - No object storage (`supabase.storage`), no binary PDF lib (HTML print-to-PDF), no live SMS/WhatsApp gateway, no e-Invoicing/IRN, no image OCR, no Mobile App (16 WO modules).

---

## 6. Authoritative Reference Files in Repo
- **Master Progress & Sign-Off Sheet (78 items, 7 tabs):** `OfficeX_Master_Progress_and_SignOff_Tracker.xlsx`
- **Senior QA E2E Playbook (15 pages):** `OfficeX_Rent_Roll_Senior_QA_E2E_Flow_Playbook.pdf`
- **238-Scenario Rent Roll QA Sheet:** `OfficeX_Rent_Roll_E2E_Master_QA_Checklist.xlsx` & `test-templates/imp-testing/`
- **Complete File Map (1,101 files):** `OFFICEX_FULL_CODEBASE_INDEX.md`
- **Tally Setup Guide:** `OfficeX_TallyPrime_Integration_Guide.pdf`
- **DB Schemas:** `src/db/rent-roll-schema.ts`, `src/db/marketplace-schema.ts`, `src/db/visitor-compliance-schema.ts`, `src/db/helpdesk-schema.ts`, `src/db/ppm-schema.ts`, `src/db/schema.ts`
- **Auth & Edge Proxy:** `src/proxy.ts`, `src/lib/auth-server.ts`, `src/lib/rent-roll/auth-context.ts`, `src/lib/rent-roll/permissions.ts`
- **Core Rent Roll UI:** `PropertyHierarchyModal.tsx`, `PropertyDetailModal.tsx`, `RentRollExcelImporterModal.tsx`, `RentRollPricingTable.tsx`
