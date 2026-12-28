# OfficeX — Full Codebase Master Index

> Generated: `2026-12-26T06:11:25.325Z`  
> Root: `c:/one drive folder/Desktop/scalezix/OFFICEX`  
> **Note:** Excludes `node_modules`, `.next`, `.git`, `.agents`, and all `.env*` / key files for safety. Contains **every** source file, route, API endpoint, database table, enum, component, lib module, and project asset indexed in one single file.

## 1. Executive Summary & Metrics

| Metric | Count |
| :--- | ---: |
| Total Indexed Files (excl. ignored/secrets) | **1101** |
| Total `src/` Source Files | **770** |
| Total `src/` Lines of Code | **281,648** |
| Total `src/` Size | **11.89 MB** |
| App Router Pages (`page.tsx`) | **266** |
| App Router Layouts (`layout.tsx`) | **22** |
| API Endpoints (`route.ts`) | **286** |
| UI Components (`src/components/**`) | **84** |
| Library / Engine Modules (`src/lib/**`) | **90** |
| Database Schema & Helper Files (`src/db/**`) | **10** |

### Top-Level Folder Breakdown

| Folder | Files | Lines | Size |
| :--- | ---: | ---: | ---: |
| `src` | 770 | 281,648 | 11.89 MB |
| `public` | 87 | 0 | 21.05 MB |
| `scratch` | 62 | 8,013 | 655.0 KB |
| `client response` | 34 | 0 | 11.10 MB |
| `.gsd` | 29 | 2,738 | 57.3 KB |
| `(root)` | 28 | 16,194 | 1.07 MB |
| `.agent` | 27 | 4,936 | 125.1 KB |
| `drizzle` | 19 | 42,192 | 1.14 MB |
| `office marketplace data` | 17 | 40,407 | 94.67 MB |
| `documents` | 12 | 792 | 2.16 MB |
| `scripts` | 5 | 4,811 | 194.9 KB |
| `data` | 4 | 167 | 4.0 KB |
| `adapters` | 3 | 302 | 6.8 KB |
| `extracted_media` | 3 | 0 | 1.36 MB |
| `.gemini` | 1 | 68 | 1.9 KB |

## 2. Tech Stack & Scripts (`package.json`)

- **Project:** `officex-app` (`v0.1.0`)
- **Key Dependencies:** `@supabase/supabase-js@^2.112.3`, `@types/bcryptjs@^2.4.6`, `@types/leaflet@^1.9.22`, `@types/qrcode@^1.5.6`, `bcryptjs@^3.0.3`, `dotenv@^17.4.2`, `drizzle-orm@^0.45.2`, `exceljs@^4.4.0`, `jsqr@^1.4.0`, `leaflet@^1.9.4`, `lucide-react@^1.33.0`, `mammoth@^1.13.0`, `next@16.2.10`, `nodemailer@^10.0.10`, `pdf-parse@^2.4.5`, `pg@^8.23.0`, `qrcode@^1.5.4`, `razorpay@^2.9.8`, `react@19.2.4`, `react-dom@19.2.4`, `xlsx@^0.18.5`

### NPM Scripts
| Script | Command |
| :--- | :--- |
| `dev` | `node --max-http-header-size=32768 node_modules/next/dist/bin/next dev` |
| `dev:https` | `node --max-http-header-size=32768 node_modules/next/dist/bin/next dev --experimental-https` |
| `build` | `next build` |
| `start` | `next start` |
| `lint` | `eslint` |

## 3. Architecture Overview (Core Modules)

- **Auth & RBAC:** `src/proxy.ts`, `src/lib/rent-roll/auth-context.ts`, `src/lib/auth-storage.ts`, `src/lib/admin-otp-store.ts`, `src/app/login/**`, `src/app/signup/**`, `src/app/admin/login/**`
- **Subscriptions & Billing:** `src/lib/subscription/**`, `src/lib/subscription-billing.ts`, `src/lib/vc-entitlements.ts`, Razorpay checkout & verify routes
- **Rent Roll & Lease-to-Cash Engine:** `src/app/properties/**`, `src/app/operate/rent-roll/**`, `src/components/rent-roll/**`, `src/lib/rent-roll/**`, `src/app/api/rent-roll/**`, `src/app/api/invoices/**`, `src/app/api/payments/**`
- **ERP & Accounting Integrations:** TallyPrime XML (`localhost:9000`), HostBooks CSV + Webhook (`src/lib/rent-roll/hostbooks-sync.ts`), Zoho Books
- **Compliance Management Suite:** Primary workspace `src/app/vc/compliance/**` (13 pages, PostgreSQL `/api/cm/*`), legacy Statutory Vault `src/app/properties/compliance/**`, `src/components/compliance/**`, `src/lib/cm-*.ts`
- **Visitor Management:** `src/app/vc/**`, `src/app/operate/visitors/**`, `src/lib/vc-*.ts`, `src/app/api/vc/**`
- **PPM / Helpdesk / Facility Ops:** `src/app/ops/**`, `src/app/operate/ppm/**`, `src/app/operate/helpdesk/**`
- **Tenant Portal:** `src/app/portal/**`, `src/app/api/portal/**`
- **Super Admin Console:** `src/app/admin/**`, `src/app/api/admin/**`
- **Marketplace & Marketing:** `src/app/page.tsx`, `src/app/marketplace/**`, `src/app/pricing/**`, `src/app/operate/**`, `src/components/marketing/**`

## 4. App Router Layouts (22)

| Route Scope | File | Lines | Size | Exports |
| :--- | :--- | ---: | ---: | :--- |
| `/admin` | `src/app/admin/layout.tsx` | 235 | 8.9 KB | PortalLayout |
| `/audiences` | `src/app/audiences/layout.tsx` | 15 | 431 B | metadata, AudiencesLayout |
| `/contact` | `src/app/contact/layout.tsx` | 15 | 362 B | metadata, ContactLayout |
| `/dashboard` | `src/app/dashboard/layout.tsx` | 154 | 5.4 KB | DashboardLayout |
| `/intelligence` | `src/app/intelligence/layout.tsx` | 15 | 391 B | metadata, IntelligenceLayout |
| `/` | `src/app/layout.tsx` | 52 | 1.5 KB | metadata, viewport, RootLayout |
| `/login` | `src/app/login/layout.tsx` | 39 | 863 B | metadata, viewport, LoginLayout |
| `/manage` | `src/app/manage/layout.tsx` | 15 | 379 B | metadata, ManageLayout |
| `/managed-services` | `src/app/managed-services/layout.tsx` | 15 | 389 B | metadata, ManagedServicesLayout |
| `/marketplace` | `src/app/marketplace/layout.tsx` | 15 | 446 B | metadata, MarketplaceLayout |
| `/operate` | `src/app/operate/layout.tsx` | 151 | 4.9 KB | OperateLayout |
| `/ops` | `src/app/ops/layout.tsx` | 44 | 1.3 KB | PortalLayout |
| `/platform` | `src/app/platform/layout.tsx` | 15 | 399 B | metadata, PlatformLayout |
| `/portal` | `src/app/portal/layout.tsx` | 791 | 35.7 KB | TenantPortalLayout |
| `/pricing` | `src/app/pricing/layout.tsx` | 15 | 409 B | metadata, PricingLayout |
| `/properties/rent-roll` | `src/app/properties/rent-roll/layout.tsx` | 15 | 311 B | metadata, RentRollLayout |
| `/reporting` | `src/app/reporting/layout.tsx` | 44 | 1.3 KB | PortalLayout |
| `/resources` | `src/app/resources/layout.tsx` | 15 | 395 B | metadata, ResourcesLayout |
| `/settings` | `src/app/settings/layout.tsx` | 39 | 1.2 KB | SettingsLayout |
| `/signup` | `src/app/signup/layout.tsx` | 39 | 901 B | metadata, viewport, SignupLayout |
| `/vc` | `src/app/vc/layout.tsx` | 1099 | 44.8 KB | VisitorComplianceLayout |
| `/vendor` | `src/app/vendor/layout.tsx` | 40 | 1.0 KB | PortalLayout |

## 5. All App Router Pages (266)

