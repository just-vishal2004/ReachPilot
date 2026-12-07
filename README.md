# ReachPilot

ReachPilot is a local-first founder discovery and thoughtful cold-outreach workspace built for the Proofr tech internship assignment. It is designed to help a candidate turn a reviewed career profile into explainable startup/founder matches, evidence-grounded email drafts, and a manually maintained outreach history.

> **Important data limitation:** the active local directory currently contains **0 eligible startups and 0 founders**. The historical research manifests were not imported, and zero replacement candidates were approved. The application can show the honest empty-directory state, but it cannot demonstrate real-founder recommendations or a complete real-target workflow yet.

## What works

- Upload a PDF or DOCX resume (up to 5 MiB). Text extraction runs locally on the server; it does not use OCR or an external AI service. Extracted details remain suggestions until the user reviews and confirms them.
- Review, edit, remove, or add profile skills, education, experience, summary, and interests before saving a confirmed profile.
- Run deterministic matching against eligible directory records and retain match runs with explainable scoring components. The discovery page handles an empty directory without inventing results.
- View founder and startup facts with their supporting source/evidence references and fact provenance when directory records exist.
- Generate deterministic, evidence-grounded email drafts from confirmed profile data, eligible directory facts, and persisted matching signals. Edit, save, and regenerate drafts while preserving prior edits.
- Track user-recorded outreach actions such as approval, sent, reply, follow-up, and close. These are manual records, not email-provider events.
- Curate directory imports through a strict, versioned manifest and transactional importer. This tooling does not automatically collect or scrape startup data.

## Product limitations

- **No active directory data:** there are currently zero imported startups, founders, relationships, contacts, sources, and evidence records in the local database. Historical research candidates are not active entries. Matching and founder pages therefore have no real founder data to display.
- **No founder-email discovery or verification:** the application has not found, checked, or stored real founder email addresses. Drafts have no recipient address.
- **No email sending:** there is no SMTP, email-provider, or sending integration. “Sent” is recorded only after a user manually reports that action.
- **No authentication or multi-user support:** this is a single-user local MVP. Server services resolve one local user; it is not a production authentication or tenant-isolation system.
- **No OCR:** scanned PDFs and image-only resumes may return no usable text.
- **No production deployment:** hosting, a production database, durable file storage, backups, and monitoring are not configured.

## Screens and workflow

| Route | Purpose |
| --- | --- |
| `/` | Founder discovery, latest matching run, ranked results, and the empty-directory state. A confirmed profile is required to run matching. |
| `/profile` | Upload a resume or view the confirmed professional profile and readiness state. |
| `/profile/review/[resumeId]` | Review extracted suggestions alongside saved profile data, edit the complete profile, and explicitly confirm it. |
| `/founders/[founderId]` | Inspect a founder, selected startup relationship, current sourced facts, and evidence. Requires an imported founder record. |
| `/founders/[founderId]/draft` | Generate, edit, save, and regenerate a local email draft with its personalization evidence. |
| `/outreach` | View manually recorded outreach activity and filter by status. |
| `/outreach/drafts/[draftId]` | Open an outreach record, its associated founder/startup context, draft, and user-recorded activity. |

Intended flow: upload a resume → review and confirm the profile → run matching → inspect a founder and evidence → create and edit a draft → record outreach actions manually. The data-dependent middle of this flow cannot currently use real founders because the active directory is empty.

## Tech stack

Resolved versions in the current project installation:

- Node.js 24.21.0 in the development environment (no Node engine is pinned in `package.json`)
- Next.js 16.5.0 with App Router and React 19.3.1
- TypeScript 5.9.3
- Tailwind CSS 4.3.3
- Prisma CLI and `@prisma/client` 6.19.3
- SQLite
- Zod 4.6.7
- Vitest 4.1.12
- ESLint 9.39.5 with `eslint-config-next` 16.5.0
- `pdf-parse` 2.4.5, Mammoth 1.13.0, and Busboy 1.6.0 for PDF/DOCX extraction and multipart upload handling

## Architecture

ReachPilot is a **modular monolith**. One Next.js application serves the App Router pages and server-side Route Handlers. Feature services under `src/modules/` own profile, directory, matching, discovery, email drafting, and outreach behavior; UI components do not query Prisma directly.

Prisma 6 connects the app to local SQLite using `DATABASE_URL`. Checked-in migrations define the schema. The directory separates `Source` and `Evidence` from `Startup`, `Founder`, attribute facts, and founder–startup relationship assertions. Startup and founder facts carry explicit provenance; old rows can be represented as `UNKNOWN`, while new fact writes require explicit provenance. Facts retain history and evidence, and conflicting claims remain visible for curator resolution. A relationship requires evidence but does not have a separate fact-provenance field in the current schema.

