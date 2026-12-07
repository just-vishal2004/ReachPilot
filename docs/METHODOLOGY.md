# ReachPilot assignment methodology

**Project:** ReachPilot — a local-first tool for researching Indian startup founders and preparing evidence-grounded outreach drafts.\
**Implementation snapshot:** 2026-12-07 (Asia/Kolkata)

> **Assignment source note:** This methodology was checked against the original “Proofr — Tech Internship Assignment Brief” available in the project conversation and the acceptance criteria listed for this review. The PDF itself is not in the workspace. This document does not add requirements beyond the brief context and criteria available here.

## 1. Approach

ReachPilot implements the main stages of the brief's cold-outreach workflow: create a candidate profile from a reviewed resume, discover and rank founder opportunities, inspect founder/company evidence, draft a personalized message, review/edit it, and track user-recorded outreach. The current profile path begins with a PDF/DOCX upload; the review form lets the user add information manually, including when extraction finds no usable text. There is no standalone blank-profile creation flow that skips uploading a file.

The project favors traceable data and explicit user actions. Resume parsing does not directly write confirmed profile information. Match explanations are persisted with each run. Directory attributes retain source/evidence links and provenance. Draft generation uses fixed deterministic composition. Approval, sent, reply, follow-up, and close actions are explicit user actions; the application does not send email.

The active directory is currently empty. A read-only query of `prisma/dev.db` on 2026-12-07 found 0 `Startup`, 0 `Founder`, 0 `FounderStartup`, 0 `StartupFact`, 0 `FounderFact`, 0 `FounderContact`, 0 `Source`, and 0 `Evidence` rows. The historical research manifest was not imported because the source-reuse review did not establish a sufficiently clear basis for retaining excerpts and compiling the directory. **Zero replacement candidates were approved for import.** Data-quality review does not grant reuse permission. Local curator research files are intentionally omitted from this public submission while reuse questions remain unresolved.

Thus the interface and services can operate against an empty directory and synthetic test fixtures, but ReachPilot cannot currently demonstrate a complete real-founder matching or outreach workflow. It provides no live recommendations from a populated real dataset.

## 2. Data sourcing

### Method used

The directory work so far used manual review of publicly accessible pages. Researchers opened the underlying page or document, recorded a URL, title, access date, short excerpt, and locator, and connected that evidence to a specific claim. Search snippets were treated only as leads. No automated scraping, access-control bypass, or founder contact collection was used.

The MVP's directory definition is an Indian startup with an evidence-backed Indian headquarters. A registered office, branch, or generic office label is not silently converted to a headquarters claim. A country derived from a sourced Indian HQ city is represented as `NORMALIZED` with a named rule and explanation; the excerpt remains the exact source wording. The current rule `HQ_CITY_TO_COUNTRY_V1` is used only for a sourced HQ city. A curator review timestamp is not created automatically.

### Sources investigated and why records were not imported

Research reviewed official company pages, public-sector resources, incubator or ecosystem material, and other public sources. Public accessibility and factual accuracy do not by themselves permit republication of excerpts or compilation into a directory. Some reviewed pages did not establish clear excerpt or database-reuse permission; at least one source's terms restricted directory compilation. Open-data licenses apply only to resources actually published under them and do not automatically cover third-party material or founder information. Some reviewed public datasets provided aggregate statistics rather than named startup and founder records. The replacement research did not establish both a complete evidence chain and a clear reuse basis for any candidate. Accordingly, no candidate was approved and no research manifest was imported.

The importer accepts a strict versioned JSON manifest, allowlists source types and startup/founder fact keys, validates references, and requires evidence for names, claims, and founder-startup relationships. Startup identity deduplication uses a curator-reviewed website domain. Founders are resolved using stable curator references or explicit existing IDs, never name alone. Evidence/source records and fact changes are handled transactionally through the fact-history service. Conflicting claims remain `CONFLICTED`; a curator must resolve them. Historical facts are retained and replaced facts become `STALE`.

`StartupFact` and `FounderFact` represent attribute claims and carry explicit provenance: `SOURCE_STATED`, `NORMALIZED`, or `INFERRED`; `UNKNOWN` is reserved for legacy database rows. A normalized claim needs a rule and explanation. Curator review is recorded separately and is not inferred from provenance. `FounderStartup` is an evidence-backed relationship assertion and does not have its own provenance/review field in the current schema. Its evidence link is not proof of a human review. The importer enforces evidence linkage and shape; human review must assess whether the excerpt truly supports the claim.

No directory facts or founder contact records have been imported into the local SQLite database. Manifest shape validation is not proof of factual correctness or permission to reuse sources.

## 3. Email-finding method