| Route | File | Lines | Size |
| :--- | :--- | ---: | ---: |
| `/about` | `src/app/about/page.tsx` | 100 | 5.1 KB |
| `/admin/ai` | `src/app/admin/ai/page.tsx` | 200 | 9.1 KB |
| `/admin/audit` | `src/app/admin/audit/page.tsx` | 6 | 136 B |
| `/admin/escrow` | `src/app/admin/escrow/page.tsx` | 270 | 13.0 KB |
| `/admin/kyc` | `src/app/admin/kyc/page.tsx` | 374 | 17.7 KB |
| `/admin/login` | `src/app/admin/login/page.tsx` | 455 | 17.6 KB |
| `/admin/logs` | `src/app/admin/logs/page.tsx` | 193 | 8.5 KB |
| `/admin` | `src/app/admin/page.tsx` | 7712 | 436.9 KB |
| `/admin/rbac` | `src/app/admin/rbac/page.tsx` | 183 | 7.9 KB |
| `/admin/settings` | `src/app/admin/settings/page.tsx` | 211 | 9.4 KB |
| `/admin/users` | `src/app/admin/users/page.tsx` | 450 | 22.7 KB |
| `/app/marketplace` | `src/app/app/marketplace/page.tsx` | 215 | 10.5 KB |
| `/approvals` | `src/app/approvals/page.tsx` | 1655 | 75.6 KB |
| `/audiences/fm` | `src/app/audiences/fm/page.tsx` | 124 | 5.6 KB |
| `/audiences/investors` | `src/app/audiences/investors/page.tsx` | 124 | 5.7 KB |
| `/audiences/it` | `src/app/audiences/it/page.tsx` | 181 | 8.3 KB |
| `/audiences/occupiers` | `src/app/audiences/occupiers/page.tsx` | 124 | 5.6 KB |
| `/audiences/owners` | `src/app/audiences/owners/page.tsx` | 131 | 5.9 KB |
| `/audiences/vendors` | `src/app/audiences/vendors/page.tsx` | 125 | 5.6 KB |
| `/billing` | `src/app/billing/page.tsx` | 2 | 59 B |
| `/billing/runs` | `src/app/billing/runs/page.tsx` | 4 | 96 B |
| `/broker` | `src/app/broker/page.tsx` | 504 | 27.6 KB |
| `/broker/register` | `src/app/broker/register/page.tsx` | 373 | 18.4 KB |
| `/calq` | `src/app/calq/page.tsx` | 8 | 151 B |
| `/careers` | `src/app/careers/page.tsx` | 692 | 34.9 KB |
| `/collections` | `src/app/collections/page.tsx` | 2 | 58 B |
| `/compliance` | `src/app/compliance/page.tsx` | 315 | 15.6 KB |
| `/contact` | `src/app/contact/page.tsx` | 118 | 5.5 KB |
| `/contracts/[id]` | `src/app/contracts/[id]/page.tsx` | 65 | 2.5 KB |
| `/contracts/expiry` | `src/app/contracts/expiry/page.tsx` | 2 | 55 B |
| `/contracts/new` | `src/app/contracts/new/page.tsx` | 24 | 784 B |
| `/contracts` | `src/app/contracts/page.tsx` | 345 | 15.9 KB |
| `/coworking-space/[city]` | `src/app/coworking-space/[city]/page.tsx` | 11 | 279 B |
| `/credit-notes` | `src/app/credit-notes/page.tsx` | 6 | 136 B |
| `/dashboard/finance` | `src/app/dashboard/finance/page.tsx` | 923 | 41.0 KB |
| `/dashboard/fm` | `src/app/dashboard/fm/page.tsx` | 549 | 23.5 KB |
| `/dashboard/leasing` | `src/app/dashboard/leasing/page.tsx` | 625 | 26.9 KB |
| `/dashboard/owner/banking` | `src/app/dashboard/owner/banking/page.tsx` | 1881 | 87.3 KB |
| `/dashboard/owner` | `src/app/dashboard/owner/page.tsx` | 1782 | 85.1 KB |
| `/dashboard` | `src/app/dashboard/page.tsx` | 1036 | 49.8 KB |
| `/dashboard/pm` | `src/app/dashboard/pm/page.tsx` | 1312 | 62.3 KB |
| `/dashboard/today` | `src/app/dashboard/today/page.tsx` | 444 | 18.2 KB |
| `/day-pass/[city]` | `src/app/day-pass/[city]/page.tsx` | 11 | 271 B |
| `/deals` | `src/app/deals/page.tsx` | 2 | 56 B |
| `/demo` | `src/app/demo/page.tsx` | 171 | 8.2 KB |
| `/deposits` | `src/app/deposits/page.tsx` | 2 | 55 B |
| `/discover` | `src/app/discover/page.tsx` | 180 | 9.3 KB |
| `/disputes` | `src/app/disputes/page.tsx` | 2 | 55 B |
| `/escalations` | `src/app/escalations/page.tsx` | 6 | 155 B |
| `/exceptions` | `src/app/exceptions/page.tsx` | 2 | 57 B |
| `/faq` | `src/app/faq/page.tsx` | 187 | 8.3 KB |
| `/flex/centres/[id]` | `src/app/flex/centres/[id]/page.tsx` | 2 | 58 B |
| `/flex/centres` | `src/app/flex/centres/page.tsx` | 2 | 58 B |
| `/fm-marketplace/compare` | `src/app/fm-marketplace/compare/page.tsx` | 499 | 21.1 KB |
| `/fm-marketplace/create-rfq` | `src/app/fm-marketplace/create-rfq/page.tsx` | 315 | 15.0 KB |
| `/fm-marketplace` | `src/app/fm-marketplace/page.tsx` | 2214 | 110.7 KB |
| `/fm-marketplace/payments` | `src/app/fm-marketplace/payments/page.tsx` | 223 | 9.8 KB |
| `/fm-marketplace/quotations` | `src/app/fm-marketplace/quotations/page.tsx` | 266 | 11.6 KB |
| `/fm-marketplace/ratings` | `src/app/fm-marketplace/ratings/page.tsx` | 265 | 11.3 KB |
| `/fm-marketplace/rfq` | `src/app/fm-marketplace/rfq/page.tsx` | 254 | 11.2 KB |
| `/fm-marketplace/work-orders` | `src/app/fm-marketplace/work-orders/page.tsx` | 364 | 15.8 KB |
| `/forecast` | `src/app/forecast/page.tsx` | 6 | 129 B |
| `/head-leases` | `src/app/head-leases/page.tsx` | 6 | 134 B |
| `/intelligence` | `src/app/intelligence/page.tsx` | 259 | 12.7 KB |
| `/invite` | `src/app/invite/page.tsx` | 1180 | 59.7 KB |
| `/leasing/commissions` | `src/app/leasing/commissions/page.tsx` | 6 | 133 B |
| `/leasing/leads` | `src/app/leasing/leads/page.tsx` | 6 | 127 B |
| `/leasing/listings` | `src/app/leasing/listings/page.tsx` | 6 | 129 B |
| `/leasing/loi` | `src/app/leasing/loi/page.tsx` | 6 | 142 B |
| `/leasing/visits` | `src/app/leasing/visits/page.tsx` | 6 | 128 B |
| `/list-space` | `src/app/list-space/page.tsx` | 2 | 58 B |
| `/login` | `src/app/login/page.tsx` | 43 | 1.2 KB |
| `/manage` | `src/app/manage/page.tsx` | 297 | 14.5 KB |
| `/managed-office/[city]` | `src/app/managed-office/[city]/page.tsx` | 11 | 276 B |
| `/managed-services` | `src/app/managed-services/page.tsx` | 870 | 48.5 KB |
| `/mandates` | `src/app/mandates/page.tsx` | 6 | 129 B |
| `/marketplace/[slug]` | `src/app/marketplace/[slug]/page.tsx` | 137 | 6.0 KB |
| `/marketplace/calq` | `src/app/marketplace/calq/page.tsx` | 37 | 1.2 KB |
| `/marketplace/compare` | `src/app/marketplace/compare/page.tsx` | 12 | 362 B |
| `/marketplace/create-rfq` | `src/app/marketplace/create-rfq/page.tsx` | 6 | 152 B |
| `/marketplace/dashboard` | `src/app/marketplace/dashboard/page.tsx` | 2293 | 115.1 KB |
| `/marketplace/list-space` | `src/app/marketplace/list-space/page.tsx` | 1519 | 77.7 KB |
| `/marketplace/my-requests` | `src/app/marketplace/my-requests/page.tsx` | 378 | 19.4 KB |
| `/marketplace` | `src/app/marketplace/page.tsx` | 1526 | 78.1 KB |
| `/marketplace/payments` | `src/app/marketplace/payments/page.tsx` | 6 | 149 B |
| `/marketplace/quotations` | `src/app/marketplace/quotations/page.tsx` | 6 | 153 B |
| `/marketplace/ratings` | `src/app/marketplace/ratings/page.tsx` | 6 | 147 B |
| `/marketplace/requirement` | `src/app/marketplace/requirement/page.tsx` | 8 | 183 B |
| `/marketplace/rfq` | `src/app/marketplace/rfq/page.tsx` | 6 | 139 B |
| `/marketplace/search` | `src/app/marketplace/search/page.tsx` | 1915 | 97.7 KB |
| `/marketplace/work-orders` | `src/app/marketplace/work-orders/page.tsx` | 6 | 154 B |
| `/mis` | `src/app/mis/page.tsx` | 6 | 119 B |
| `/occupancy` | `src/app/occupancy/page.tsx` | 2 | 55 B |
| `/occupants` | `src/app/occupants/page.tsx` | 2 | 57 B |
| `/operate/billing-runs` | `src/app/operate/billing-runs/page.tsx` | 561 | 23.2 KB |
| `/operate/cam-pools` | `src/app/operate/cam-pools/page.tsx` | 612 | 26.0 KB |
| `/operate/collections` | `src/app/operate/collections/page.tsx` | 946 | 45.1 KB |
| `/operate/compliance` | `src/app/operate/compliance/page.tsx` | 499 | 23.7 KB |
| `/operate/contracts/new` | `src/app/operate/contracts/new/page.tsx` | 6 | 169 B |
| `/operate/credit-notes` | `src/app/operate/credit-notes/page.tsx` | 693 | 30.0 KB |
| `/operate/deposits` | `src/app/operate/deposits/page.tsx` | 652 | 29.1 KB |
| `/operate/disputes` | `src/app/operate/disputes/page.tsx` | 854 | 38.5 KB |
| `/operate/escalations` | `src/app/operate/escalations/page.tsx` | 869 | 39.0 KB |
| `/operate/exceptions` | `src/app/operate/exceptions/page.tsx` | 334 | 13.5 KB |
| `/operate/flex` | `src/app/operate/flex/page.tsx` | 227 | 13.6 KB |
| `/operate/flex/pricing-plans` | `src/app/operate/flex/pricing-plans/page.tsx` | 2 | 61 B |
| `/operate/forecast` | `src/app/operate/forecast/page.tsx` | 306 | 13.2 KB |
| `/operate/head-leases` | `src/app/operate/head-leases/page.tsx` | 676 | 32.6 KB |
| `/operate/helpdesk` | `src/app/operate/helpdesk/page.tsx` | 700 | 34.5 KB |
| `/operate/invoices` | `src/app/operate/invoices/page.tsx` | 637 | 28.0 KB |
| `/operate/lease-crm` | `src/app/operate/lease-crm/page.tsx` | 665 | 29.3 KB |
| `/operate/mandates` | `src/app/operate/mandates/page.tsx` | 406 | 17.5 KB |
| `/operate/meters` | `src/app/operate/meters/page.tsx` | 2 | 56 B |
| `/operate/mis` | `src/app/operate/mis/page.tsx` | 423 | 20.5 KB |
| `/operate/owner-statements` | `src/app/operate/owner-statements/page.tsx` | 552 | 25.2 KB |
| `/operate` | `src/app/operate/page.tsx` | 723 | 36.8 KB |
| `/operate/payments` | `src/app/operate/payments/page.tsx` | 837 | 37.4 KB |
| `/operate/pnl` | `src/app/operate/pnl/page.tsx` | 324 | 13.8 KB |
| `/operate/ppm` | `src/app/operate/ppm/page.tsx` | 414 | 20.1 KB |
| `/operate/pricing` | `src/app/operate/pricing/page.tsx` | 331 | 16.2 KB |
| `/operate/renewals` | `src/app/operate/renewals/page.tsx` | 408 | 17.5 KB |
| `/operate/rent-roll` | `src/app/operate/rent-roll/page.tsx` | 649 | 36.3 KB |
| `/operate/rent-roll/pricing` | `src/app/operate/rent-roll/pricing/page.tsx` | 353 | 18.1 KB |
| `/operate/rent-roll/register` | `src/app/operate/rent-roll/register/page.tsx` | 1383 | 55.9 KB |
| `/operate/retail-sales` | `src/app/operate/retail-sales/page.tsx` | 247 | 10.1 KB |
| `/operate/seat-counts` | `src/app/operate/seat-counts/page.tsx` | 2 | 61 B |
| `/operate/seats` | `src/app/operate/seats/page.tsx` | 6 | 129 B |
| `/operate/snapshots` | `src/app/operate/snapshots/page.tsx` | 266 | 11.1 KB |
| `/operate/stacking` | `src/app/operate/stacking/page.tsx` | 629 | 30.6 KB |
| `/operate/subscription` | `src/app/operate/subscription/page.tsx` | 1184 | 58.2 KB |
| `/operate/sync/bank-reconcile` | `src/app/operate/sync/bank-reconcile/page.tsx` | 258 | 11.6 KB |
| `/operate/sync/tally` | `src/app/operate/sync/tally/page.tsx` | 354 | 17.1 KB |
| `/operate/visitors` | `src/app/operate/visitors/page.tsx` | 521 | 26.5 KB |
| `/operations/meters` | `src/app/operations/meters/page.tsx` | 693 | 29.5 KB |
| `/operations` | `src/app/operations/page.tsx` | 214 | 11.0 KB |
| `/operations/seat-counts` | `src/app/operations/seat-counts/page.tsx` | 586 | 24.8 KB |
| `/operator/clients` | `src/app/operator/clients/page.tsx` | 2 | 55 B |
| `/operator/statements` | `src/app/operator/statements/page.tsx` | 2 | 63 B |
| `/ops/activity` | `src/app/ops/activity/page.tsx` | 214 | 9.0 KB |
| `/ops/assets` | `src/app/ops/assets/page.tsx` | 788 | 34.5 KB |
| `/ops/attendance` | `src/app/ops/attendance/page.tsx` | 134 | 6.4 KB |
| `/ops/compliance` | `src/app/ops/compliance/page.tsx` | 9 | 277 B |
| `/ops/contracts` | `src/app/ops/contracts/page.tsx` | 181 | 7.8 KB |
| `/ops/helpdesk` | `src/app/ops/helpdesk/page.tsx` | 1411 | 56.5 KB |
| `/ops/outcomes` | `src/app/ops/outcomes/page.tsx` | 113 | 6.3 KB |
| `/ops` | `src/app/ops/page.tsx` | 346 | 14.7 KB |
| `/ops/ppm` | `src/app/ops/ppm/page.tsx` | 839 | 34.3 KB |
| `/ops/rooms` | `src/app/ops/rooms/page.tsx` | 519 | 19.6 KB |
| `/ops/sla` | `src/app/ops/sla/page.tsx` | 257 | 9.8 KB |
| `/ops/visitors` | `src/app/ops/visitors/page.tsx` | 9 | 271 B |
| `/owner-statements` | `src/app/owner-statements/page.tsx` | 2 | 63 B |
| `/` | `src/app/page.tsx` | 2153 | 108.6 KB |
| `/pass/[token]` | `src/app/pass/[token]/page.tsx` | 248 | 8.9 KB |
| `/payments/[id]/allocate` | `src/app/payments/[id]/allocate/page.tsx` | 520 | 21.9 KB |
| `/payments` | `src/app/payments/page.tsx` | 2 | 55 B |
| `/platform` | `src/app/platform/page.tsx` | 234 | 11.5 KB |
| `/pnl` | `src/app/pnl/page.tsx` | 6 | 119 B |
| `/portal/contract` | `src/app/portal/contract/page.tsx` | 412 | 18.6 KB |
| `/portal/contracts` | `src/app/portal/contracts/page.tsx` | 6 | 128 B |
| `/portal/disputes` | `src/app/portal/disputes/page.tsx` | 584 | 25.9 KB |
| `/portal/documents` | `src/app/portal/documents/page.tsx` | 376 | 15.8 KB |
| `/portal/helpdesk` | `src/app/portal/helpdesk/page.tsx` | 390 | 14.3 KB |
| `/portal/invoices` | `src/app/portal/invoices/page.tsx` | 1830 | 87.9 KB |
| `/portal` | `src/app/portal/page.tsx` | 1511 | 77.7 KB |
| `/portal/payments` | `src/app/portal/payments/page.tsx` | 545 | 25.7 KB |
| `/portal/profile` | `src/app/portal/profile/page.tsx` | 306 | 12.9 KB |
| `/portal/sub-users` | `src/app/portal/sub-users/page.tsx` | 6 | 126 B |
| `/portfolio` | `src/app/portfolio/page.tsx` | 6 | 129 B |
| `/pricing` | `src/app/pricing/page.tsx` | 535 | 27.6 KB |
| `/privacy` | `src/app/privacy/page.tsx` | 248 | 12.7 KB |
| `/profile` | `src/app/profile/page.tsx` | 757 | 31.9 KB |
| `/properties/add` | `src/app/properties/add/page.tsx` | 6 | 129 B |
| `/properties/banking` | `src/app/properties/banking/page.tsx` | 269 | 11.1 KB |
| `/properties/compliance` | `src/app/properties/compliance/page.tsx` | 353 | 17.0 KB |
| `/properties/organization` | `src/app/properties/organization/page.tsx` | 6 | 140 B |
| `/properties` | `src/app/properties/page.tsx` | 489 | 24.5 KB |
| `/properties/registry` | `src/app/properties/registry/page.tsx` | 1496 | 78.6 KB |
| `/properties/rent-roll` | `src/app/properties/rent-roll/page.tsx` | 2007 | 106.3 KB |
| `/properties/tenants` | `src/app/properties/tenants/page.tsx` | 1513 | 83.7 KB |
| `/property` | `src/app/property/page.tsx` | 6 | 125 B |
| `/public/property/[id]` | `src/app/public/property/[id]/page.tsx` | 157 | 6.8 KB |
| `/public/property/compare` | `src/app/public/property/compare/page.tsx` | 85 | 3.5 KB |
| `/public/search/[id]` | `src/app/public/search/[id]/page.tsx` | 12 | 311 B |
| `/public/search` | `src/app/public/search/page.tsx` | 37 | 1.2 KB |
| `/public/wizard` | `src/app/public/wizard/page.tsx` | 538 | 24.2 KB |
| `/renewals` | `src/app/renewals/page.tsx` | 2 | 55 B |
| `/rent-roll` | `src/app/rent-roll/page.tsx` | 2 | 65 B |
| `/reporting/ai` | `src/app/reporting/ai/page.tsx` | 262 | 11.9 KB |
| `/reporting/esg` | `src/app/reporting/esg/page.tsx` | 261 | 12.8 KB |
| `/reporting/financials` | `src/app/reporting/financials/page.tsx` | 172 | 6.8 KB |
| `/reporting/mis` | `src/app/reporting/mis/page.tsx` | 1153 | 57.9 KB |
| `/reporting` | `src/app/reporting/page.tsx` | 6 | 137 B |
| `/reporting/utilities` | `src/app/reporting/utilities/page.tsx` | 263 | 11.3 KB |
| `/reports/forecast` | `src/app/reports/forecast/page.tsx` | 2 | 55 B |
| `/reports/mis` | `src/app/reports/mis/page.tsx` | 2 | 52 B |
| `/reports` | `src/app/reports/page.tsx` | 163 | 7.3 KB |
| `/reports/pnl` | `src/app/reports/pnl/page.tsx` | 2 | 50 B |
| `/reports/snapshots` | `src/app/reports/snapshots/page.tsx` | 2 | 56 B |
| `/resources/[slug]` | `src/app/resources/[slug]/page.tsx` | 365 | 17.9 KB |
| `/resources` | `src/app/resources/page.tsx` | 144 | 6.5 KB |
| `/security` | `src/app/security/page.tsx` | 233 | 11.3 KB |
| `/settings/alerts` | `src/app/settings/alerts/page.tsx` | 2 | 47 B |
| `/settings/audit` | `src/app/settings/audit/page.tsx` | 2 | 47 B |
| `/settings/billing-entities` | `src/app/settings/billing-entities/page.tsx` | 2 | 47 B |
| `/settings/charges` | `src/app/settings/charges/page.tsx` | 2 | 47 B |
| `/settings/controls` | `src/app/settings/controls/page.tsx` | 2 | 57 B |
| `/settings/delegation` | `src/app/settings/delegation/page.tsx` | 1646 | 80.4 KB |
| `/settings/meters` | `src/app/settings/meters/page.tsx` | 607 | 26.4 KB |
| `/settings/numbering` | `src/app/settings/numbering/page.tsx` | 2 | 47 B |
| `/settings/org` | `src/app/settings/org/page.tsx` | 2 | 47 B |
| `/settings/organisation` | `src/app/settings/organisation/page.tsx` | 2 | 47 B |
| `/settings` | `src/app/settings/page.tsx` | 1579 | 78.1 KB |
| `/settings/pricing-plans` | `src/app/settings/pricing-plans/page.tsx` | 510 | 20.5 KB |
| `/settings/users` | `src/app/settings/users/page.tsx` | 2 | 47 B |
| `/signup` | `src/app/signup/page.tsx` | 49 | 1.2 KB |
| `/snapshots` | `src/app/snapshots/page.tsx` | 6 | 131 B |
| `/spaces/new` | `src/app/spaces/new/page.tsx` | 21 | 607 B |
| `/spaces` | `src/app/spaces/page.tsx` | 2 | 49 B |
| `/stacking` | `src/app/stacking/page.tsx` | 2 | 55 B |
| `/support` | `src/app/support/page.tsx` | 418 | 19.9 KB |
| `/sync/bank-reconcile` | `src/app/sync/bank-reconcile/page.tsx` | 2 | 66 B |
| `/sync/tally` | `src/app/sync/tally/page.tsx` | 2 | 57 B |
| `/terms` | `src/app/terms/page.tsx` | 309 | 18.0 KB |
| `/thank-you` | `src/app/thank-you/page.tsx` | 118 | 4.7 KB |
| `/ticket/[token]` | `src/app/ticket/[token]/page.tsx` | 312 | 12.1 KB |
| `/vc/badges` | `src/app/vc/badges/page.tsx` | 309 | 12.7 KB |
| `/vc/billing` | `src/app/vc/billing/page.tsx` | 227 | 9.6 KB |
| `/vc/compliance/assets` | `src/app/vc/compliance/assets/page.tsx` | 208 | 10.3 KB |
| `/vc/compliance/audit` | `src/app/vc/compliance/audit/page.tsx` | 290 | 12.1 KB |
| `/vc/compliance/calendar` | `src/app/vc/compliance/calendar/page.tsx` | 156 | 6.6 KB |
| `/vc/compliance/capa` | `src/app/vc/compliance/capa/page.tsx` | 468 | 19.1 KB |
| `/vc/compliance/contracts` | `src/app/vc/compliance/contracts/page.tsx` | 185 | 9.5 KB |
| `/vc/compliance/evidence` | `src/app/vc/compliance/evidence/page.tsx` | 1746 | 79.8 KB |
| `/vc/compliance/incidents` | `src/app/vc/compliance/incidents/page.tsx` | 341 | 14.5 KB |
| `/vc/compliance/inspections` | `src/app/vc/compliance/inspections/page.tsx` | 299 | 13.2 KB |
| `/vc/compliance` | `src/app/vc/compliance/page.tsx` | 1322 | 63.3 KB |
| `/vc/compliance/permits` | `src/app/vc/compliance/permits/page.tsx` | 473 | 20.2 KB |
| `/vc/compliance/reports` | `src/app/vc/compliance/reports/page.tsx` | 145 | 6.5 KB |
| `/vc/compliance/risks` | `src/app/vc/compliance/risks/page.tsx` | 281 | 11.8 KB |
| `/vc/compliance/vendor` | `src/app/vc/compliance/vendor/page.tsx` | 197 | 10.2 KB |
| `/vc/dashboard` | `src/app/vc/dashboard/page.tsx` | 948 | 42.6 KB |
| `/vc/settings` | `src/app/vc/settings/page.tsx` | 831 | 41.5 KB |
| `/vc/visitors/access-events` | `src/app/vc/visitors/access-events/page.tsx` | 166 | 7.4 KB |
| `/vc/visitors/approvals` | `src/app/vc/visitors/approvals/page.tsx` | 408 | 18.7 KB |
| `/vc/visitors/check-in` | `src/app/vc/visitors/check-in/page.tsx` | 460 | 19.4 KB |
| `/vc/visitors/checkout` | `src/app/vc/visitors/checkout/page.tsx` | 295 | 12.1 KB |
| `/vc/visitors/contractor` | `src/app/vc/visitors/contractor/page.tsx` | 492 | 22.1 KB |
| `/vc/visitors/delivery` | `src/app/vc/visitors/delivery/page.tsx` | 362 | 15.7 KB |
| `/vc/visitors/emergency` | `src/app/vc/visitors/emergency/page.tsx` | 443 | 18.8 KB |
| `/vc/visitors/live` | `src/app/vc/visitors/live/page.tsx` | 356 | 15.9 KB |
| `/vc/visitors` | `src/app/vc/visitors/page.tsx` | 714 | 31.9 KB |
| `/vc/visitors/pre-register` | `src/app/vc/visitors/pre-register/page.tsx` | 821 | 36.4 KB |
| `/vc/visitors/walk-in` | `src/app/vc/visitors/walk-in/page.tsx` | 427 | 18.7 KB |
| `/vc/visitors/watchlist` | `src/app/vc/visitors/watchlist/page.tsx` | 463 | 20.1 KB |
| `/vendor` | `src/app/vendor/page.tsx` | 760 | 37.6 KB |
| `/vendor/payments` | `src/app/vendor/payments/page.tsx` | 6 | 145 B |
| `/vendor/payouts` | `src/app/vendor/payouts/page.tsx` | 194 | 8.7 KB |
| `/vendor/quote` | `src/app/vendor/quote/page.tsx` | 299 | 12.5 KB |
| `/vendor/ratings` | `src/app/vendor/ratings/page.tsx` | 6 | 142 B |
| `/vendor/register` | `src/app/vendor/register/page.tsx` | 351 | 16.6 KB |
| `/vendor/reviews` | `src/app/vendor/reviews/page.tsx` | 193 | 8.9 KB |
| `/vendor/rfqs` | `src/app/vendor/rfqs/page.tsx` | 370 | 17.0 KB |
| `/vendor/work-orders` | `src/app/vendor/work-orders/page.tsx` | 461 | 21.9 KB |
| `/virtual-office/[city]` | `src/app/virtual-office/[city]/page.tsx` | 11 | 283 B |
| `/visitor-compliance` | `src/app/visitor-compliance/page.tsx` | 141 | 6.4 KB |
| `/visitor-compliance/pricing` | `src/app/visitor-compliance/pricing/page.tsx` | 722 | 30.8 KB |

## 6. All API Routes (286)