Resume files use random opaque storage keys and are stored outside `public/` (by default under `data/private/resumes`). Database rows contain resume metadata and unconfirmed extraction suggestions; confirmed profile data is saved only after explicit review. Local-user resolution is server-side, but it is not a substitute for production authentication.

## Local setup

Requires Node.js and npm. From the repository root:

```bash
npm ci
if [ ! -f .env ]; then cp .env.example .env; fi
npx prisma generate
if [ ! -f prisma/dev.db ]; then touch prisma/dev.db; fi
npx prisma migrate deploy
```

`.env.example` sets `DATABASE_URL="file:./dev.db"`. Prisma resolves that SQLite URL relative to `prisma/schema.prisma`, so the local database is `prisma/dev.db`. Keep `.env` local; it is ignored by Git. `migrate deploy` applies checked-in migrations and creates the local database when needed.

Start the app:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Stop the server with `Ctrl+C`.

Available checks:

```bash
npm run db:check
npm run lint
npx tsc --noEmit
npx prisma validate
```

Focused test commands currently available in `package.json`:

```bash
npm run test:fact-history
npm run test:directory-import
npm run test:matching
npm run test:discovery
npm run test:provenance-migration
npm run test:resume-upload
npm run test:profile-onboarding
npm run test:email-drafts
npm run test:outreach
```

There is no aggregate `npm test` script. The test runner scripts create isolated temporary SQLite databases; they do not reset `prisma/dev.db`. `npm run db:check` connects to the database selected by `.env` and executes a read-only `SELECT 1`.

## Project structure

```text
src/app/             App Router pages and API Route Handlers
src/app/components/  Shared navigation, forms, cards, and workflow UI
src/lib/             Shared server-side Prisma client
src/modules/profile/ Resume parsing, private storage, review, confirmation
src/modules/directory/ Evidence, fact history, provenance, manifest importer
src/modules/matching/ Deterministic scoring and persisted explanation schemas
src/modules/discovery/ Founder and startup data loading for pages
src/modules/email/   Deterministic draft generation and persistence
src/modules/outreach/ Manual status transitions and activity history
prisma/              SQLite schema and migrations
scripts/             Database check and isolated test runners
research/directory/  Local-only curator research; excluded from public Git
docs/                Assignment methodology and database/email approach
examples/            Rejected illustrative import example
```

The local `research/directory/` materials are intentionally excluded from the public repository because some source-reuse permissions remain unresolved. Their relevant conclusions are summarized in the submission documents below; no research candidate is active directory data.

## Documentation

- [Assignment methodology](docs/METHODOLOGY.md) — implemented workflow, sourcing decisions, matching, costs, limitations, and future work.
- [Database and email approach](docs/DATABASE_AND_EMAIL_APPROACH.md) — current database counts and proposed sourcing/contact workflow.

## Privacy and safety

Resume bytes are stored locally outside the public web directory, under random generated names; the original filename is display metadata only. The upload and parser do not log resume contents. Extracted suggestions are unconfirmed until the user explicitly saves a reviewed profile. The repository ignores local environment files, SQLite databases, and private/generated local data.

No real founder emails have been collected or stored. The product does not send email, and the assignment workflow does not contact real founders. Public access to a source is not treated as permission to copy its text or compile a database: each source's terms and reuse scope need review. The current researched sources did not establish a sufficiently clear reuse basis and complete evidence chain for import, so the directory remains empty.

## Assignment status

| Requirement | Status |
| --- | --- |
| Resume upload, local PDF/DOCX extraction, review, and explicit profile confirmation | Implemented; extraction is heuristic, and scanned PDFs/OCR are out of scope. |
| Deterministic matching and persisted explanations | Implemented; real recommendations cannot be demonstrated until eligible directory data is imported. |
| Founder profiles with evidence and provenance | Implemented in the application; no real founder records are active. |
| Personalized email draft generation, editing, and review | Implemented deterministically from confirmed profile and eligible evidence; no recipient lookup or sending. |
| Manual outreach tracking | Implemented as explicit user-recorded events; no automatic provider events or follow-up sending. |
| Curated startup/founder database | Import foundation and research methodology implemented; active directory population is not complete (0 startups and 0 founders). |
| Founder email discovery and verification | Not implemented. |
| Email delivery integration | Not implemented. |
| Authentication, multi-user support, and production deployment | Not implemented. |

ReachPilot is a functional local product foundation, but the empty active directory is a material assignment limitation: no real founder matching, profile research, or target-specific outreach draft can be shown until source reuse and evidence requirements are resolved and a small dataset is reviewed and approved.