**Email discovery is not implemented.** No founder email addresses have been discovered, verified, or stored for the real directory. The schema contains a `FounderContact` model with an evidence reference and a default `UNVERIFIED` status, but the importer rejects contact/email fields and no contact discovery or verification workflow is present. Drafts do not use recipient addresses. The assignment's no-real-founder-outreach constraint is respected: ReachPilot has no email-sending endpoint and does not send messages.

A future process should be conservative and source-specific:

1. Confirm each founder identity and company relationship from a checked company or other authoritative page. Search the company's own contact, team, or careers pages first; record a published business/recruiting address only if the page clearly presents it for that purpose.
2. If no address is published, a future tool could query a permitted professional-contact provider using the verified founder name and official company domain. Do not infer an address from a naming pattern, use private personal addresses, or treat a provider result as company-published.
3. Apply a separate email verification step. Preserve the distinction between `UNVERIFIED`, `SOURCE_BACKED` (a source publishes it), and `STALE`; source-backed is not a deliverability guarantee. A verification service's “valid” result is also a point-in-time technical signal, not permission to contact.
4. Provide a correction/removal path and minimize retention. Do not collect phone numbers or unrelated personal details.
5. Until such a workflow is built, keep recipient email empty and use the draft only as text for review.

This is a future method, not a report of work already performed. Any provider use would require review of its terms, data protection practices, allowed purposes, and the source's terms before contact data is collected.

## 4. Matching and personalisation

### Matching

Matching is deterministic (`deterministic-v1`), with weights defined in `src/modules/matching/matching-schema.ts`:

| Component | Weight |
| --- | ---: |
| Confirmed skills | 30 |
| Confirmed work experience | 25 |
| Professional interests | 15 |
| Confirmed profile summary | 15 |
| Founder relationship role | 10 |
| Education | 5 |

Text is Unicode-normalized, lowercased, tokenized into whole words and phrases up to four words, and compared by exact term equality. A small explicit alias list covers spelling/abbreviation variants such as `JS`/`JavaScript` and `Node.js`/`NodeJS`. It does not infer semantic similarity, use embeddings, or use an LLM.

For each available component, the engine calculates the fraction of profile terms that exactly overlap with supported startup context (sector/description) or, for founder role, the relationship role. It takes the weighted mean across **active** components and rounds to an integer ranking score. Evidence coverage is reported separately as active component weight divided by 100; the score is not a probability or confidence. Missing profile components are omitted from the active denominator and listed as missing information. If active components have no term overlap, the opportunity is excluded instead of being shown as a match.

Eligibility requires a current, evidence-supported selected founder name; a current, evidence-supported selected startup name; exactly one eligible current country fact set to India and one eligible current headquarters fact; and a current founder-startup relationship with a nonblank role and usable evidence linked to a source. Archived entities, stale/conflicted/unknown facts, unresolved required conflicts, unsupported evidence, unreviewed normalized/inferred facts, missing roles, stale/conflicted relationships, and zero-usable/zero-overlap comparisons are excluded with reasons. A relationship has evidence but the current model has no independent relationship curator-review flag; explanations disclose this limitation.

One run is persisted as a `MatchRun` with a profile snapshot, algorithm version, exclusions, and `MatchResult` explanation JSON. Results are founder-ranked, not startup-ranked: if a founder has multiple eligible startup relationships, the strongest opportunity is retained because the schema allows one result per founder per run. Ties use score, evidence coverage, normalized startup/founder names, and finally stable founder ID. Re-running creates a new historical run; it does not overwrite prior runs.

### Personalisation

Email drafting is deterministic and template-based (`generationProvider: TEMPLATE`); it is not LLM-generated. The service checks ownership of the saved matching result, confirmed profile, current selected founder/startup name facts, the selected current relationship, and the evidence snapshots before generating. It only selects confirmed profile records and eligible current evidence-linked facts represented in the persisted match explanation. Source-stated facts and curator-reviewed normalized/inferred facts can be used; unknown, stale, conflicted, malformed, or unreviewed normalized/inferred claims are excluded. If a supported fact no longer matches its saved snapshot or has an open conflict, drafting is rejected.

The subject and short body include a restrained founder greeting, relationship context, exact overlapping terms surfaced by the saved match, confirmed skills/experience (and limited education fallback), a reason for asking, a brief call-to-action, and a sign-off placeholder. The draft's `factsUsedJson` records profile facts, directory facts with provenance/evidence/source, matching signals, unavailable signals, and generated content. Users can edit and save a draft. Regeneration creates a new draft revision rather than overwriting earlier draft rows; saving edits changes that draft's current subject/body. Approval/sent outreach events snapshot subject/body for history. There is no email-send API.