| Endpoint | Methods | File | Lines | Size |
| :--- | :--- | :--- | ---: | ---: |
| `/api/adjustment-notes` | `GET, POST` | `src/app/api/adjustment-notes/route.ts` | 389 | 14.8 KB |
| `/api/admin/bulk-properties` | `POST` | `src/app/api/admin/bulk-properties/route.ts` | 113 | 3.5 KB |
| `/api/admin/change-requests` | `GET, POST, PATCH` | `src/app/api/admin/change-requests/route.ts` | 187 | 6.4 KB |
| `/api/admin/db` | `GET, PUT, DELETE` | `src/app/api/admin/db/route.ts` | 368 | 11.6 KB |
| `/api/admin/discounts` | `GET, POST` | `src/app/api/admin/discounts/route.ts` | 161 | 5.3 KB |
| `/api/admin/marketplace` | `GET, POST, PUT, DELETE` | `src/app/api/admin/marketplace/route.ts` | 1023 | 35.2 KB |
| `/api/admin/overview` | `GET` | `src/app/api/admin/overview/route.ts` | 71 | 2.7 KB |
| `/api/admin/pricing` | `GET, PUT` | `src/app/api/admin/pricing/route.ts` | 268 | 8.4 KB |
| `/api/admin/saas` | `GET, PUT` | `src/app/api/admin/saas/route.ts` | 772 | 27.5 KB |
| `/api/admin/security/password` | `POST` | `src/app/api/admin/security/password/route.ts` | 90 | 3.1 KB |
| `/api/admin/users` | `GET, PUT` | `src/app/api/admin/users/route.ts` | 66 | 2.0 KB |
| `/api/alerts/evaluator` | `GET, POST` | `src/app/api/alerts/evaluator/route.ts` | 54 | 1.9 KB |
| `/api/audit-logs` | `GET` | `src/app/api/audit-logs/route.ts` | 73 | 2.7 KB |
| `/api/auth/admin-otp/request` | `POST` | `src/app/api/auth/admin-otp/request/route.ts` | 74 | 2.3 KB |
| `/api/auth/admin-otp/verify` | `POST` | `src/app/api/auth/admin-otp/verify/route.ts` | 94 | 3.0 KB |
| `/api/auth/change-password` | `POST` | `src/app/api/auth/change-password/route.ts` | 188 | 5.6 KB |
| `/api/auth/code/send` | `POST` | `src/app/api/auth/code/send/route.ts` | 139 | 4.5 KB |
| `/api/auth/code/verify` | `POST` | `src/app/api/auth/code/verify/route.ts` | 261 | 8.7 KB |
| `/api/auth/discover` | `POST` | `src/app/api/auth/discover/route.ts` | 184 | 5.9 KB |
| `/api/auth/logout` | `GET, POST` | `src/app/api/auth/logout/route.ts` | 71 | 1.6 KB |
| `/api/auth/mfa/verify` | `POST` | `src/app/api/auth/mfa/verify/route.ts` | 178 | 5.7 KB |
| `/api/auth/oauth/session` | `POST` | `src/app/api/auth/oauth/session/route.ts` | 153 | 4.7 KB |
| `/api/auth/password` | `POST` | `src/app/api/auth/password/route.ts` | 292 | 10.0 KB |
| `/api/auth/recover/confirm` | `POST` | `src/app/api/auth/recover/confirm/route.ts` | 154 | 5.0 KB |
| `/api/auth/recover/request` | `POST` | `src/app/api/auth/recover/request/route.ts` | 106 | 3.3 KB |
| `/api/auth/recover/verify` | `POST` | `src/app/api/auth/recover/verify/route.ts` | 102 | 3.2 KB |
| `/api/auth/validate-tax-id` | `POST` | `src/app/api/auth/validate-tax-id/route.ts` | 277 | 10.0 KB |
| `/api/billing-runs/auto-schedule` | `GET, POST` | `src/app/api/billing-runs/auto-schedule/route.ts` | 148 | 5.4 KB |
| `/api/billing-runs` | `GET, POST` | `src/app/api/billing-runs/route.ts` | 1727 | 66.8 KB |
| `/api/broker/deals` | `GET, POST, PATCH` | `src/app/api/broker/deals/route.ts` | 354 | 13.9 KB |
| `/api/broker/register` | `GET, POST` | `src/app/api/broker/register/route.ts` | 268 | 9.3 KB |
| `/api/buildings/[id]` | `GET, PATCH, DELETE` | `src/app/api/buildings/[id]/route.ts` | 148 | 5.3 KB |
| `/api/buildings` | `GET, POST` | `src/app/api/buildings/route.ts` | 142 | 5.3 KB |
| `/api/cam-pools/[id]/true-up` | `POST` | `src/app/api/cam-pools/[id]/true-up/route.ts` | 338 | 13.0 KB |
| `/api/cam-pools` | `GET, POST` | `src/app/api/cam-pools/route.ts` | 194 | 6.7 KB |
| `/api/cm/audit` | `GET, POST, PATCH` | `src/app/api/cm/audit/route.ts` | 243 | 8.0 KB |
| `/api/cm/calendar` | `GET` | `src/app/api/cm/calendar/route.ts` | 186 | 6.4 KB |
| `/api/cm/capa` | `GET, POST` | `src/app/api/cm/capa/route.ts` | 175 | 5.0 KB |
| `/api/cm/evidence/parse` | `POST` | `src/app/api/cm/evidence/parse/route.ts` | 89 | 3.4 KB |
| `/api/cm/evidence` | `GET, POST, PATCH` | `src/app/api/cm/evidence/route.ts` | 403 | 13.4 KB |
| `/api/cm/incidents` | `GET, POST, PATCH` | `src/app/api/cm/incidents/route.ts` | 250 | 8.3 KB |
| `/api/cm/inspections` | `GET, POST, PATCH` | `src/app/api/cm/inspections/route.ts` | 347 | 11.6 KB |
| `/api/cm/obligations/extend` | `POST` | `src/app/api/cm/obligations/extend/route.ts` | 137 | 4.3 KB |
| `/api/cm/obligations` | `GET, POST, PATCH` | `src/app/api/cm/obligations/route.ts` | 368 | 12.2 KB |
| `/api/cm/permits` | `GET, POST, PATCH` | `src/app/api/cm/permits/route.ts` | 287 | 9.7 KB |
| `/api/cm/portfolio` | `GET, POST` | `src/app/api/cm/portfolio/route.ts` | 309 | 11.4 KB |
| `/api/cm/properties/checklist` | `GET, POST` | `src/app/api/cm/properties/checklist/route.ts` | 184 | 6.8 KB |
| `/api/cm/properties` | `GET, POST, PATCH, DELETE` | `src/app/api/cm/properties/route.ts` | 408 | 14.8 KB |
| `/api/cm/reminders` | `GET, POST` | `src/app/api/cm/reminders/route.ts` | 160 | 5.5 KB |
| `/api/cm/reports` | `GET` | `src/app/api/cm/reports/route.ts` | 157 | 5.3 KB |
| `/api/cm/risks` | `GET, POST, PATCH` | `src/app/api/cm/risks/route.ts` | 238 | 7.8 KB |
| `/api/collections/aging` | `GET` | `src/app/api/collections/aging/route.ts` | 41 | 1.4 KB |
| `/api/collections/dispute` | `GET, POST, PATCH` | `src/app/api/collections/dispute/route.ts` | 340 | 12.4 KB |
| `/api/collections/followup` | `POST` | `src/app/api/collections/followup/route.ts` | 117 | 4.4 KB |
| `/api/collections/occupant/[id]` | `GET` | `src/app/api/collections/occupant/[id]/route.ts` | 84 | 3.3 KB |
| `/api/collections/overdue` | `GET` | `src/app/api/collections/overdue/route.ts` | 101 | 3.8 KB |
| `/api/collections/reminder` | `POST` | `src/app/api/collections/reminder/route.ts` | 243 | 8.9 KB |
| `/api/collections/writeoff-approve` | `POST` | `src/app/api/collections/writeoff-approve/route.ts` | 87 | 2.7 KB |
| `/api/collections/writeoff-request` | `POST` | `src/app/api/collections/writeoff-request/route.ts` | 100 | 3.6 KB |
| `/api/commissions` | `GET, POST` | `src/app/api/commissions/route.ts` | 139 | 5.2 KB |
| `/api/compliance/certificates` | `GET, POST, PATCH` | `src/app/api/compliance/certificates/route.ts` | 155 | 5.9 KB |
| `/api/compliance/ppm` | `GET, PATCH` | `src/app/api/compliance/ppm/route.ts` | 29 | 1.1 KB |
| `/api/contracts/[id]/agreement-revision` | `GET, POST, PUT` | `src/app/api/contracts/[id]/agreement-revision/route.ts` | 584 | 20.4 KB |
| `/api/contracts/[id]/approve` | `POST` | `src/app/api/contracts/[id]/approve/route.ts` | 266 | 9.3 KB |
| `/api/contracts/[id]/assign` | `POST` | `src/app/api/contracts/[id]/assign/route.ts` | 113 | 4.5 KB |
| `/api/contracts/[id]/charges` | `GET, POST, DELETE` | `src/app/api/contracts/[id]/charges/route.ts` | 166 | 5.7 KB |
| `/api/contracts/[id]/documents` | `GET, POST` | `src/app/api/contracts/[id]/documents/route.ts` | 262 | 9.8 KB |
| `/api/contracts/[id]/notice` | `POST` | `src/app/api/contracts/[id]/notice/route.ts` | 165 | 5.8 KB |
| `/api/contracts/[id]/pdf` | `GET` | `src/app/api/contracts/[id]/pdf/route.ts` | 424 | 17.9 KB |
| `/api/contracts/[id]/reject` | `POST` | `src/app/api/contracts/[id]/reject/route.ts` | 126 | 3.9 KB |
| `/api/contracts/[id]/renew` | `POST` | `src/app/api/contracts/[id]/renew/route.ts` | 325 | 11.2 KB |
| `/api/contracts/[id]/rent-steps` | `GET, POST, DELETE` | `src/app/api/contracts/[id]/rent-steps/route.ts` | 206 | 6.8 KB |
| `/api/contracts/[id]` | `GET, PATCH, DELETE` | `src/app/api/contracts/[id]/route.ts` | 565 | 18.9 KB |
| `/api/contracts/[id]/submit` | `POST` | `src/app/api/contracts/[id]/submit/route.ts` | 122 | 4.4 KB |
| `/api/contracts/[id]/terminate` | `POST` | `src/app/api/contracts/[id]/terminate/route.ts` | 177 | 6.3 KB |
| `/api/contracts/parse-agreement` | `POST` | `src/app/api/contracts/parse-agreement/route.ts` | 107 | 3.7 KB |
| `/api/contracts` | `GET, POST` | `src/app/api/contracts/route.ts` | 1433 | 56.1 KB |
| `/api/cron/compliance-reminders` | `GET, POST` | `src/app/api/cron/compliance-reminders/route.ts` | 87 | 2.8 KB |
| `/api/cron/rent-roll-billing` | `GET, POST` | `src/app/api/cron/rent-roll-billing/route.ts` | 79 | 2.6 KB |
| `/api/deals/[id]/convert-to-contract` | `POST` | `src/app/api/deals/[id]/convert-to-contract/route.ts` | 155 | 5.3 KB |
| `/api/deals/[id]` | `GET, PATCH, DELETE` | `src/app/api/deals/[id]/route.ts` | 110 | 4.7 KB |
| `/api/deals` | `GET, POST` | `src/app/api/deals/route.ts` | 152 | 5.5 KB |
| `/api/deposits/interest` | `GET, POST` | `src/app/api/deposits/interest/route.ts` | 163 | 7.6 KB |
| `/api/deposits` | `GET, POST` | `src/app/api/deposits/route.ts` | 391 | 14.7 KB |
| `/api/deposits/transaction` | `POST, PUT` | `src/app/api/deposits/transaction/route.ts` | 419 | 14.8 KB |
| `/api/documents/[id]/download` | `GET` | `src/app/api/documents/[id]/download/route.ts` | 189 | 7.7 KB |
| `/api/documents/[id]` | `DELETE` | `src/app/api/documents/[id]/route.ts` | 77 | 2.3 KB |
| `/api/escalations/[id]/apply` | `POST` | `src/app/api/escalations/[id]/apply/route.ts` | 179 | 6.3 KB |
| `/api/escalations/[id]/postpone` | `POST` | `src/app/api/escalations/[id]/postpone/route.ts` | 137 | 4.6 KB |
| `/api/escalations/bulk-apply` | `POST` | `src/app/api/escalations/bulk-apply/route.ts` | 122 | 4.0 KB |
| `/api/escalations/calendar` | `GET` | `src/app/api/escalations/calendar/route.ts` | 271 | 11.1 KB |
| `/api/exceptions` | `GET` | `src/app/api/exceptions/route.ts` | 846 | 32.8 KB |
| `/api/flex/centre-pnl` | `GET` | `src/app/api/flex/centre-pnl/route.ts` | 30 | 1.0 KB |
| `/api/flex/dashboard` | `GET` | `src/app/api/flex/dashboard/route.ts` | 60 | 2.5 KB |
| `/api/flex/pricing-plans` | `GET, POST` | `src/app/api/flex/pricing-plans/route.ts` | 185 | 6.2 KB |
| `/api/flex/seats` | `GET, POST` | `src/app/api/flex/seats/route.ts` | 382 | 13.3 KB |
| `/api/flex/workspace` | `GET, POST` | `src/app/api/flex/workspace/route.ts` | 352 | 15.3 KB |
| `/api/forecast` | `GET` | `src/app/api/forecast/route.ts` | 276 | 11.3 KB |
| `/api/geocode` | `GET` | `src/app/api/geocode/route.ts` | 728 | 28.8 KB |
| `/api/head-leases` | `GET, POST` | `src/app/api/head-leases/route.ts` | 808 | 30.0 KB |
| `/api/imports/[batch_id]/approve` | `POST` | `src/app/api/imports/[batch_id]/approve/route.ts` | 73 | 2.1 KB |
| `/api/imports/[batch_id]/commit` | `POST` | `src/app/api/imports/[batch_id]/commit/route.ts` | 26 | 905 B |
| `/api/imports/[batch_id]/diff` | `GET` | `src/app/api/imports/[batch_id]/diff/route.ts` | 70 | 2.1 KB |
| `/api/imports/[batch_id]/error-file` | `GET` | `src/app/api/imports/[batch_id]/error-file/route.ts` | 75 | 2.5 KB |
| `/api/imports/[batch_id]/exceptions` | `GET, PATCH` | `src/app/api/imports/[batch_id]/exceptions/route.ts` | 83 | 2.7 KB |
| `/api/imports/[batch_id]/map` | `POST` | `src/app/api/imports/[batch_id]/map/route.ts` | 97 | 3.0 KB |
| `/api/imports/[batch_id]` | `GET` | `src/app/api/imports/[batch_id]/route.ts` | 46 | 1.4 KB |
| `/api/imports/[batch_id]/validate` | `POST` | `src/app/api/imports/[batch_id]/validate/route.ts` | 136 | 4.4 KB |
| `/api/imports/[batch_id]/void` | `POST` | `src/app/api/imports/[batch_id]/void/route.ts` | 108 | 3.5 KB |
| `/api/imports` | `GET` | `src/app/api/imports/route.ts` | 30 | 1008 B |
| `/api/imports/templates` | `GET, POST` | `src/app/api/imports/templates/route.ts` | 74 | 2.5 KB |
| `/api/imports/upload` | `POST` | `src/app/api/imports/upload/route.ts` | 125 | 4.5 KB |
| `/api/invitations` | `POST` | `src/app/api/invitations/route.ts` | 133 | 4.7 KB |
| `/api/invite/activate` | `POST` | `src/app/api/invite/activate/route.ts` | 491 | 16.7 KB |
| `/api/invite/resolve` | `GET` | `src/app/api/invite/resolve/route.ts` | 254 | 8.7 KB |
| `/api/invoices/[id]/approve` | `POST` | `src/app/api/invoices/[id]/approve/route.ts` | 203 | 7.0 KB |
| `/api/invoices/[id]/credit-note` | `POST` | `src/app/api/invoices/[id]/credit-note/route.ts` | 341 | 13.5 KB |
| `/api/invoices/[id]/pdf` | `GET` | `src/app/api/invoices/[id]/pdf/route.ts` | 999 | 38.6 KB |
| `/api/invoices/[id]/reject` | `POST` | `src/app/api/invoices/[id]/reject/route.ts` | 106 | 3.4 KB |
| `/api/invoices/[id]` | `GET, PATCH` | `src/app/api/invoices/[id]/route.ts` | 332 | 11.7 KB |
| `/api/invoices/[id]/send` | `POST` | `src/app/api/invoices/[id]/send/route.ts` | 191 | 6.8 KB |
| `/api/invoices/export-tally` | `GET` | `src/app/api/invoices/export-tally/route.ts` | 246 | 10.1 KB |
| `/api/invoices` | `GET, POST` | `src/app/api/invoices/route.ts` | 607 | 22.2 KB |
| `/api/invoicing/schedule` | `GET` | `src/app/api/invoicing/schedule/route.ts` | 104 | 3.5 KB |
| `/api/leads` | `GET, POST` | `src/app/api/leads/route.ts` | 97 | 4.0 KB |
| `/api/leasing/leads` | `GET` | `src/app/api/leasing/leads/route.ts` | 79 | 3.0 KB |
| `/api/mandates` | `GET, POST` | `src/app/api/mandates/route.ts` | 148 | 5.0 KB |
| `/api/marketplace/bookings/[id]/pass` | `GET` | `src/app/api/marketplace/bookings/[id]/pass/route.ts` | 198 | 8.5 KB |
| `/api/marketplace/bookings` | `GET, POST` | `src/app/api/marketplace/bookings/route.ts` | 305 | 11.0 KB |
| `/api/marketplace/bookings/verify` | `POST` | `src/app/api/marketplace/bookings/verify/route.ts` | 130 | 4.0 KB |
| `/api/marketplace/deals/[id]/convert-to-lease` | `POST` | `src/app/api/marketplace/deals/[id]/convert-to-lease/route.ts` | 384 | 12.5 KB |
| `/api/marketplace/deals/[id]/loi` | `GET, POST` | `src/app/api/marketplace/deals/[id]/loi/route.ts` | 389 | 13.7 KB |
| `/api/marketplace/detect-location` | `GET` | `src/app/api/marketplace/detect-location/route.ts` | 260 | 7.2 KB |
| `/api/marketplace/enquiries` | `GET, POST, PATCH` | `src/app/api/marketplace/enquiries/route.ts` | 438 | 16.9 KB |
| `/api/marketplace/list-space` | `POST` | `src/app/api/marketplace/list-space/route.ts` | 331 | 12.7 KB |
| `/api/marketplace/listings/[slug]` | `GET, PATCH` | `src/app/api/marketplace/listings/[slug]/route.ts` | 265 | 9.6 KB |
| `/api/marketplace/listings` | `GET` | `src/app/api/marketplace/listings/route.ts` | 447 | 17.4 KB |
| `/api/marketplace/my-requests` | `GET, PATCH` | `src/app/api/marketplace/my-requests/route.ts` | 185 | 6.3 KB |
| `/api/marketplace/requirements` | `GET, POST` | `src/app/api/marketplace/requirements/route.ts` | 212 | 8.0 KB |
| `/api/me/contexts` | `GET` | `src/app/api/me/contexts/route.ts` | 41 | 1.2 KB |
| `/api/me/organization` | `GET` | `src/app/api/me/organization/route.ts` | 53 | 1.7 KB |
| `/api/meters/readings` | `GET, POST` | `src/app/api/meters/readings/route.ts` | 447 | 15.2 KB |
| `/api/meters` | `GET, POST` | `src/app/api/meters/route.ts` | 359 | 11.0 KB |
| `/api/mis/export` | `GET` | `src/app/api/mis/export/route.ts` | 418 | 16.9 KB |
| `/api/multi-client/clients` | `GET` | `src/app/api/multi-client/clients/route.ts` | 51 | 1.5 KB |
| `/api/multi-client/owner-statement` | `GET` | `src/app/api/multi-client/owner-statement/route.ts` | 114 | 3.5 KB |
| `/api/notifications` | `GET, POST` | `src/app/api/notifications/route.ts` | 730 | 28.7 KB |
| `/api/occupants/[id]` | `GET, PATCH, DELETE` | `src/app/api/occupants/[id]/route.ts` | 232 | 9.0 KB |
| `/api/occupants` | `GET, POST` | `src/app/api/occupants/route.ts` | 209 | 8.3 KB |
| `/api/operations/seat-counts` | `—` | `src/app/api/operations/seat-counts/route.ts` | 2 | 56 B |
| `/api/ops/assets` | `GET, POST, PATCH, DELETE` | `src/app/api/ops/assets/route.ts` | 366 | 12.1 KB |
| `/api/ops/core-context` | `GET, POST, PATCH` | `src/app/api/ops/core-context/route.ts` | 433 | 15.5 KB |
| `/api/ops/helpdesk/broadcasts` | `GET, POST, DELETE` | `src/app/api/ops/helpdesk/broadcasts/route.ts` | 171 | 5.8 KB |
| `/api/ops/helpdesk/coupon/validate` | `POST` | `src/app/api/ops/helpdesk/coupon/validate/route.ts` | 75 | 2.3 KB |
| `/api/ops/helpdesk/qr-zones` | `GET, POST, DELETE` | `src/app/api/ops/helpdesk/qr-zones/route.ts` | 192 | 6.6 KB |
| `/api/ops/helpdesk/razorpay/create-order` | `POST` | `src/app/api/ops/helpdesk/razorpay/create-order/route.ts` | 142 | 4.6 KB |
| `/api/ops/helpdesk/razorpay/verify` | `POST` | `src/app/api/ops/helpdesk/razorpay/verify/route.ts` | 139 | 4.4 KB |
| `/api/ops/helpdesk/rooms` | `GET, POST, PATCH, DELETE` | `src/app/api/ops/helpdesk/rooms/route.ts` | 359 | 12.2 KB |
| `/api/ops/helpdesk/subscription/status` | `GET` | `src/app/api/ops/helpdesk/subscription/status/route.ts` | 135 | 4.6 KB |
| `/api/ops/overview` | `GET` | `src/app/api/ops/overview/route.ts` | 111 | 4.3 KB |
| `/api/ops/ppm/coupon/validate` | `POST` | `src/app/api/ops/ppm/coupon/validate/route.ts` | 70 | 2.2 KB |
| `/api/ops/ppm/razorpay/create-order` | `POST` | `src/app/api/ops/ppm/razorpay/create-order/route.ts` | 186 | 6.4 KB |
| `/api/ops/ppm/razorpay/verify` | `POST` | `src/app/api/ops/ppm/razorpay/verify/route.ts` | 185 | 6.1 KB |
| `/api/ops/ppm` | `GET, PATCH` | `src/app/api/ops/ppm/route.ts` | 330 | 11.7 KB |
| `/api/ops/ppm/subscription/status` | `GET` | `src/app/api/ops/ppm/subscription/status/route.ts` | 134 | 4.4 KB |
| `/api/owner-statements/[id]/pdf` | `GET` | `src/app/api/owner-statements/[id]/pdf/route.ts` | 368 | 15.6 KB |
| `/api/owner-statements` | `GET, POST, PATCH` | `src/app/api/owner-statements/route.ts` | 529 | 20.1 KB |
| `/api/payments/[id]/allocate` | `GET, POST, DELETE` | `src/app/api/payments/[id]/allocate/route.ts` | 551 | 21.0 KB |
| `/api/payments/[id]/receipt` | `GET` | `src/app/api/payments/[id]/receipt/route.ts` | 117 | 4.4 KB |
| `/api/payments/[id]` | `GET, PATCH, DELETE` | `src/app/api/payments/[id]/route.ts` | 418 | 15.2 KB |
| `/api/payments/create-order` | `POST` | `src/app/api/payments/create-order/route.ts` | 90 | 2.8 KB |
| `/api/payments` | `GET, POST` | `src/app/api/payments/route.ts` | 500 | 18.2 KB |
| `/api/payments/verify` | `POST` | `src/app/api/payments/verify/route.ts` | 60 | 1.8 KB |
| `/api/payouts` | `GET, POST` | `src/app/api/payouts/route.ts` | 331 | 12.4 KB |
| `/api/pnl` | `GET` | `src/app/api/pnl/route.ts` | 250 | 9.4 KB |
| `/api/portal/contract` | `GET` | `src/app/api/portal/contract/route.ts` | 188 | 6.3 KB |
| `/api/portal/disputes` | `GET, POST` | `src/app/api/portal/disputes/route.ts` | 199 | 7.0 KB |
| `/api/portal/documents` | `GET, POST` | `src/app/api/portal/documents/route.ts` | 237 | 8.5 KB |
| `/api/portal/invoices/export-hostbooks` | `GET` | `src/app/api/portal/invoices/export-hostbooks/route.ts` | 170 | 5.7 KB |
| `/api/portal/invoices` | `GET` | `src/app/api/portal/invoices/route.ts` | 283 | 10.5 KB |
| `/api/portal/payments/create-order` | `POST` | `src/app/api/portal/payments/create-order/route.ts` | 148 | 5.5 KB |
| `/api/portal/payments/netbanking` | `GET, POST` | `src/app/api/portal/payments/netbanking/route.ts` | 338 | 12.3 KB |
| `/api/portal/payments/request-bank-details` | `POST` | `src/app/api/portal/payments/request-bank-details/route.ts` | 178 | 5.8 KB |
| `/api/portal/payments/verify` | `POST` | `src/app/api/portal/payments/verify/route.ts` | 311 | 11.5 KB |
| `/api/portal/profile` | `GET, PATCH` | `src/app/api/portal/profile/route.ts` | 178 | 6.2 KB |
| `/api/portal/summary` | `GET` | `src/app/api/portal/summary/route.ts` | 772 | 29.8 KB |
| `/api/pricing` | `GET` | `src/app/api/pricing/route.ts` | 159 | 5.8 KB |
| `/api/pricing/subscribe` | `POST` | `src/app/api/pricing/subscribe/route.ts` | 356 | 13.0 KB |
| `/api/properties/[id]` | `GET, DELETE` | `src/app/api/properties/[id]/route.ts` | 138 | 4.4 KB |
| `/api/properties/banking` | `GET, POST` | `src/app/api/properties/banking/route.ts` | 164 | 5.2 KB |
| `/api/properties` | `GET, POST, DELETE` | `src/app/api/properties/route.ts` | 522 | 19.1 KB |
| `/api/public/helpdesk/[token]` | `GET, POST` | `src/app/api/public/helpdesk/[token]/route.ts` | 206 | 6.4 KB |
| `/api/rent-roll/bulk-import` | `POST` | `src/app/api/rent-roll/bulk-import/route.ts` | 1679 | 67.9 KB |
| `/api/rent-roll/cam-pools` | `GET, POST` | `src/app/api/rent-roll/cam-pools/route.ts` | 187 | 6.3 KB |
| `/api/rent-roll/expiry-pipeline` | `GET, POST` | `src/app/api/rent-roll/expiry-pipeline/route.ts` | 294 | 10.7 KB |
| `/api/rent-roll/meter-readings` | `GET, POST` | `src/app/api/rent-roll/meter-readings/route.ts` | 221 | 7.8 KB |
| `/api/rent-roll/onboarding-commit` | `POST` | `src/app/api/rent-roll/onboarding-commit/route.ts` | 542 | 21.0 KB |
| `/api/rent-roll/ownership` | `GET, POST` | `src/app/api/rent-roll/ownership/route.ts` | 182 | 6.9 KB |
| `/api/rent-roll/properties/[id]` | `GET, PATCH, DELETE` | `src/app/api/rent-roll/properties/[id]/route.ts` | 489 | 17.1 KB |
| `/api/rent-roll/properties/generate-code` | `GET` | `src/app/api/rent-roll/properties/generate-code/route.ts` | 56 | 1.9 KB |
| `/api/rent-roll/properties` | `GET, POST, DELETE` | `src/app/api/rent-roll/properties/route.ts` | 872 | 34.3 KB |
| `/api/rent-roll/register` | `GET` | `src/app/api/rent-roll/register/route.ts` | 973 | 43.6 KB |
| `/api/rent-roll/reminders` | `GET, POST` | `src/app/api/rent-roll/reminders/route.ts` | 136 | 5.7 KB |
| `/api/rent-roll/retail-sales` | `GET, POST, PATCH` | `src/app/api/rent-roll/retail-sales/route.ts` | 288 | 11.5 KB |
| `/api/rent-roll/seat-counts` | `GET, POST` | `src/app/api/rent-roll/seat-counts/route.ts` | 146 | 5.4 KB |
| `/api/rent-roll/snapshots` | `GET, POST` | `src/app/api/rent-roll/snapshots/route.ts` | 227 | 8.1 KB |
| `/api/rent-roll/spaces` | `GET` | `src/app/api/rent-roll/spaces/route.ts` | 71 | 2.2 KB |
| `/api/rent-roll/tenants/invite` | `POST` | `src/app/api/rent-roll/tenants/invite/route.ts` | 124 | 4.1 KB |
| `/api/rent-roll/tenants` | `GET, POST, PATCH, DELETE` | `src/app/api/rent-roll/tenants/route.ts` | 1074 | 42.0 KB |
| `/api/rfqs` | `GET, POST` | `src/app/api/rfqs/route.ts` | 186 | 6.2 KB |
| `/api/session/context` | `POST` | `src/app/api/session/context/route.ts` | 161 | 5.9 KB |
| `/api/settings/alerts` | `GET, POST` | `src/app/api/settings/alerts/route.ts` | 302 | 10.0 KB |
| `/api/settings/audit` | `GET` | `src/app/api/settings/audit/route.ts` | 144 | 5.7 KB |
| `/api/settings/billing-entities` | `GET, POST` | `src/app/api/settings/billing-entities/route.ts` | 244 | 8.8 KB |
| `/api/settings/charges` | `GET, POST` | `src/app/api/settings/charges/route.ts` | 188 | 7.1 KB |
| `/api/settings/erp-integrations` | `GET, POST` | `src/app/api/settings/erp-integrations/route.ts` | 323 | 11.2 KB |
| `/api/settings/numbering` | `GET, POST` | `src/app/api/settings/numbering/route.ts` | 144 | 4.8 KB |
| `/api/settings/payment-gateway` | `GET, POST` | `src/app/api/settings/payment-gateway/route.ts` | 77 | 3.8 KB |
| `/api/settings` | `GET, POST` | `src/app/api/settings/route.ts` | 160 | 6.4 KB |
| `/api/settings/users` | `GET, POST, DELETE` | `src/app/api/settings/users/route.ts` | 421 | 16.8 KB |
| `/api/snapshots` | `GET, POST` | `src/app/api/snapshots/route.ts` | 280 | 9.7 KB |
| `/api/spaces/[id]` | `GET, PATCH, DELETE` | `src/app/api/spaces/[id]/route.ts` | 173 | 6.5 KB |
| `/api/spaces` | `GET, POST` | `src/app/api/spaces/route.ts` | 332 | 13.2 KB |
| `/api/stacking` | `GET` | `src/app/api/stacking/route.ts` | 361 | 13.4 KB |
| `/api/subscription/coupons/validate` | `GET` | `src/app/api/subscription/coupons/validate/route.ts` | 43 | 1.3 KB |
| `/api/subscription/owner-check` | `GET` | `src/app/api/subscription/owner-check/route.ts` | 83 | 2.7 KB |
| `/api/subscription/portfolio-area` | `GET` | `src/app/api/subscription/portfolio-area/route.ts` | 166 | 5.4 KB |
| `/api/subscription/status` | `GET, POST` | `src/app/api/subscription/status/route.ts` | 786 | 30.1 KB |
| `/api/sync/bank-reconcile` | `GET, POST` | `src/app/api/sync/bank-reconcile/route.ts` | 306 | 12.3 KB |
| `/api/sync/hostbooks` | `GET, POST` | `src/app/api/sync/hostbooks/route.ts` | 370 | 13.7 KB |
| `/api/sync/tally/bridge` | `GET, POST` | `src/app/api/sync/tally/bridge/route.ts` | 114 | 4.2 KB |
| `/api/sync/tally/connector` | `GET` | `src/app/api/sync/tally/connector/route.ts` | 147 | 5.2 KB |
| `/api/sync/tally` | `GET, POST` | `src/app/api/sync/tally/route.ts` | 209 | 7.4 KB |
| `/api/tickets` | `GET, POST, PATCH, DELETE` | `src/app/api/tickets/route.ts` | 541 | 18.6 KB |
| `/api/users/me` | `GET` | `src/app/api/users/me/route.ts` | 227 | 7.8 KB |
| `/api/users` | `GET, POST` | `src/app/api/users/route.ts` | 92 | 3.2 KB |
| `/api/v1/access-events` | `—` | `src/app/api/v1/access-events/route.ts` | 2 | 62 B |
| `/api/v1/auth/register` | `POST` | `src/app/api/v1/auth/register/route.ts` | 185 | 6.6 KB |
| `/api/v1/auth/verify-otp` | `POST` | `src/app/api/v1/auth/verify-otp/route.ts` | 140 | 4.6 KB |
| `/api/v1/compliance/capa` | `GET, POST` | `src/app/api/v1/compliance/capa/route.ts` | 137 | 4.3 KB |
| `/api/v1/compliance/evidence` | `GET, POST` | `src/app/api/v1/compliance/evidence/route.ts` | 100 | 3.1 KB |
| `/api/v1/compliance/incidents` | `GET, POST` | `src/app/api/v1/compliance/incidents/route.ts` | 99 | 3.2 KB |
| `/api/v1/compliance/obligations` | `GET, POST` | `src/app/api/v1/compliance/obligations/route.ts` | 97 | 2.9 KB |
| `/api/v1/compliance/permits` | `GET, POST` | `src/app/api/v1/compliance/permits/route.ts` | 102 | 3.2 KB |
| `/api/v1/compliance/risks` | `GET, POST` | `src/app/api/v1/compliance/risks/route.ts` | 97 | 3.2 KB |
| `/api/v1/kyc/documents` | `POST` | `src/app/api/v1/kyc/documents/route.ts` | 84 | 2.7 KB |
| `/api/v1/kyc/status` | `GET` | `src/app/api/v1/kyc/status/route.ts` | 81 | 2.7 KB |
| `/api/v1/kyc/submit` | `POST` | `src/app/api/v1/kyc/submit/route.ts` | 73 | 2.4 KB |
| `/api/v1/organizations` | `POST` | `src/app/api/v1/organizations/route.ts` | 182 | 6.2 KB |
| `/api/v1/organizations/search` | `GET` | `src/app/api/v1/organizations/search/route.ts` | 57 | 1.8 KB |
| `/api/v1/passes` | `—` | `src/app/api/v1/passes/route.ts` | 3 | 110 B |
| `/api/v1/profile/completion` | `GET` | `src/app/api/v1/profile/completion/route.ts` | 114 | 7.4 KB |
| `/api/v1/profiles/[role]` | `POST` | `src/app/api/v1/profiles/[role]/route.ts` | 256 | 8.3 KB |
| `/api/v1/visitors` | `—` | `src/app/api/v1/visitors/route.ts` | 2 | 64 B |
| `/api/v1/visits/[id]/approve` | `POST` | `src/app/api/v1/visits/[id]/approve/route.ts` | 23 | 603 B |
| `/api/v1/visits/[id]/checkin` | `POST` | `src/app/api/v1/visits/[id]/checkin/route.ts` | 22 | 557 B |
| `/api/v1/visits/[id]/checkout` | `POST` | `src/app/api/v1/visits/[id]/checkout/route.ts` | 22 | 559 B |
| `/api/v1/visits/emergency` | `GET, POST` | `src/app/api/v1/visits/emergency/route.ts` | 85 | 3.2 KB |
| `/api/v1/visits` | `GET, POST` | `src/app/api/v1/visits/route.ts` | 123 | 3.5 KB |
| `/api/v1/visits/watchlist` | `GET, POST, DELETE` | `src/app/api/v1/visits/watchlist/route.ts` | 115 | 4.2 KB |
| `/api/vc/access-events` | `GET, POST` | `src/app/api/vc/access-events/route.ts` | 308 | 9.6 KB |
| `/api/vc/core-context` | `GET, POST, PATCH` | `src/app/api/vc/core-context/route.ts` | 501 | 17.4 KB |
| `/api/vc/coupon/validate` | `POST` | `src/app/api/vc/coupon/validate/route.ts` | 77 | 2.3 KB |
| `/api/vc/dashboard` | `GET` | `src/app/api/vc/dashboard/route.ts` | 300 | 10.6 KB |
| `/api/vc/pass/[token]` | `GET` | `src/app/api/vc/pass/[token]/route.ts` | 68 | 2.1 KB |
| `/api/vc/razorpay/create-order` | `POST` | `src/app/api/vc/razorpay/create-order/route.ts` | 245 | 9.3 KB |
| `/api/vc/razorpay/verify` | `POST` | `src/app/api/vc/razorpay/verify/route.ts` | 223 | 8.7 KB |
| `/api/vc/settings/retention` | `POST` | `src/app/api/vc/settings/retention/route.ts` | 95 | 3.2 KB |
| `/api/vc/settings` | `GET, POST` | `src/app/api/vc/settings/route.ts` | 96 | 3.3 KB |
| `/api/vc/subscription/status` | `GET` | `src/app/api/vc/subscription/status/route.ts` | 166 | 6.5 KB |
| `/api/vc/visitors/approvals` | `GET, POST` | `src/app/api/vc/visitors/approvals/route.ts` | 359 | 12.4 KB |
| `/api/vc/visitors/audit` | `GET` | `src/app/api/vc/visitors/audit/route.ts` | 115 | 3.6 KB |
| `/api/vc/visitors/check-in` | `POST` | `src/app/api/vc/visitors/check-in/route.ts` | 428 | 13.3 KB |
| `/api/vc/visitors/checkout` | `POST` | `src/app/api/vc/visitors/checkout/route.ts` | 222 | 6.5 KB |
| `/api/vc/visitors/emergency` | `GET, POST` | `src/app/api/vc/visitors/emergency/route.ts` | 287 | 10.2 KB |
| `/api/vc/visitors/extend` | `POST` | `src/app/api/vc/visitors/extend/route.ts` | 126 | 4.0 KB |
| `/api/vc/visitors` | `GET, POST, PATCH` | `src/app/api/vc/visitors/route.ts` | 1057 | 37.5 KB |
| `/api/vc/visitors/verify` | `GET` | `src/app/api/vc/visitors/verify/route.ts` | 224 | 7.7 KB |
| `/api/vc/visitors/watchlist` | `GET, POST, PATCH, DELETE` | `src/app/api/vc/visitors/watchlist/route.ts` | 274 | 8.9 KB |
| `/api/vendor/register` | `GET, POST` | `src/app/api/vendor/register/route.ts` | 256 | 8.7 KB |
| `/api/vendor/reviews` | `GET, POST` | `src/app/api/vendor/reviews/route.ts` | 167 | 6.3 KB |
| `/api/vendor/work-logs` | `GET, POST, PATCH` | `src/app/api/vendor/work-logs/route.ts` | 176 | 6.6 KB |
| `/api/verify-gst` | `POST` | `src/app/api/verify-gst/route.ts` | 98 | 3.4 KB |
| `/api/webhooks/bank-cms` | `POST` | `src/app/api/webhooks/bank-cms/route.ts` | 140 | 5.4 KB |
| `/api/webhooks/razorpay` | `POST` | `src/app/api/webhooks/razorpay/route.ts` | 120 | 4.8 KB |
| `/api/work-orders` | `GET, POST, PATCH` | `src/app/api/work-orders/route.ts` | 163 | 5.5 KB |

