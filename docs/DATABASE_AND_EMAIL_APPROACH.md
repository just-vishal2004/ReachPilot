# ReachPilot database and email approach

**Assignment note · implementation and research snapshot: 7 December 2026**

## 1. Current database

The local SQLite database at `prisma/dev.db` currently contains **0 eligible/imported startups and 0 founders**. A read-only count returned:

| Record type | Rows |
| --- | ---: |
| Startup | 0 |
| Founder | 0 |
| Founder–startup relationship | 0 |
| Founder contact | 0 |
| Source | 0 |
| Evidence | 0 |

The historical research manifest was not imported. Its records are research history, not active directory data. The source-reuse review left key permissions unresolved, and **zero replacement candidates were approved for import**. No founder email addresses have been discovered, verified, or stored.

## 2. Sourcing methodology

ReachPilot's directory importer accepts a manually curated, versioned manifest. A startup needs evidence-backed name, website, Indian country, and headquarters claims. Founder names, factual claims, and founder–startup relationships also need linked evidence. Each source records its URL, title, and access date; each evidence record stores a short excerpt and locator. Search snippets are leads only, never evidence.

The preferred source order is: (1) an applicable, record-level open dataset for fields it actually contains; (2) official company pages for company facts and team/leadership pages for names and roles; (3) government or incubator records that directly support the specific claim; and (4) reputable reporting when a primary source is unavailable, with corroboration where practical. Startup identity, legal entity, and product brand must not be conflated. An address or “Head Office” label is not silently upgraded to a headquarters claim.

Evidence traceability does not itself grant reuse permission. The review found that some official pages did not establish clear permission to retain excerpts or compile a directory, and some terms restrict directory compilation. Open-data licenses apply only to resources actually published under them; they do not automatically cover every portal page, third-party material, or founder information. Some reviewed public resources provide aggregate statistics rather than named company and founder records. The replacement research did not establish both a complete evidence chain and a clear reuse basis for any candidate. These unresolved issues are why the database remains empty. Local research records are excluded from this public submission; the conclusions here are self-contained.

## 3. Founder discovery

**Proposed workflow; not an implemented discovery service:** identify potential companies from a dataset whose license covers the intended reuse, then inspect each company's official About, Team, or Leadership page. Use official founder biographies, incubator/government pages, or reputable reporting only when they directly support a missing claim. Confirm the founder's identity and company relationship from the page itself; where feasible, cross-check with a second authoritative source. Record the role as stated, preserve parent-company/product-brand distinctions, and do not merge people by name alone. Keep only the minimum factual fields needed, with source, access date, locator, and claim-specific excerpt. A curator reviews the complete chain and rights basis before a manifest is approved. No automated scraping is part of this process.

## 4. Email discovery and verification

**Not implemented:** ReachPilot has no founder-email discovery or verification workflow. Its draft editor creates local drafts without a recipient address, and the application does not send email.

**Proposed workflow, subject to terms and privacy review:** check the company's own contact/team pages first and record only a publicly published business contact that is clearly associated with the founder or an appropriate business channel. If none is published, a suitable professional email-discovery provider could be considered only after confirming its terms allow this use and its source, retention, and privacy practices are acceptable. Do not guess address patterns or use personal webmail/private data. Check address syntax and the company's official domain; DNS/MX records can show mail-routing infrastructure exists, but cannot prove an individual mailbox exists. A provider's verification is a time-bound technical signal, not permission to contact. Treat **catch-all/accept-all** results as inconclusive because the domain may accept arbitrary recipients; treat **unknown** as unverified. Store the source and check date, keep status distinct from deliverability, and provide a correction/removal process. These checks have not been run on any founder.

No real founder will be contacted for the assignment. Draft review and manual outreach tracking do not constitute sending or delivery verification.

## 5. Cost per 1,000 founders

Hunter's official sources currently list Starter at **US$49 for monthly billing**, with **2,000 credits per month**. Annual billing is **US$408 upfront** for **24,000 credits available upfront**, equivalent to US$34/month over the year. That annual equivalent is not the price of a one-month subscription. [Hunter plan and billing details](https://help.hunter.io/en/articles/6001212-hunter-all-in-one-outreach-plans), [official pricing page](https://hunter.io/pricing/)

**Hypothetical one-month scenario:** assume exactly one Email Finder request for each of up to 1,000 distinct founder records, with no other usage. The one-month subscription charge is **US$49**, and the plan includes 2,000 monthly credits. This is not a measured per-founder cost: one founder record is not itself a lookup, a lookup is not the same as a verification, and the subscription fee is not a marginal unit price. Hunter lists one credit for an email found and 0.5 credit for a separate Email Verifier request; it says no credits are used when it cannot find or verify an email. Paid All-in-One plans list automatic lead verification. Hunter states that repeated searches or verifications are counted once per calendar month. This scenario assumes one lookup per record and no separate Email Verifier requests; verify the precise credit treatment before any real use. [Hunter pricing-plan and credit FAQ](https://help.hunter.io/en/articles/11131690-pricing-plans-and-feature-faqs)

Actual usage depends on whether each founder has a discoverable address, repeated lookups, verification behavior, and the applicable credit rules. No result or deliverability rate is assumed. Annual billing is included only for transparent comparison and is not recommended to lower the estimate; it requires a US$408 upfront commitment. This is not a ReachPilot expense, integration, or vendor recommendation. Actual ReachPilot spend on providers is **$0**; none is integrated or called. The scenario excludes research/review time, taxes, currency conversion, licensing, and any extra usage. Pricing and terms should be checked again before use.

## 6. Next steps

1. Find a dataset or obtain written permission whose scope covers the exact company fields and any retained excerpts; separately establish a suitable basis for founder names and roles.
2. Curate a small sample only where identity, website, Indian headquarters, founder relationship, and source attribution are all directly supportable. Preserve source wording and label normalized values explicitly.
3. Have a second reviewer check evidence and reuse conditions, validate the manifest, and review its proposed changes before any separately approved import.
4. Keep email research separate: first document provider terms and retention, then evaluate any permitted workflow without contacting founders during the assignment.

Until those checks are complete, the honest directory size remains zero.
