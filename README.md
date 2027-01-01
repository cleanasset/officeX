# OfficeX

Commercial real estate SaaS & Marketplace platform built with **Next.js 16**, **TypeScript**, **Drizzle ORM**, and **Supabase (PostgreSQL)**.

---

## Project Folder Map

| Folder | What lives here |
|---|---|
| `src/` | All application source code (pages, API routes, components, business logic) |
| `src/app/` | Next.js App Router pages & API routes (`src/app/api/**`) |
| `src/lib/rent-roll/` | Core Rent Roll logic: billing, aging, RBAC allowlists (`permissions.ts`), auth (`auth-context.ts`), delegation (`delegation-access.ts`) |
| `src/components/` | Shared UI components, modals, sidebars |
| `src/db/` | Drizzle schemas (`schema.ts`, `rent-roll-schema.ts`) and DB client |
| `public/` | Active static assets: logos, favicon, mockup PNGs, and `public/templates/` Excel templates |
| `drizzle/` | PostgreSQL SQL migrations (`0000`–`0013`) |
| `data/` | Runtime/seed data files *(keep at root)* |
| `office marketplace data/` | Master Excel data read by `src/lib/marketplace-master.ts` *(keep at root)* |
| `docs/client-response/` | All client feedback PDFs, defect logs, retest reports, sample bills, rent agreements & certificates |
| `docs/specs/` | Project specifications (`OfficeX BUD.pdf`, Business Spec v3.1, Proposal, Gap Flow Logic, DayWise Plan, extracted media) |
| `scripts/` | Utility scripts (old one-off scripts archived in `scripts/archive-scratch/`) |

---

## Quick Commands

```bash
npm run dev      # Start local dev server at http://localhost:3000
npm run build    # Production build
npx tsc --noEmit # TypeScript type check
```

## Key Rent Roll RBAC Reference

Canonical role allowlists live in `src/lib/rent-roll/permissions.ts`:
- `RR_OWNER_ADMIN_ROLES` — Owner, Org Admin, Owner Principal, Client Principal, Super Admin
- `RR_FINANCE_APPROVER_ROLES` — Owner/Admin + Finance Manager / Checker / Controller / Approver
- `RR_FINANCIAL_READ_ROLES` — Owner/Admin + Finance + Property Manager + Auditor (read-only)
- `RR_FINANCIAL_MAKER_WRITE_ROLES` — Drafts & ops prep (no final approvals)
- `RR_CONTRACT_WRITE_ROLES` — Lease drafts, edits, renewals, submit (includes Leasing Manager)
- `RR_OPS_READ_ROLES` / `RR_OPS_WRITE_ROLES` — Includes Facility Manager for meters & CAM

> **Deployment Note:** Always commit and push manually. After pushing, confirm the Vercel build passes green before sharing with the client.