## 7. Database Schema Catalog (10 files)

### `src/db/apply-p0-migration.ts` (155 lines, 5.1 KB)
- Exports: *(helpers/config)*

### `src/db/helpdesk-schema.ts` (132 lines, 5.6 KB)
- **Tables (5):** `helpdesk_ticket_events`, `helpdesk_qr_zones`, `amenity_rooms`, `amenity_bookings`, `tenant_broadcasts`

### `src/db/index.ts` (34 lines, 920 B)
- Exports: `db`

### `src/db/marketplace-schema.ts` (414 lines, 22.3 KB)
- **Tables (12):** `marketplace_owners`, `marketplace_listings`, `marketplace_enquiries`, `marketplace_site_visits`, `marketplace_deals`, `marketplace_bookings`, `marketplace_requirements`, `vendor_applications`, `vendor_work_logs`, `vendor_reviews`, `vendor_escrow_invoices`, `broker_applications`

### `src/db/ppm-schema.ts` (86 lines, 4.0 KB)
- **Tables (2):** `ppm_assets`, `ppm_schedules`

### `src/db/rent-roll-schema.ts` (2667 lines, 103.9 KB)
- **Enums (39):** `subscription_status`, `property_type`, `space_type`, `area_unit`, `occupancy_status`, `occupant_type`, `occupant_status`, `contract_type`, `direction`, `billing_model`, `contract_status`, `approval_status`, `deposit_status`, `charge_category`, `tax_type`, `entity_type`, `fee_structure`, `fee_frequency`, `deal_stage`, `charge_calc_basis`, `billing_mode`, `escalation_type`, `rent_step_status`, `concession_type`, `clause_type`, `clause_status`, `doc_type`, `doc_status`, `doc_visibility`, `task_type`, `task_status`, `task_priority`, `import_status`, `validation_status`, `flag_type`, `payment_channel`, `payment_status_p3`, `dispute_type_p3`, `dispute_status_p3`
- **Tables (39):** `organization`, `client_account`, `property`, `building`, `space`, `occupant`, `contract`, `contract_space`, `charge_type`, `tax_profile`, `billing_entity`, `management_mandate`, `deal`, `contract_charge`, `rent_step`, `concession`, `contract_clause`, `contract_document`, `task`, `mapping_template`, `import_batch`, `import_row_staging`, `import_exception`, `invoices`, `invoice_line`, `payment`, `payment_allocation`, `dispute`, `meters`, `tariffs`, `meter_readings`, `seat_counts`, `cam_pools`, `cam_pool_costs`, `property_ownership`, `tenant_sales_declarations`, `workspace_resources`, `coworking_memberships`, `resource_bookings`