Important limitation: deterministic word/phrase overlap is interpretable but shallow. Shared terms do not establish real expertise, founder interest, culture fit, hiring intent, or likelihood of a response. The score must be reviewed as a sorting aid, not a recommendation guarantee.

## 5. Tools and AI used

- **Development:** Node.js 24 and npm, Next.js App Router, TypeScript, VS Code, and ChatGPT/Codex as an AI-assisted coding tool. Human review is still responsible for implementation decisions, evidence quality, and source permission decisions.
- **Product runtime:** no external AI service or API key is used. Ollama was considered optional in the design but is not part of the current workflow. There is no embedding model, vector database, or semantic matching service.
- **Resume parsing:** `pdf-parse` extracts PDF text locally; Mammoth extracts raw text from DOCX locally. The parser uses heading-based heuristics to propose summary, interests, skills, education, and experience; it does not use OCR or an AI model.
- **Validation and persistence:** Zod validates request/manifest/persisted JSON data; Prisma 6 uses SQLite; Vitest and focused test scripts cover module behavior with synthetic fixtures and isolated temporary databases.
- **Directory research:** manual browser page review. No automated scraping is implemented or used for the candidate research described here.

The use of AI in coding assistance should not be confused with AI-generated product recommendations or emails.

## 6. Tech stack and architecture

ReachPilot is a modular monolith: one Next.js application provides the App Router interface and backend Route Handlers, with server-only service modules organized by profile, directory, matching, discovery, email, and outreach. There are no microservices or third-party API dependencies in the core workflow.

Prisma models cover the local user, confirmed profile and child records, resume metadata, source/evidence, startup/founder facts and relationships, match runs/results, email drafts, and outreach events. SQLite is used for local development. Private resume files live outside `public/` under cryptographically generated storage keys; the database stores the generated key and document metadata, not a public URL. SQLite migrations are checked into `prisma/migrations/`.

Server-side modules resolve the local user rather than trusting a `userId` from request input. Reads and writes scope profile, runs, drafts, and outreach to that user. The MVP is single-user and does not provide real multi-user authentication. API input and stored explanation JSON are validated with Zod before use. Database transactions protect profile confirmation, matching-run persistence, fact transitions, draft operations, and outreach status/event updates.

## 7. Costs

### Current development costs

| Item | Current cost/status |
| --- | --- |
| Next.js, React, TypeScript, Prisma, SQLite, Zod, Vitest, PDF/DOCX parsing and multipart parsing packages | No paid license or subscription is required for this project setup; these are open-source packages. |
| AI, embedding, enrichment, email verification, and email delivery APIs | **$0 actual spend**; none is integrated or called. |
| Hosting and domain | **$0 actual spend**; the app is a local development project and no deployment/domain is configured. |
| Database | Local SQLite file; no managed database bill. |
| Computer/electricity | Uses the developer's existing MacBook; incremental electricity/hardware cost was not measured and is excluded. |

The repository does not contain billing records, so “$0 actual spend” means no paid service is configured or used in the inspected implementation, not an audited accounting statement.

### Optional future costs (estimates, not current expenses)