### `src/db/run-migration.ts` (64 lines, 1.9 KB)
- Exports: *(helpers/config)*

### `src/db/schema.ts` (1312 lines, 71.4 KB)
- **Enums (15):** `user_role`, `property_grade`, `unit_status`, `rfq_status`, `quote_status`, `wo_status`, `lease_status`, `renewal_status`, `billing_frequency`, `invoice_status`, `payment_mode`, `expense_category`, `tenant_status`, `escalation_apply_status`, `notice_reason`
- **Tables (74):** `users`, `organizations`, `properties`, `user_properties`, `buildings`, `floors`, `spaces`, `lease_units`, `tenants`, `leases`, `escalations`, `invoices`, `collections`, `expenses`, `lease_notices`, `rent_roll_snapshots`, `alert_notifications`, `rent_roll_audit_logs`, `rent_roll_configurations`, `rfqs`, `quotations`, `work_orders`, `compliance_certificates`, `helpdesk_tickets`, `utility_metrics`, `audit_logs`, `assets`, `ppm_tasks`, `tenant_onboarding`, `officex_scores`, `organization_memberships`, `owner_profiles`, `broker_profiles`, `vendor_profiles`, `documents`, `kyc_cases`, `visitors`, `visits`, `vehicles`, `visitor_approvals`, `access_passes`, `access_events`, `watchlist`, `compliance_obligations`, `compliance_schedules`, `compliance_evidence`, `inspections`, `inspection_findings`, `incidents`, `capa`, `permits`, `risks`, `audit_findings`, `entitlements`, `client_accounts`, `billing_entities`, `management_mandates`, `pricing_plans`, `seat_inventories`, `deals`, `contract_charges`, `rent_steps`, `contract_documents`, `billing_runs`, `payment_allocations`, `adjustment_notes`, `owner_statements`, `import_batches`, `import_rows`, `mapping_templates`, `contract_spaces`, `contract_concessions`, `deposit_transactions`, `contract_clauses`

### `src/db/validation.ts` (748 lines, 20.8 KB)
- Exports: `ValidationResult`, `RentRollValidationRules`, `validateRequiredFields`, `validateContractDates`, `validateNoticePeriod`, `validateSpaceOverlap`, `validateDepositBounds`, `validateChargeDates`

### `src/db/visitor-compliance-schema.ts` (542 lines, 25.0 KB)
- **Tables (19):** `vc_visitors`, `vc_visits`, `vc_vehicles`, `vc_approvals`, `vc_access_passes`, `vc_access_events`, `vc_watchlist`, `cm_obligations`, `cm_schedules`, `cm_evidence`, `cm_inspections`, `cm_findings`, `cm_incidents`, `cm_capa`, `cm_permits`, `cm_risks`, `cm_audit_findings`, `vc_subscriptions`, `vc_settings`

## 8. All UI Components (84)

| Component File | Lines | Size | Exports |
| :--- | ---: | ---: | :--- |
| `src/components/AddressMapAutocomplete.tsx` | 143 | 5.1 KB | `AddressMapAutocomplete` |
| `src/components/auth/OAuthCallbackHandler.tsx` | 242 | 9.4 KB | `OAuthCallbackHandler` |
| `src/components/auth/RoleSelectorModal.tsx` | 198 | 6.8 KB | `SpecRoleItem`, `RoleSelectorModal` |
| `src/components/BrandingSyncProvider.tsx` | 52 | 1.7 KB | `BrandingSyncProvider` |
| `src/components/common/GoogleAddressAutocomplete.tsx` | 465 | 17.2 KB | `AddressAutofillResult`, `GoogleAddressAutocomplete` |
| `src/components/compliance/ComplianceOperationsCenter.tsx` | 1785 | 89.0 KB | `MandatoryDocumentTemplate`, `MANDATORY_STATUTORY_DOCUMENTS`, `ComplianceOperationsCenter` |
| `src/components/compliance/ComplianceSubscriptionGateway.tsx` | 343 | 12.6 KB | `ComplianceSubscriptionGateway` |
| `src/components/compliance/PropertyChecklistModal.tsx` | 440 | 17.8 KB | `ChecklistTemplateRow`, `PropertyChecklistModal` |
| `src/components/CoreArchitectureDiagram.tsx` | 199 | 8.9 KB | `CoreArchitectureDiagram` |
| `src/components/dashboard/ModuleChooserModal.tsx` | 329 | 13.8 KB | `SAAS_MODULES`, `ModuleChooserModal` |
| `src/components/EcosystemPillarBar.tsx` | 85 | 2.5 KB | `EcosystemPillarBar` |
| `src/components/Footer.tsx` | 282 | 12.1 KB | `Footer` |
| `src/components/LocationAutocomplete.tsx` | 184 | 6.3 KB | `GeoLocationResult`, `LocationAutocomplete` |
| `src/components/MapPinPicker.tsx` | 302 | 11.5 KB | `MapPinPicker` |
| `src/components/marketing/AudienceTile.tsx` | 73 | 2.4 KB | `AudienceTileProps`, `AudienceTile` |
| `src/components/marketing/CalendlyModal.tsx` | 233 | 8.1 KB | `DEFAULT_CALENDLY_URL`, `openCalendly`, `CalendlyModal`, `CalendlyGlobalModal` |
| `src/components/marketing/ComingSoonModal.tsx` | 6 | 76 B | `ComingSoonModal` |
| `src/components/marketing/CookieConsent.tsx` | 109 | 3.7 KB | `CookieConsent` |
| `src/components/marketing/EnquiryForm.tsx` | 332 | 12.1 KB | `EnquiryFormProps`, `EnquiryForm` |
| `src/components/marketing/EnquirySlideIn.tsx` | 97 | 3.0 KB | `EnquirySlideIn` |
| `src/components/marketing/FAQAccordion.tsx` | 97 | 3.2 KB | `FAQItem`, `FAQAccordionProps`, `FAQAccordion` |
| `src/components/marketing/FeatureGrid.tsx` | 97 | 3.4 KB | `FeatureItem`, `FeatureGridProps`, `FeatureGrid` |
| `src/components/marketing/FinalCTABand.tsx` | 80 | 2.7 KB | `FinalCTABandProps`, `FinalCTABand` |
| `src/components/marketing/HeaderAuthButton.tsx` | 579 | 24.9 KB | `HeaderAuthButton` |
| `src/components/marketing/HeroSection.tsx` | 300 | 13.3 KB | `HeroSectionProps`, `HeroSection` |
| `src/components/marketing/MarketingHeader.tsx` | 799 | 43.1 KB | `MarketingHeader` |
| `src/components/marketing/MarketplaceDualShowcase.tsx` | 330 | 15.1 KB | `MarketplaceDualShowcase` |
| `src/components/marketing/ModuleCard.tsx` | 105 | 3.2 KB | `ModuleCardProps`, `ModuleCard` |
| `src/components/marketing/ModuleCoverFlow.tsx` | 477 | 20.1 KB | `ModuleCoverFlow` |
| `src/components/marketing/OnboardingTimeline.tsx` | 100 | 3.9 KB | `OnboardingStep`, `OnboardingTimelineProps`, `OnboardingTimeline` |
| `src/components/marketing/PricingTable.tsx` | 119 | 4.4 KB | `PricingTier`, `PricingTableProps`, `PricingTable` |
| `src/components/marketing/ProblemSolution.tsx` | 102 | 3.7 KB | `ProblemSolutionProps`, `ProblemSolution` |
| `src/components/marketing/TrustStrip.tsx` | 52 | 2.2 KB | `TrustStripProps`, `TrustStrip` |
| `src/components/marketing/UseCaseCard.tsx` | 87 | 2.9 KB | `UseCaseItem`, `UseCaseSectionProps`, `UseCaseSection` |
| `src/components/marketplace/OfficeSpaceCalculator.tsx` | 878 | 43.1 KB | `OfficeSpaceCalculator` |
| `src/components/marketplace/PropertyLayoutSection.tsx` | 461 | 12.3 KB | `PropertyLayoutSectionProps`, `PropertyLayoutSection` |
| `src/components/MobileBottomNav.tsx` | 210 | 8.8 KB | `MobileBottomNav` |
| `src/components/operate/OperatePricingSection.tsx` | 1846 | 88.2 KB | `PricingConfigResponse`, `OperatePricingSection` |
| `src/components/ops/HelpdeskSubscriptionGateModal.tsx` | 373 | 13.9 KB | `HelpdeskSubscriptionGateModal` |
| `src/components/ops/OpsBuildingSlotModal.tsx` | 197 | 6.4 KB | `OpsPortfolioProperty`, `OpsQuotaInfo`, `OpsBuildingSlotModal` |
| `src/components/ops/PpmSubscriptionGateModal.tsx` | 370 | 13.7 KB | `PpmSubscriptionGateModal` |
| `src/components/PaymentModal.tsx` | 235 | 9.8 KB | `PaymentModal` |
| `src/components/ProfileCompletionMeter.tsx` | 213 | 9.4 KB | `ProfileCompletionMeterProps`, `ProfileCompletionMeter` |
| `src/components/PropertyActions.tsx` | 287 | 13.2 KB | `PropertyActions` |
| `src/components/PropertyLayoutSection.tsx` | 3 | 116 B | — |
| `src/components/PropertyListingEngine.tsx` | 2508 | 117.7 KB | `PropertyListingEngineProps`, `PropertyListingEngine` |
| `src/components/PropertySelector.tsx` | 199 | 8.0 KB | `PropertyOption`, `PropertySelector` |
| `src/components/PropertyTitleAutocomplete.tsx` | 167 | 5.8 KB | `PropertySuggestionItem`, `PropertyTitleAutocomplete` |
| `src/components/RealGoogleMap.tsx` | 392 | 15.2 KB | `PropertyListing`, `RealGoogleMap` |
| `src/components/rent-roll/AgreementEditorModal.tsx` | 1225 | 55.0 KB | `AgreementEditorModal` |
| `src/components/rent-roll/AgreementVarianceModal.tsx` | 328 | 13.6 KB | `AgreementDiffItem`, `AgreementVarianceModal` |
| `src/components/rent-roll/BillingRunModal.tsx` | 854 | 40.9 KB | `BillingRunModal` |
| `src/components/rent-roll/CamPoolModal.tsx` | 306 | 14.0 KB | `CamPoolModal` |
| `src/components/rent-roll/ContractDetailDrawer.tsx` | 1248 | 58.6 KB | `ContractDetailDrawer` |
| `src/components/rent-roll/ContractWizardModal.tsx` | 1777 | 77.1 KB | `ContractWizardModal` |
| `src/components/rent-roll/DealsRegisterView.tsx` | 257 | 11.2 KB | `DealsRegisterView` |
| `src/components/rent-roll/DocumentViewerModal.tsx` | 122 | 5.4 KB | `DocumentViewerModal` |
| `src/components/rent-roll/EscalationCalendarView.tsx` | 226 | 9.1 KB | `EscalationCalendarView` |
| `src/components/rent-roll/ExpiryPipelineView.tsx` | 224 | 9.0 KB | `ExpiryPipelineView` |
| `src/components/rent-roll/InvoiceDetailModal.tsx` | 787 | 36.7 KB | `InvoiceDetailModal` |
| `src/components/rent-roll/InvoiceViewModal.tsx` | 335 | 16.1 KB | `InvoiceViewModalProps`, `InvoiceViewModal` |
| `src/components/rent-roll/MasterDataModal.tsx` | 658 | 25.8 KB | `MasterDataModal` |
| `src/components/rent-roll/MeterReadingsModal.tsx` | 270 | 11.4 KB | `MeterReadingsModal` |
| `src/components/rent-roll/MultiClientFlexView.tsx` | 452 | 22.1 KB | `MultiClientFlexView` |
| `src/components/rent-roll/OwnerStatementModal.tsx` | 265 | 11.0 KB | `OwnerStatementModal` |
| `src/components/rent-roll/PaymentsCollectionsView.tsx` | 1536 | 73.6 KB | `PaymentsCollectionsView` |
| `src/components/rent-roll/PropertyDetailModal.tsx` | 1538 | 76.7 KB | `PropertyDetailModal` |
| `src/components/rent-roll/PropertyHierarchyModal.tsx` | 11893 | 629.2 KB | `checkIsOwnerSubscribed`, `generateUniquePropertyCode`, `isSingleLevelAssetType`, `formatFloorName`, `formatFloorBadge`, `extractFloorNumberFromSpace`, `formatPhoneForWhatsApp`, `HierarchyTab` |
| `src/components/rent-roll/RentRollExcelImporterModal.tsx` | 1787 | 72.8 KB | `RentRollExcelImporterModal` |
| `src/components/rent-roll/RentRollOnboardingWizard.tsx` | 1993 | 92.0 KB | `ALL_INDIAN_STATES`, `SPVData`, `FitoutDetails`, `OnboardingCompleteData`, `BUSINESS_MODELS`, `BUSINESS_SEGMENTS`, `DelegatedEntityType`, `DELEGATED_ENTITY_TYPES` |
| `src/components/rent-roll/RentRollPricingTable.tsx` | 1211 | 54.8 KB | `RentRollPricingTable` |
| `src/components/rent-roll/SeatCountModal.tsx` | 265 | 11.3 KB | `SeatCountModal` |
| `src/components/ServiceNavbar.tsx` | 178 | 7.2 KB | `ServiceNavbar` |
| `src/components/Sidebar.tsx` | 1238 | 62.6 KB | `Sidebar` |
| `src/components/SubscriptionGate.tsx` | 1381 | 64.3 KB | `SubscriptionPlanTier`, `SUBSCRIPTION_PLAN_OPTIONS`, `SubscriptionGate` |
| `src/components/Topbar.tsx` | 750 | 34.2 KB | `Topbar` |
| `src/components/ui/CountryPhoneInput.tsx` | 250 | 11.4 KB | `CountryInfo`, `COUNTRIES`, `CountryPhoneInputProps`, `CountryPhoneInput` |
| `src/components/ui/LocationInputs.tsx` | 704 | 25.7 KB | `GeocodeLocation`, `AddressAutocomplete`, `CityAutocomplete`, `StateAutocomplete`, `StateCitySelectorProps`, `StateCitySelector` |
| `src/components/UserLandingBanner.tsx` | 110 | 4.2 KB | `UserLandingBanner` |
| `src/components/visitor/CameraQrScanner.tsx` | 145 | 5.0 KB | `CameraQrScanner` |
| `src/components/visitor/QrCodeImage.tsx` | 63 | 1.4 KB | `downloadQrPng`, `QrCodeImage` |
| `src/components/visitor/SubscriptionGateModal.tsx` | 406 | 15.8 KB | `SubscriptionGateModal` |
| `src/components/visitor/VisitorCoreContext.tsx` | 661 | 25.6 KB | `VisitorCoreProperty`, `VisitorBuildingQuota`, `VisitorCoreTenant`, `VisitorCoreHost`, `VisitorCoreContextData`, `useVisitorCoreContext`, `VisitorPropertyPicker` |
| `src/components/visitor/VisitorManagementConsole.tsx` | 2086 | 106.6 KB | `VisitorManagementConsole` |