- Vercel currently lists Hobby at $0 for personal projects and Pro at $20/month. A project needing team/commercial usage may require a paid plan, and actual usage or other services may add charges. [Vercel pricing](https://vercel.com/pricing), [Pro plan details](https://vercel.com/docs/plans/pro-plan)
- Cloudflare Registrar currently lists `.com` at USD $11.17 for registration and renewal per year; availability, taxes, and future price changes can affect the total. [Registrar pricing](https://pricing.registrar.cloudflare.com/)
- A deployment needs durable storage for resumes and a persistent database. The current local SQLite/private-files arrangement should not be assumed to persist correctly on a serverless deployment; no hosting/storage/database provider or quote has been selected, so those costs are not estimated here.
- No email verification/enrichment provider is selected for ReachPilot. Manual source-by-source research may have no direct API fee. The Hunter price below is only an illustrative public-price scenario; any adoption would need a separate permission, privacy, coverage, and cost review. No savings are claimed.

#### Illustrative future email research cost per 1,000 founders

Hunter's official sources list Starter at **US$49 for monthly billing**, with **2,000 credits per month**. Annual billing costs **US$408 upfront** and provides **24,000 credits upfront**; US$34/month is only the annual plan's monthly equivalent, not a one-month subscription price. [Hunter plan and billing details](https://help.hunter.io/en/articles/6001212-hunter-all-in-one-outreach-plans), [official pricing page](https://hunter.io/pricing/)

The following is a **hypothetical one-month subscription scenario**, not a measured per-founder cost, ReachPilot expense, or implemented integration: if one made exactly one Email Finder request for each of up to 1,000 distinct founder records, the monthly Starter allowance is 2,000 credits and the subscription charge would be **US$49 for that month**. A founder record is not a lookup, and a lookup is not a separate verification. Hunter's credit guidance lists one credit for each email found and 0.5 credit for a separate Email Verifier request; it says no credits are used when Hunter cannot find or verify an email. Paid All-in-One plans also list automatic lead verification. Hunter states that repeated searches or verifications are counted once per calendar month. This scenario assumes one lookup per record and no separate Email Verifier requests; confirm applicable credit behavior for any actual workflow. [Hunter pricing-plan and credit FAQ](https://help.hunter.io/en/articles/11131690-pricing-plans-and-feature-faqs)

Actual usage would depend on whether each founder has a discoverable address, repeated lookups, whether verification is automatic or separately requested, and Hunter's applicable credit rules. No success or deliverability rate is assumed. The estimate excludes staff research/review time, taxes, currency conversion, extra usage, and data licensing. Annual billing is shown for comparison, not recommended to lower the headline estimate; it requires a US$408 upfront commitment. An actual budget would need a fresh price and terms review before use.

## 8. Limitations and trade-offs

- **No live directory:** source reuse and full evidence-chain questions remain unresolved; the matching interface honestly shows an empty-directory state. The initial curated manifest has not been imported, and zero replacement candidates were approved.
- **No standalone profile entry:** manual editing is available in the resume review flow, including after a textless upload, but a candidate cannot currently create a confirmed profile without first creating a resume record.
- **No email discovery or sending:** there are no contact records in the researched dataset, no verification workflow, no recipient address in generated drafts, and no sending integration.
- **Single local user:** the local-user resolver is for a one-user MVP, not an authentication or multi-tenant security system.
- **Resume extraction is heuristic:** PDF/DOCX text only; scanned PDFs and OCR are out of scope. Formatting variations can produce incomplete or misplaced suggestions, so the user must review and confirm. Suggestions are not written as profile facts automatically.
- **Resume deletion is incomplete:** files are privately stored and the storage module supports safe deletion, but the inspected routes do not provide a user-facing resume deletion workflow. This should be completed before treating data lifecycle controls as production-ready.
- **Evidence and rights:** evidence URLs and excerpts support traceability, not independent truth or reuse permission. Current provenance does not add a license/permission field. The importer cannot resolve entity identity or judge whether an excerpt substantively supports a claim; those remain curator responsibilities.
- **Relationship review:** founder-startup links require evidence but have no curator-review timestamp/status field distinct from their current/stale/conflicted status.
- **Matching quality:** exact phrase matching is deterministic and easy to explain, but may miss synonyms or reward incidental shared terms. Education has a small weight and can still be a weak signal. No user study or ranking quality evaluation against real records has been performed.
- **Deployment readiness:** there is no production hosting, durable file storage, managed database, backup plan, monitoring, or multi-user authentication configured.
- **Assignment demonstration:** because the eligible real directory is empty and founder contacts are absent, the working UI and synthetic integration tests cannot demonstrate real startup-to-founder matches or real-target email drafting/tracking. The principal data-dependent assignment workflow remains unproven end to end.

These limitations are surfaced instead of being hidden behind fabricated sample data, confidence percentages, or automated-send claims.

## 9. Beyond the product (brownie points)

The following are **future work**, not current capabilities:

1. Establish a source-by-source reuse policy and obtain permissions or record-level licenses; add coverage only when identity, current HQ, role, attribution, and reuse conditions are all supportable.
2. Build a small, curator-reviewed directory update workflow with source access-date refresh, stale-fact detection, conflict resolution, and corrections/removal handling.
3. Design a lawful founder contact discovery process using company-published business channels first, explicit contact-source provenance, separate deliverability verification, and data-minimization/retention controls.
4. Improve matching with reviewed synonym maps or local open-source semantic embeddings, while preserving deterministic baselines, component-level explanations, and no unsupported AI claims. Evaluate against a human-reviewed test set before changing ranking behavior.
5. Add optional email provider integration only after explicit user authorization, verified-recipient rules, consent/compliance review, rate limits, and audit logging. Keep sending disabled by default and do not conflate “approved” with “sent.”
6. Add reminders for follow-up dates; automation should never send follow-ups without a user-controlled action and clear audit trail.
7. Introduce authentication and tenant-scoped authorization if the product moves beyond a single local user.
8. Add durable encrypted resume storage, user-initiated deletion and cleanup, backups/retention policies, deployment monitoring, and a persistent production database before hosting real personal data.