## 9. All Library & Engine Modules (90)

| Module File | Lines | Size | Exports |
| :--- | ---: | ---: | :--- |
| `src/lib/admin-db-categories.ts` | 90 | 1.7 KB | `TABLE_CATEGORIES` |
| `src/lib/admin-db.ts` | 31 | 876 B | `getAdminPool` |
| `src/lib/admin-otp-store.ts` | 100 | 3.0 KB | `generateAdminOtp`, `verifyAdminOtp` |
| `src/lib/admin-platform-directory.ts` | 912 | 34.5 KB | `ModuleMap`, `EMPTY_MODULES`, `resolveModulesFromPlan`, `mergeModules`, `buildAdminDirectoryData` |
| `src/lib/api-auth-guard.ts` | 73 | 2.0 KB | `verifyApiAuth`, `requireAuth`, `requireAdmin` |
| `src/lib/app-url.ts` | 35 | 1.0 KB | `CANONICAL_APP_URL`, `getCanonicalAppUrl`, `buildCanonicalAppUrl` |
| `src/lib/auth-client.ts` | 290 | 9.6 KB | `getLogoutRedirect`, `getExitDashboardRedirect`, `exitDashboardToOfficeX`, `performClientLogout`, `isAuthenticated`, `getCookie` |
| `src/lib/auth-server.ts` | 758 | 23.3 KB | `MASTER_ADMIN_EMAILS`, `TenantPortalOccupantInfo`, `TenantPortalAccess`, `VerifiedSessionPayload`, `signSessionToken`, `verifySessionToken`, `parseCookiesHeader`, `extractVerifiedSession` |
| `src/lib/auth-storage.ts` | 232 | 8.5 KB | `setAuthCookie`, `getAuthCookie`, `clearAuthCookie`, `getClientUserEmail`, `getClientAuthHeaders`, `isClientSuperAdminSync`, `isUserSubscribedSync` |
| `src/lib/auth-utils.ts` | 330 | 12.8 KB | `ALLOWED_REDIRECT_PREFIXES`, `validateRedirect`, `IdentifierType`, `detectIdentifierType`, `normalizeIdentifier`, `maskIdentifier`, `WorkspaceMembership`, `ENTERPRISE_SSO_CONFIG` |
| `src/lib/clipboard.ts` | 63 | 1.7 KB | `copyAsyncTextToClipboard` |
| `src/lib/cloud-db-sync.ts` | 124 | 3.1 KB | `persistDbToCloud`, `fetchDbFromCloud` |
| `src/lib/cm-checklist-templates.ts` | 135 | 5.0 KB | `StatutoryChecklistTemplate`, `STATUTORY_DOCUMENT_TEMPLATES`, `getRecommendedTemplatesForPropertyType` |
| `src/lib/cm-compliance-helpers.ts` | 575 | 16.9 KB | `COMPLIANCE_WEIGHT_MAP`, `resolveComplianceOrgId`, `canRoleReadCompliance`, `canRoleWriteCompliance`, `canRoleApproveCompliance`, `canRoleLogIncident`, `isScopedExternalComplianceRole`, `getCriticalityWeight` |
| `src/lib/cm-document-parser.ts` | 311 | 9.3 KB | `ParsedComplianceDocument`, `normalizeComplianceDate`, `parseComplianceDocumentText` |
| `src/lib/cm-reminder-engine.ts` | 502 | 17.3 KB | `ComplianceReminderAlert`, `collectComplianceAlertsForOrg`, `resolveComplianceAlertRecipients`, `ComplianceReminderRunResult`, `runComplianceReminderCycle`, `triggerOpportunisticComplianceReminders` |
| `src/lib/commission-engine.ts` | 91 | 2.9 KB | `CommissionTransaction`, `parseCurrencyString`, `calculateBrokerageCommission`, `calculateMarketplaceTakeRate` |
| `src/lib/compliance-engine.ts` | 138 | 3.7 KB | `StatutoryCertificate`, `PPMAssetRecord`, `ComplianceDatabase`, `getComplianceDb`, `saveComplianceDb`, `parseDate`, `diffInDays`, `enrichCertificate` |
| `src/lib/csrf.ts` | 129 | 4.0 KB | `validateCsrf`, `validateCsrfOrResponse` |
| `src/lib/email-service.ts` | 1458 | 67.0 KB | `SendOtpOptions`, `SendEmailResult`, `sendOtpEmail`, `SendInvoiceEmailOptions`, `sendInvoiceNotificationEmail`, `SendReminderEmailOptions`, `sendPaymentReminderEmail`, `SendOwnerPreBillingEmailOptions` |
| `src/lib/helpdesk/helpdesk-billing.ts` | 108 | 3.2 KB | `activateHelpdeskSubscription` |
| `src/lib/helpdesk/helpdesk-engine.ts` | 611 | 19.6 KB | `TicketPriority`, `TicketStatus`, `SLA_POLICIES_MINUTES`, `normalizeTicketPriority`, `normalizeTicketStatus`, `normalizeTicketCategory`, `computeSlaDeadlines`, `formatDurationMinutes` |
| `src/lib/helpdesk/helpdesk-entitlements.ts` | 58 | 1.6 KB | `HelpdeskTier`, `HelpdeskEntitlements`, `HELPDESK_PRICE_PER_BUILDING_INR`, `HELPDESK_TIERS`, `getHelpdeskEntitlements` |
| `src/lib/india-locations.ts` | 648 | 27.5 KB | `StateCitiesMap`, `INDIAN_STATES_CITIES`, `ALL_INDIAN_STATES`, `COMMERCIAL_ASSET_TYPES`, `OwnershipStructureRule`, `LEGAL_OWNERSHIP_STRUCTURES`, `getOwnershipStructureRule`, `matchCanonicalIndianState` |
| `src/lib/indianLocations.ts` | 280 | 16.9 KB | `IndianLocationItem`, `INDIAN_STATES`, `INDIAN_CITIES_AND_HUBS`, `AddressSuggestion`, `SAMPLE_REAL_ADDRESSES`, `searchIndianLocations`, `searchRealAddresses` |
| `src/lib/leasingStore.ts` | 131 | 4.1 KB | `PublicEnquiry`, `PublicVisit`, `savePublicEnquiry`, `savePublicVisit`, `getPublicEnquiries`, `getPublicVisits` |
| `src/lib/location-data.ts` | 302 | 15.8 KB | `IndianState`, `IndianCity`, `INDIAN_STATES`, `MAJOR_METROS`, `ALL_INDIAN_CITIES_DETAILED`, `ALL_INDIAN_CITY_NAMES`, `getStateForCity`, `getCitiesForState` |
| `src/lib/marketplace-auth.ts` | 59 | 1.9 KB | `resolveMarketplaceDbUserId`, `resolveCallerMarketplaceOwnerIds` |
| `src/lib/marketplace-cities-server.ts` | 93 | 3.4 KB | `getActiveLaunchCities`, `isLaunchCityActive`, `getActiveCityMatchTerms` |
| `src/lib/marketplace-master.ts` | 214 | 8.9 KB | `cleanImageUrl`, `sanitizeText`, `sanitizeListing`, `getMasterListings`, `getMasterListingBySlug`, `getSimilarMasterListings` |
| `src/lib/marketplace-pincode.ts` | 70 | 2.3 KB | `LAUNCH_CITY_PIN_PREFIXES`, `normalizeToLaunchCity`, `validateLaunchCityPincode` |
| `src/lib/notifications.ts` | 53 | 1.6 KB | `OfficeXNotification`, `notifyAdminAction` |
| `src/lib/org-kv-store.ts` | 33 | 1.2 KB | `readOrgKv`, `writeOrgKv`, `readPlatformKv`, `writePlatformKv` |
| `src/lib/otp-store.ts` | 184 | 5.0 KB | `generateAndStoreOtp`, `verifyStoredOtp`, `isOtpVerified` |
| `src/lib/password-utils.ts` | 84 | 2.7 KB | `SENTINEL_PASSWORD_HASHES`, `isSentinelPasswordHash`, `hashPassword`, `verifyPassword`, `timingSafeEqualStr`, `isBcryptHash`, `validatePasswordStrength` |
| `src/lib/pdf/lease-contract-pdf.ts` | 1082 | 46.1 KB | `AgreementCustomClause`, `LeaseContractPdfData`, `numberToIndianWords`, `generateLeaseAgreementHtml`, `downloadLeaseContractPdf` |
| `src/lib/portfolio-area.ts` | 117 | 3.7 KB | `getStoredPortfolioSqft`, `saveUniversalPortfolioSqft`, `fetchUniversalPortfolioSqft`, `useUniversalPortfolioSqft` |
| `src/lib/ppm/ppm-engine.ts` | 573 | 18.6 KB | `PpmFrequency`, `PpmTaskStatus`, `DEFAULT_CHECKLIST_BY_CATEGORY`, `getDefaultChecklistForCategory`, `generateWeeklySlots`, `getScheduledDateForWeek`, `formatWeekLabel`, `getQuarterWeeks` |
| `src/lib/ppm/ppm-entitlements.ts` | 206 | 7.4 KB | `PpmTier`, `PpmEntitlements`, `PPM_PRICE_PER_BUILDING_INR`, `PPM_TIERS`, `getPpmEntitlements`, `GlobalSaasPricing`, `getAuthoritativePricingConfig`, `computeAuthoritativeSubscriptionAmountInr` |
| `src/lib/rate-limiter.ts` | 119 | 3.6 KB | `getClientIp`, `checkRateLimit` |
| `src/lib/razorpay-client.ts` | 236 | 7.1 KB | `RazorpayPaymentResponse`, `RazorpayCheckoutOptions`, `initiateRazorpayPayment` |
| `src/lib/rent-roll/adjustment-reason-codes.ts` | 15 | 600 B | `GST_REASON_CODES` |
| `src/lib/rent-roll/audit-helper.ts` | 55 | 1.6 KB | `resolveAuditActorUserId`, `writeRentRollAuditLog` |
| `src/lib/rent-roll/auth-context.ts` | 211 | 6.1 KB | `RentRollAuthContext`, `DEFAULT_TEST_ORG_ID`, `DEFAULT_TEST_CLIENT_ID`, `DEFAULT_TEST_USER_ID`, `assertRolePermission`, `isAuthenticated`, `isSuperAdmin`, `getAuthContext` |
| `src/lib/rent-roll/billing/advanced-calculations.ts` | 380 | 12.8 KB | `round2`, `round1`, `AssetClass`, `deriveAssetClass`, `AssetClassSummaryRow`, `computeAssetClassBreakdown`, `CoOwnerShareInput`, `CoOwnerStatementSplit` |
| `src/lib/rent-roll/billing/auto-billing-engine.ts` | 1136 | 37.8 KB | `BufferQueueRecord`, `AutoBillingCycleResult`, `formatIstDateTimeLabel`, `resolveOwnerRecipientEmails`, `queueInvoicesIntoOwnerBuffer`, `setDraftAutoDispatchPaused`, `getDraftBufferStates`, `issueAndNotifyInvoice` |
| `src/lib/rent-roll/billing/billing-calculator.ts` | 588 | 22.4 KB | `TaxProfileInput`, `ContractChargeInput`, `RentStepInput`, `ConcessionInput`, `BillingCalculationParams`, `BillingLineItemBreakdown`, `BillingCalculationResult`, `getDaysInMonth` |
| `src/lib/rent-roll/billing/lease-financial-engine.ts` | 706 | 23.0 KB | `roundInr`, `YmdParts`, `parseLocalYmd`, `formatYmd`, `daysInYearMonth`, `addDaysYmd`, `addMonthsYmd`, `getTodayYmdIst` |
| `src/lib/rent-roll/client-document-extractor.ts` | 268 | 9.9 KB | `extractTextLocally`, `uploadAndParseAgreement` |
| `src/lib/rent-roll/contract-recalculation.ts` | 688 | 23.1 KB | `ContractAmendmentInput`, `ContractTermSnapshot`, `resolveAmendedContractTerms`, `applyContractAmendmentWithRecalculation` |
| `src/lib/rent-roll/counterparty-guard.ts` | 99 | 3.0 KB | `normalizePhoneLast10`, `normalizeEmail`, `normalizeTaxId`, `OwnerIdentitySnapshot`, `TenantIdentityCandidate`, `IdentityConflictResult`, `checkOwnerTenantIdentityOverlap` |
| `src/lib/rent-roll/deactivate-property-occupants.ts` | 79 | 2.6 KB | `deactivateOrphanedPropertyOccupants` |
| `src/lib/rent-roll/delegation-access.ts` | 774 | 26.8 KB | `PropertyDelegationScopeMode`, `DelegationRightsConfig`, `DEFAULT_DELEGATION_RIGHTS`, `PropertyDelegationMeta`, `DelegatedPropertyRecord`, `WorkspaceDelegationScope`, `normalizeDelegationRightsConfig`, `parsePropertyDelegationMeta` |
| `src/lib/rent-roll/dispute-notifications.ts` | 389 | 11.8 KB | `notifyPartiesOnDisputeRaised`, `notifyOnDisputeUpdated` |
| `src/lib/rent-roll/ensure-org.ts` | 153 | 5.6 KB | `getDeterministicOrgId`, `getDeterministicClientAccountId`, `getDeterministicUserId`, `ensureTenantOrgRecord`, `ensureLegacyPropertyRecord` |
| `src/lib/rent-roll/flex/centre-pnl.ts` | 227 | 7.6 KB | `CentrePnLResult`, `calculateCentrePnL` |
| `src/lib/rent-roll/format-space-label.ts` | 38 | 1.4 KB | `stripPropertyPrefix`, `formatPropertySpaceLabel` |
| `src/lib/rent-roll/hostbooks-sync.ts` | 644 | 21.5 KB | `ERP_KV_NS`, `HOSTBOOKS_SYNCED_NS`, `HostBooksOrgConfig`, `HostBooksSyncedLedger`, `resolveGstStateCode`, `splitGstComponents`, `deriveSacCode`, `getHostBooksSyncedLedger` |
| `src/lib/rent-roll/import/diff.ts` | 112 | 3.6 KB | `DiffRowItem`, `DiffSummary`, `calculateImportDiff` |
| `src/lib/rent-roll/import/excel-generator.ts` | 62 | 2.2 KB | `FailedRowExportItem`, `generateErrorWorkbook` |
| `src/lib/rent-roll/import/explode.ts` | 208 | 6.5 KB | `ExplodedEntities`, `explodeSourceRow` |
| `src/lib/rent-roll/import/profiler.ts` | 217 | 7.0 KB | `ColumnSuggestion`, `ProfileResult`, `STANDARD_FIELDS`, `profileFile` |
| `src/lib/rent-roll/import/transform.ts` | 282 | 9.4 KB | `DateParseResult`, `EscalationParseResult`, `parseIndianNumber`, `parseImportDate`, `convertAreaToSqft`, `parseOccupancyStatus`, `parseContractType`, `parseDirectionEnum` |
| `src/lib/rent-roll/import/validation.ts` | 219 | 7.1 KB | `ValidationErrorItem`, `ExceptionItem`, `RowValidationResult`, `validateImportRow` |
| `src/lib/rent-roll/invite-token.ts` | 254 | 7.9 KB | `createTenantInviteToken`, `parseTenantInviteToken`, `DelegationInvitePayload`, `createDelegationInviteToken`, `parseDelegationInviteToken`, `isOwnerSubscriptionActiveServer` |
| `src/lib/rent-roll/jobs/alert-evaluator.ts` | 475 | 18.3 KB | `AlertInstance`, `AlertEvaluationResult`, `runNightlyAlertEvaluation` |
| `src/lib/rent-roll/jobs/invoice-generation.ts` | 593 | 21.2 KB | `GenerateInvoicesOptions`, `InvoiceGenerationResult`, `getFiscalYear`, `generateInvoiceNumber`, `generateInvoicesBatch` |
| `src/lib/rent-roll/lease-agreement-parser.ts` | 1103 | 45.7 KB | `ExtractedLeaseAgreement`, `parseCommercialLeaseText` |
| `src/lib/rent-roll/multi-client/owner-statement.ts` | 213 | 6.8 KB | `OwnerStatementResult`, `generateOwnerStatement` |
| `src/lib/rent-roll/payments/aging-service.ts` | 333 | 10.6 KB | `AgingBucketItem`, `OccupantAgingSummary`, `AgingReportResponse`, `calculateAgingReport` |
| `src/lib/rent-roll/payments/receipt-generator.ts` | 213 | 8.7 KB | `ReceiptData`, `generateReceiptHtml`, `generatePaymentReceipt` |
| `src/lib/rent-roll/permissions.ts` | 560 | 13.0 KB | `SpecRoleKey`, `ROLE_CAPABILITIES`, `hasCapability`, `normalizeRoleKey`, `getRoleHomeDashboard`, `isRestrictedDelegatedRole`, `canRoleAccessPath` |
| `src/lib/rent-roll/portal-occupant.ts` | 857 | 27.8 KB | `getPortalCookieOccupantId`, `isTenantAuthorizedForOccupant`, `ResolvedPortalOccupant`, `resolvePortalOccupant`, `getSiblingOccupantIds`, `parseJsonMeta`, `LandlordBankDetails`, `resolveLandlordBankDetails` |
| `src/lib/rent-roll/property-code.ts` | 25 | 780 B | `getCleanPrefixFromName` |
| `src/lib/rent-roll/sanitize-error.ts` | 21 | 1.0 KB | `sanitizeApiError` |
| `src/lib/rent-roll/spec-roles.ts` | 112 | 3.9 KB | `SPEC_ROLES` |
| `src/lib/rent-roll/tally-xml.ts` | 633 | 25.6 KB | `TALLY_SYNCED_NS`, `TALLY_BRIDGE_NS`, `TallyOrgConfig`, `TallySyncedLedger`, `TallyVoucherEntry`, `TallyVoucher`, `escXml`, `escCsvCell` |
| `src/lib/rent-roll/use-permission.ts` | 107 | 3.5 KB | `usePermission` |
| `src/lib/rent-roll/use-property-scope.ts` | 67 | 2.1 KB | `PropertyScopeState`, `usePropertyScope` |
| `src/lib/rent-roll/uuid.ts` | 7 | 230 B | `UUID_REGEX`, `isValidUuid` |
| `src/lib/rent-roll/wizard-draft.ts` | 149 | 4.7 KB | `HierarchyTab`, `WizardDraftData`, `LEGACY_WIZARD_DRAFT_KEY`, `WIZARD_DRAFT_KEY`, `getWizardDraft`, `saveWizardDraft`, `setWizardDraftOpen`, `clearWizardDraft` |
| `src/lib/rfq-store.ts` | 455 | 15.4 KB | `BOQLineItem`, `RFQQuote`, `RFQItem`, `WorkOrderItem`, `getAllRfqs`, `getRfqById`, `createRfq`, `submitQuoteToRfq` |
| `src/lib/subscription-billing.ts` | 330 | 9.3 KB | `CouponValidationOutcome`, `validateAdminCouponForUser`, `incrementAdminCouponUsage`, `RazorpayVerificationResult`, `verifyRazorpayTransaction` |
| `src/lib/subscription/org-plan-resolver.ts` | 139 | 4.8 KB | `ResolvedOrgSuitePlan`, `resolveOrgSuiteSubscriptions` |
| `src/lib/subscription/suite-plan-match.ts` | 28 | 967 B | `isAllInOneSuitePlan` |
| `src/lib/supabase.ts` | 39 | 1.2 KB | `supabase`, `createEphemeralSupabaseClient`, `supabaseAdmin` |
| `src/lib/vc-entitlements.ts` | 226 | 7.0 KB | `VisitorTier`, `ComplianceTier`, `VisitorEntitlements`, `ComplianceEntitlements`, `VISITOR_TIERS`, `COMPLIANCE_PRICE_PER_PROPERTY_INR`, `VISITOR_PRICE_PER_BUILDING_INR`, `VISITOR_PRICE_PER_PROPERTY_INR` |
| `src/lib/vc-visitor-helpers.ts` | 1427 | 43.2 KB | `VcApprovalRulesConfig`, `DEFAULT_VC_APPROVAL_RULES`, `VcRequiredFieldsConfig`, `VcNotificationTemplatesConfig`, `VcSettingsResolved`, `toIstDateKey`, `getIstHourMinute`, `normalizeVisitorQrToken` |
| `src/lib/visitor-compliance-engine.ts` | 462 | 13.5 KB | `VisitValidationParams`, `VisitCheckinEligibility`, `evaluateCheckinEligibility`, `isVisitOverstay`, `ActiveInsideVisitor`, `computeEmergencyRollCall`, `ObligationStatusResult`, `evaluateObligationStatus` |
| `src/lib/visitor-compliance-store.ts` | 944 | 30.3 KB | `VisitorEntity`, `VisitEntity`, `WatchlistEntity`, `ComplianceObligationEntity`, `ComplianceEvidenceEntity`, `IncidentEntity`, `CapaEntity`, `PermitEntity` |

## 10. Other `src/` Files (12)

| File | Lines | Size | Exports |
| :--- | ---: | ---: | :--- |
| `src/app/assets/spaces/[...path]/route.ts` | 75 | 2.3 KB | `GET` |
| `src/app/favicon.ico` | 0 | 98.7 KB | — |
| `src/app/globals.css` | 386 | 7.8 KB | — |
| `src/app/login/SignInForm.tsx` | 2985 | 132.0 KB | `SignInForm` |
| `src/app/public/property/[id]/PropertyDetailsClient.tsx` | 1472 | 74.9 KB | `PropertyDetailsClient` |
| `src/app/public/property/compare/compare-client.tsx` | 298 | 14.5 KB | `PropertyCompareClient` |
| `src/app/signup/SignupForm.tsx` | 1996 | 95.8 KB | `SignupForm` |
| `src/data/marketplace-cities.json` | 1005 | 16.9 KB | — |
| `src/data/marketplace-cities.ts` | 211 | 6.9 KB | `CityOption`, `LIVE_MARKETPLACE_CITIES`, `LIVE_CITY_NAMES`, `isCityLive`, `clampToLiveCity`, `COMING_SOON_METROS`, `ALL_MARKETPLACE_CITIES`, `COMING_SOON_CITIES` |
| `src/db/rls-framework.sql` | 205 | 6.7 KB | — |
| `src/proxy.ts` | 329 | 9.9 KB | `proxy`, `config` |
| `src/scripts/generate_client_uat_doc.py` | 0 | 46.9 KB | — |

## 11. Root Config & Documentation Files (28)

| File | Lines | Size |
| :--- | ---: | ---: |
| `.gitignore` | — | 793 B |
| `.officex_subscriptions.json` | 1 | 79 B |
| `.vercelignore` | — | 526 B |
| `AGENTS.md` | 33 | 1.8 KB |
| `CLAUDE.md` | 2 | 12 B |
| `drizzle.config.ts` | 19 | 471 B |
| `eslint.config.mjs` | 19 | 483 B |
| `GSD-STYLE.md` | 275 | 6.8 KB |
| `model_capabilities.yaml` | 109 | 2.9 KB |
| `next-env.d.ts` | 7 | 253 B |
| `next.config.ts` | 148 | 3.5 KB |
| `OfficeX_Bulk_Rent_Roll_Template_10_Properties.xlsx` | — | 28.9 KB |
| `OfficeX_Bulk_Rent_Roll_Template.xlsx` | — | 28.9 KB |
| `OfficeX_Complete_Platform_Flow_Guide.md` | 1032 | 38.0 KB |
| `OFFICEX_COMPLETE_PLATFORM_GUIDE_AND_WORKFLOWS.md` | 3362 | 111.8 KB |
| `OfficeX_End_To_End_Client_Testing_Guide.md` | 200 | 16.6 KB |
| `OfficeX_Rent_Roll_E2E_Master_QA_Checklist.xlsx` | — | 112.6 KB |
| `package-lock.json` | 10402 | 363.3 KB |
| `package.json` | 50 | 1.3 KB |
| `postcss.config.mjs` | 8 | 101 B |
| `PROJECT_RULES.md` | 317 | 9.2 KB |
| `README.md` | 37 | 1.5 KB |
| `ROADMAP.md` | 35 | 2.1 KB |
| `STATE.md` | 68 | 2.9 KB |
| `tsconfig.json` | 35 | 715 B |
| `tsconfig.tsbuildinfo` | — | 360.2 KB |
| `vercel.json` | 35 | 676 B |
| `VERSION` | — | 7 B |

## 12. All Other Project Files (303)

<details><summary>Click to expand full list of 303 non-<code>src/</code> files (public assets, scripts, migrations, test templates, client docs)</summary>

| File | Lines | Size |
| :--- | ---: | ---: |
| `.agent/workflows/add-phase.md` | 97 | 2.0 KB |
| `.agent/workflows/add-todo.md` | 70 | 1.6 KB |
| `.agent/workflows/audit-milestone.md` | 108 | 2.5 KB |
| `.agent/workflows/check-todos.md` | 81 | 1.9 KB |
| `.agent/workflows/complete-milestone.md` | 193 | 4.8 KB |
| `.agent/workflows/debug.md` | 263 | 6.4 KB |
| `.agent/workflows/discuss-phase.md` | 124 | 2.8 KB |
| `.agent/workflows/execute.md` | 416 | 11.4 KB |
| `.agent/workflows/help.md` | 97 | 3.5 KB |
| `.agent/workflows/insert-phase.md` | 110 | 2.7 KB |
| `.agent/workflows/install.md` | 178 | 5.5 KB |
| `.agent/workflows/list-phase-assumptions.md` | 83 | 2.1 KB |
| `.agent/workflows/map.md` | 420 | 9.6 KB |
| `.agent/workflows/new-milestone.md` | 156 | 3.6 KB |
| `.agent/workflows/new-project.md` | 369 | 9.5 KB |
| `.agent/workflows/pause.md` | 177 | 4.5 KB |
| `.agent/workflows/plan-milestone-gaps.md` | 117 | 2.4 KB |
| `.agent/workflows/plan.md` | 441 | 12.3 KB |
| `.agent/workflows/progress.md` | 91 | 2.5 KB |
| `.agent/workflows/remove-phase.md` | 140 | 2.9 KB |
| `.agent/workflows/research-phase.md` | 185 | 3.8 KB |
| `.agent/workflows/resume.md` | 132 | 3.8 KB |
| `.agent/workflows/sprint.md` | 193 | 4.5 KB |
| `.agent/workflows/update.md` | 202 | 5.6 KB |
| `.agent/workflows/verify.md` | 290 | 7.3 KB |
| `.agent/workflows/web-search.md` | 122 | 3.1 KB |
| `.agent/workflows/whats-new.md` | 81 | 2.6 KB |
| `.gemini/GEMINI.md` | 68 | 1.9 KB |
| `.gsd/examples/cross-platform.md` | 100 | 2.2 KB |
| `.gsd/examples/multi-wave-workflow.md` | 257 | 5.8 KB |
| `.gsd/examples/quick-reference.md` | 74 | 2.4 KB |
| `.gsd/examples/workflow-example.md` | 140 | 2.5 KB |
| `.gsd/STATE.md` | 68 | 2.9 KB |
| `.gsd/templates/architecture.md` | 68 | 2.5 KB |
| `.gsd/templates/context.md` | 92 | 1.5 KB |
| `.gsd/templates/DEBUG.md` | 124 | 3.1 KB |
| `.gsd/templates/decisions.md` | 38 | 622 B |
| `.gsd/templates/discovery.md` | 123 | 2.6 KB |
| `.gsd/templates/journal.md` | 47 | 851 B |
| `.gsd/templates/milestone.md` | 92 | 1.8 KB |
| `.gsd/templates/phase-summary.md` | 53 | 1.1 KB |
| `.gsd/templates/PLAN.md` | 91 | 2.0 KB |
| `.gsd/templates/project.md` | 125 | 2.0 KB |
| `.gsd/templates/requirements.md` | 93 | 2.1 KB |
| `.gsd/templates/RESEARCH.md` | 76 | 1.5 KB |
| `.gsd/templates/roadmap.md` | 104 | 1.8 KB |
| `.gsd/templates/spec.md` | 52 | 1.2 KB |
| `.gsd/templates/sprint.md` | 58 | 1.1 KB |
| `.gsd/templates/stack.md` | 63 | 1.4 KB |
| `.gsd/templates/state_snapshot.md` | 133 | 2.6 KB |
| `.gsd/templates/state.md` | 93 | 1.5 KB |
| `.gsd/templates/SUMMARY.md` | 104 | 1.9 KB |
| `.gsd/templates/todo.md` | 33 | 628 B |
| `.gsd/templates/token_report.md` | 80 | 1.4 KB |
| `.gsd/templates/UAT.md` | 169 | 2.9 KB |
| `.gsd/templates/user-setup.md` | 117 | 1.9 KB |
| `.gsd/templates/VERIFICATION.md` | 71 | 1.5 KB |
| `adapters/CLAUDE.md` | 78 | 1.9 KB |
| `adapters/GEMINI.md` | 93 | 2.0 KB |
| `adapters/GPT_OSS.md` | 131 | 2.8 KB |
| `client response/archtecture they want.jpeg` | — | 46.4 KB |
| `client response/extracted_defects.txt` | — | 19.3 KB |
| `client response/OfficeX Project Review — Scalezix Completion Update (23 Oct 2026) (1).docx` | — | 24.3 KB |
| `client response/OfficeX Rent Roll – UAT Defect Log (31 Oct 2026).pdf` | — | 371.6 KB |
| `client response/OfficeX Rent Roll Defect List (19 Nov 2026).xlsx` | — | 9.9 KB |
| `client response/OfficeX Rent Roll Defect List 2 by scalezix(19 Nov 2026).xlsx` | — | 11.8 KB |
| `client response/OfficeX Tenant Payment & Settlement Architecture.docx` | — | 17.8 KB |
| `client response/OFFICEX_Common_Platform_Suite_Development_Specification_Scalezix.pdf` | — | 172.2 KB |
| `client response/OFFICEX_Compliance_Management.pdf` | — | 481.7 KB |
| `client response/OFFICEX_Registration_Onboarding_Specification_Scalezix_v1.0.docx` | — | 569.8 KB |
| `client response/OfficeX_Rent_Roll_Defect_Retest_08-Dec-2026.pdf` | — | 40.5 KB |
| `client response/OFFICEX_Rent_Roll_Final_Implementation_Document_V2.1_Scalezix.docx` | — | 134.6 KB |
| `client response/OFFICEX_Rent_Roll_Import_Template_examplev1.0.xlsx` | — | 64.9 KB |
| `client response/OfficeX_Rent_Roll_Master_UAT_Report_17-Dec-2026.pdf` | — | 65.8 KB |
| `client response/OFFICEX_Rent_Roll_Screen_by_Screen_UX_Specification_V1.0_Scalezix.docx` | — | 751.8 KB |
| `client response/OfficeX_Rent_Roll_Use-Case_Retest_16-Dec-2026.pdf` | — | 45.7 KB |
| `client response/OFFICEX_Visitor_Compliance_SaaS_Functional_Specification_UAT.pdf` | — | 205.1 KB |
| `client response/rent aggreement/Draft Rent Agreement A-24 Sector-68 JEE Electrical.docx` | — | 33.9 KB |
| `client response/rent aggreement/Final Draft LOI -Noida One.docx` | — | 28.3 KB |
| `client response/rent aggreement/Final Lease agreement MJ Infralogg.pdf` | — | 6.61 MB |
| `client response/rent aggreement/Lease Agreement Adjecti - Joy Tower-Updated.docx` | — | 37.0 KB |
| `client response/rent aggreement/Licence Deed - SRS (4th Floor).docx` | — | 34.3 KB |
| `client response/rent aggreement/Rent Agreement Grain Milling (2).docx` | — | 38.8 KB |
| `client response/sample electricity bills/CODESQUADZ ELECTRICITY BILL FOR AUGUST26.pdf` | — | 315.1 KB |
| `client response/sample electricity bills/CODESQUADZ GENSET RENT INVOICE FOR SEP'26.pdf` | — | 349.0 KB |
| `client response/sample electricity bills/CODESQUADZ RENT INVOICE FOR OCT'26.pdf` | — | 349.5 KB |
| `client response/sample electricity bills/Sample Electricity Bills.xlsx` | — | 16.0 KB |
| `client response/shared eco system.jpeg` | — | 37.0 KB |
| `client response/test example pdf of invoice.pdf` | — | 281.0 KB |
| `client response/test-sample-certificates/CEIG_Electrical_Safety_Approval_Sample.pdf` | — | 1.1 KB |
| `client response/test-sample-certificates/Fire_Safety_NOC_FormB_Sample.pdf` | — | 1.1 KB |
| `client response/test-sample-certificates/Lift_Operating_License_FormA_ExpiringSoon_Sample.pdf` | — | 1.0 KB |
| `client response/test-sample-certificates/SPCB_Pollution_CTO_Expired_Sample.pdf` | — | 1.0 KB |
| `client response/visitor_compliance_spec_extracted.txt` | — | 41.1 KB |
| `data/compliance-db.json` | 14 | 205 B |
| `data/officex_ratelimit.json` | 1 | 172 B |
| `data/otps.json` | 134 | 3.3 KB |
| `data/visitor-compliance-db.json` | 18 | 363 B |
| `documents/bud_extracted.txt` | — | 101.8 KB |
| `documents/business_spec_extracted.txt` | — | 33.4 KB |
| `documents/logo.jpeg` | — | 71.8 KB |
| `documents/OfficeX BUD.pdf` | — | 706.5 KB |
| `documents/OfficeX Business Specification v3.1.docx` | — | 54.4 KB |
| `documents/OfficeX DayWise Plan.xlsx` | — | 14.3 KB |
| `documents/OfficeX Gap Flow Logic G01-G20.pdf` | — | 265.8 KB |
| `documents/OfficeX Proposal 13 August.pdf` | — | 795.3 KB |
| `documents/OFFICEX RentRoll Live Client Testing Guide(31-10-2026).docx` | — | 14.9 KB |
| `documents/OFFICEX_Master_Build_Spec_For_AI_Agent.md` | 792 | 69.6 KB |
| `documents/OfficeX_Real_Project_Status.xlsx` | — | 66.4 KB |
| `documents/OFFICEX_Rent_Roll_Live_Client_Testing_Guide.doc` | — | 14.9 KB |
| `drizzle/0000_melodic_donald_blake.sql` | 161 | 8.4 KB |
| `drizzle/0001_dry_gideon.sql` | 415 | 25.9 KB |
| `drizzle/0002_keen_swordsman.sql` | 636 | 34.9 KB |
| `drizzle/0003_rent_roll_p0.sql` | 488 | 30.9 KB |
| `drizzle/0004_rent_roll_p1.sql` | 223 | 14.8 KB |
| `drizzle/0005_rent_roll_import.sql` | 145 | 6.0 KB |
| `drizzle/0006_rent_roll_p3.sql` | 143 | 5.8 KB |
| `drizzle/0007_rent_roll_invoice_line.sql` | 32 | 1.7 KB |
| `drizzle/0008_marketplace_full.sql` | 66 | 2.7 KB |
| `drizzle/0009_vendor_fm_full.sql` | 97 | 3.8 KB |
| `drizzle/0010_broker_and_seeker_full.sql` | 48 | 2.1 KB |
| `drizzle/0011_marketplace_loi_and_lease.sql` | 12 | 567 B |
| `drizzle/0012_rent_roll_advanced.sql` | 156 | 7.6 KB |
| `drizzle/meta/_journal.json` | 41 | 774 B |
| `drizzle/meta/0000_snapshot.json` | 1109 | 27.8 KB |
| `drizzle/meta/0001_snapshot.json` | 3884 | 99.6 KB |
| `drizzle/meta/0002_snapshot.json` | 8214 | 213.3 KB |
| `drizzle/meta/0003_snapshot.json` | 12227 | 317.8 KB |
| `drizzle/meta/0004_snapshot.json` | 14095 | 366.3 KB |
| `extracted_media/onboarding/word/media/image1.png` | — | 513.0 KB |
| `extracted_media/signin/word/media/image1.png` | — | 513.0 KB |
| `extracted_media/signin/word/media/image2.png` | — | 371.1 KB |
| `office marketplace data/00_ALL_PROPERTIES_MASTER.xlsx` | — | 21.41 MB |
| `office marketplace data/01_COWORKING_SPACES.xlsx` | — | 7.43 MB |
| `office marketplace data/02_VIRTUAL_OFFICES.xlsx` | — | 1.11 MB |
| `office marketplace data/03_MANAGED_OFFICES.xlsx` | — | 4.85 MB |
| `office marketplace data/04_OFFICE_COMMERCIAL.xlsx` | — | 6.33 MB |
| `office marketplace data/05_CITIES_MASTER.xlsx` | — | 39.7 KB |
| `office marketplace data/06_AMENITIES_LOOKUP.xlsx` | — | 6.5 KB |
| `office marketplace data/07_MEETING_ROOMS.xlsx` | — | 6.70 MB |
| `office marketplace data/08_DAY_PASS.xlsx` | — | 1.42 MB |
| `office marketplace data/json/all_properties_master.json` | — | 19.50 MB |
| `office marketplace data/json/cities_master.json` | 875 | 18.0 KB |
| `office marketplace data/json/commercial_leasing.json` | — | 5.89 MB |
| `office marketplace data/json/coworking_spaces.json` | — | 6.83 MB |
| `office marketplace data/json/day_passes.json` | 24026 | 1.30 MB |
| `office marketplace data/json/managed_offices.json` | — | 4.59 MB |
| `office marketplace data/json/meeting_rooms.json` | — | 6.16 MB |
| `office marketplace data/json/virtual_offices.json` | 15506 | 1.08 MB |
| `public/apple-touch-icon.png` | — | 35.6 KB |
| `public/favicon.ico` | — | 98.7 KB |
| `public/file.svg` | — | 391 B |
| `public/globe.svg` | — | 1.0 KB |
| `public/images/card_ai_hd.jpg` | — | 127.5 KB |
| `public/images/card_fm_hd.jpg` | — | 137.1 KB |
| `public/images/card_managed_hd.jpg` | — | 115.6 KB |
| `public/images/card_office_marketplace.jpg` | — | 111.0 KB |
| `public/images/card_saas_hd.jpg` | — | 143.3 KB |
| `public/images/district_bangaloreorr.jpg` | — | 162.1 KB |
| `public/images/district_cybercity.jpg` | — | 162.9 KB |
| `public/images/district_giftcity.jpg` | — | 156.3 KB |
| `public/images/district_mumbaibkc.jpg` | — | 163.1 KB |
| `public/images/district_prahladnagar.jpg` | — | 200.2 KB |
| `public/images/district_sghighway.jpg` | — | 139.7 KB |
| `public/images/features/OfficeX - Complete Portfolio Dashboard.jpg` | — | 141.0 KB |
| `public/images/features/OfficeX - Complete Portfolio Dashboard.png` | — | 293.6 KB |
| `public/images/features/OfficeX - Lease Registry Dashboard.jpg` | — | 75.4 KB |
| `public/images/features/OfficeX - Lease Registry Dashboard.png` | — | 138.6 KB |
| `public/images/features/OfficeX - Pipeline Kanban Board.jpg` | — | 63.3 KB |
| `public/images/features/OfficeX - Pipeline Kanban Board.png` | — | 100.9 KB |
| `public/images/features/OfficeX - Premium Marketing Experience.jpg` | — | 291.7 KB |
| `public/images/features/OfficeX - Premium Marketing Experience.png` | — | 739.1 KB |
| `public/images/features/OfficeX - Property Search & Discovery.jpg` | — | 84.4 KB |
| `public/images/features/OfficeX - Property Search & Discovery.png` | — | 412.8 KB |
| `public/images/hero_compliance_campus.jpg` | — | 993.0 KB |
| `public/images/hero_compliance_governance.jpg` | — | 725.9 KB |
| `public/images/hero_compliance_studio.jpg` | — | 707.9 KB |
| `public/images/hero_scene_campus_atrium.jpg` | — | 172.8 KB |
| `public/images/hero_scene_facility_crew.jpg` | — | 118.1 KB |
| `public/images/hero_scene_turnstile_security.jpg` | — | 143.8 KB |
| `public/images/hero_scene_vendor_working.jpg` | — | 116.7 KB |
| `public/images/marketplace_commercial_hero.jpg` | — | 141.4 KB |
| `public/images/office_marketplace_hero_luxury.jpg` | — | 64.3 KB |
| `public/images/officex_clean_cre_hero.jpg` | — | 144.0 KB |
| `public/images/officex_digital_platform_v2.jpg` | — | 143.3 KB |
| `public/images/officex_platform_dark_ecosystem.jpg` | — | 106.3 KB |
| `public/images/officex_prestige_cre_hero.jpg` | — | 99.9 KB |
| `public/images/officex_recommended_hero_banner.jpg` | — | 89.2 KB |
| `public/images/pro_housekeeping_specialist.jpg` | — | 91.0 KB |
| `public/images/pro_hvac_engineer.jpg` | — | 101.3 KB |
| `public/images/pro_mep_technician.jpg` | — | 120.8 KB |
| `public/images/pro_property_manager.jpg` | — | 110.7 KB |
| `public/images/pro_security_officer.jpg` | — | 126.1 KB |
| `public/images/showcase_cleaning_hd.jpg` | — | 100.6 KB |
| `public/images/showcase_commercial_warmshell.jpg` | — | 122.3 KB |
| `public/images/showcase_fire_hd.jpg` | — | 96.2 KB |
| `public/images/showcase_hvac_hd.jpg` | — | 101.3 KB |
| `public/images/showcase_landscaping_hd.jpg` | — | 210.3 KB |
| `public/images/showcase_lifts_hd.jpg` | — | 167.9 KB |
| `public/images/showcase_managed_coworking.jpg` | — | 127.4 KB |
| `public/images/showcase_mep_hd.jpg` | — | 120.8 KB |
| `public/images/showcase_office_techhorizon_hd.jpg` | — | 162.4 KB |
| `public/images/showcase_pest_hd.jpg` | — | 88.5 KB |
| `public/images/showcase_security_guards.jpg` | — | 99.8 KB |
| `public/images/showcase_single_tower.jpg` | — | 66.4 KB |
| `public/images/space_gift_one_tower.jpg` | — | 140.0 KB |
| `public/images/space_prahlad_capital.jpg` | — | 170.9 KB |
| `public/images/work_fm_technician.jpg` | — | 125.1 KB |
| `public/images/work_intelligence_analytics.jpg` | — | 77.2 KB |
| `public/images/work_manage_governance.jpg` | — | 125.9 KB |
| `public/images/work_marketplace_leasing.jpg` | — | 125.1 KB |
| `public/images/work_operate_cafm.jpg` | — | 151.1 KB |
| `public/images/work_pricing_agreement.jpg` | — | 100.4 KB |
| `public/images/workspace_dedicated_desks.jpg` | — | 138.0 KB |
| `public/images/workspace_managed_suite.jpg` | — | 123.2 KB |
| `public/images/workspace_private_cabin.jpg` | — | 128.0 KB |
| `public/logo-removebg-preview.png` | — | 108.2 KB |
| `public/logo.png` | — | 108.2 KB |
| `public/mockup-compliance-clean.jpg` | — | 125.9 KB |
| `public/mockup-compliance-clean.png` | — | 2.04 MB |
| `public/mockup-crm-clean.png` | — | 100.9 KB |
| `public/mockup-helpdesk-clean.jpg` | — | 151.1 KB |
| `public/mockup-helpdesk-clean.png` | — | 2.27 MB |
| `public/mockup-ppm-clean.jpg` | — | 125.1 KB |
| `public/mockup-ppm-clean.png` | — | 2.15 MB |
| `public/mockup-rentroll-clean.png` | — | 138.6 KB |
| `public/mockup-visitors-clean.jpg` | — | 143.8 KB |
| `public/mockup-visitors-clean.png` | — | 1.99 MB |
| `public/name-removebg-preview.png` | — | 67.1 KB |
| `public/next.svg` | — | 1.3 KB |
| `public/OfficeX_Bulk_Rent_Roll_Template.xlsx` | — | 30.6 KB |
| `public/officex-logo-full.png` | — | 201.2 KB |
| `public/officex-shield.png` | — | 108.2 KB |
| `public/officex-wordmark.png` | — | 67.1 KB |
| `public/templates/OFFICEX_Rent_Roll_Import_Template_SAMPLE.xlsx` | — | 72.4 KB |
| `public/templates/OFFICEX_Rent_Roll_Import_Template.xlsx` | — | 64.9 KB |
| `scratch/build_clean_pricing_ui.py` | — | 72.3 KB |
| `scratch/check_active_data.js` | 21 | 1.4 KB |
| `scratch/check_bank_data.js` | 27 | 803 B |
| `scratch/check_buildings.js` | 11 | 465 B |
| `scratch/check_contract_join.js` | 28 | 993 B |
| `scratch/check_deleted_data.js` | 11 | 485 B |
| `scratch/check_deleted_spaces.js` | 15 | 682 B |
| `scratch/check_markers.py` | — | 656 B |
| `scratch/check_prop_ids.js` | 15 | 574 B |
| `scratch/check_restore.js` | 21 | 1.1 KB |
| `scratch/check_schema.js` | 11 | 446 B |
| `scratch/check_shivalik.js` | 19 | 781 B |
| `scratch/check_sub.js` | 15 | 546 B |
| `scratch/cleanup_retest_dummy_rows.ts` | 83 | 3.8 KB |
| `scratch/cleanup_visitor_qa.ts` | 42 | 2.5 KB |
| `scratch/ensure_helpdesk_tables.ts` | 141 | 5.9 KB |
| `scratch/ensure_ppm_tables.ts` | 74 | 2.8 KB |
| `scratch/find_user_data.js` | 85 | 3.6 KB |
| `scratch/fix_db_links.js` | 26 | 1.4 KB |
| `scratch/generate_client_docx.ts` | 737 | 23.9 KB |
| `scratch/generate_excel_template.js` | 395 | 13.5 KB |
| `scratch/generate_response_17dec_pdf.ts` | 515 | 28.9 KB |
| `scratch/generate_response_pdf.ts` | 345 | 16.2 KB |
| `scratch/inspect_all_data.js` | 92 | 3.2 KB |
| `scratch/purge_qa_test_data.js` | 151 | 5.8 KB |
| `scratch/purge_users_clean.js` | 169 | 8.4 KB |
| `scratch/read_sheets.js` | 28 | 1.1 KB |
| `scratch/response_report_17dec.html` | — | 27.8 KB |
| `scratch/response_report.html` | — | 15.0 KB |
| `scratch/restore_hierarchy_modal.py` | — | 1.6 KB |
| `scratch/restore.js` | 26 | 1.3 KB |
| `scratch/seed_tax_config.js` | 39 | 1.1 KB |
| `scratch/test_bank_response.js` | 22 | 758 B |
| `scratch/test_billing_suite.ts` | 208 | 9.0 KB |
| `scratch/test_e2e_all_defects.ts` | 186 | 10.1 KB |
| `scratch/test_oauth.js` | 21 | 506 B |
| `scratch/test_per_item_gst.js` | 52 | 1.7 KB |
| `scratch/test_portal_contracts.js` | 40 | 1.2 KB |
| `scratch/test_portal_query.js` | 32 | 1.1 KB |
| `scratch/test_pricing_api.js` | 63 | 2.4 KB |
| `scratch/test_rent_roll_7_fixes.ts` | 287 | 13.1 KB |
| `scratch/test_sub_query.js` | 27 | 810 B |
| `scratch/test-real-calculations-and-dates.cjs` | 136 | 5.2 KB |
| `scratch/update_admin_pricing_builder.py` | — | 92.8 KB |
| `scratch/update_admin_pricing.py` | — | 94.0 KB |
| `scratch/update_user_role.js` | 11 | 470 B |
| `scratch/verify_helpdesk_engine.ts` | 152 | 5.7 KB |
| `scratch/verify_helpdesk_full_audit.ts` | 433 | 20.4 KB |
| `scratch/verify_helpdesk_ui_cdp.ts` | 238 | 10.1 KB |
| `scratch/verify_invoice_pdf.ts` | 51 | 2.3 KB |
| `scratch/verify_operations_modules.ts` | 52 | 2.3 KB |
| `scratch/verify_ppm_engine.ts` | 106 | 5.1 KB |
| `scratch/verify_ppm_full_audit.ts` | 388 | 19.3 KB |
| `scratch/verify_ppm_slots.ts` | 59 | 2.1 KB |
| `scratch/verify_ppm_ui_cdp.ts` | 223 | 8.8 KB |
| `scratch/verify_property_scope.ts` | 242 | 13.6 KB |
| `scratch/verify_rent_roll_retest_pdf.ts` | 301 | 13.3 KB |
| `scratch/verify_suite_subscriptions.ts` | 109 | 4.9 KB |
| `scratch/verify_visitor_extra_edges.ts` | 253 | 11.4 KB |
| `scratch/verify_visitor_full_audit.ts` | 672 | 31.2 KB |
| `scratch/verify_visitor_math.ts` | 220 | 8.6 KB |
| `scratch/verify_visitor_ui_cdp.ts` | 287 | 13.7 KB |
| `scripts/migrate_rr_wave5.ts` | 51 | 1.8 KB |
| `scripts/verify_auth_option_b_and_security.ts` | 931 | 36.7 KB |
| `scripts/verify_contract_amendment_flow.ts` | 875 | 32.3 KB |
| `scripts/verify_cross_dashboard_isolation.ts` | 1168 | 47.5 KB |
| `scripts/verify_vc_suite.ts` | 1786 | 76.5 KB |

</details>

---
*Generated safely with zero `.env*`, private key, `node_modules`, `.next`, or `.git` contents.*