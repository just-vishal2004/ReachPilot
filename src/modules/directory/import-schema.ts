import { isIP } from "node:net";

import { z } from "zod";
import { factProvenanceSchema } from "./provenance";

export const STARTUP_FACT_KEYS = [
  "name",
  "website",
  "description",
  "sector",
  "headquarters",
  "country",
  "foundedYear",
  "stage",
] as const;

export const FOUNDER_FACT_KEYS = ["name"] as const;

export const DIRECTORY_SOURCE_TYPES = [
  "COMPANY_WEBSITE",
  "OFFICIAL_FOUNDER_BIO",
  "GOVERNMENT",
  "INCUBATOR",
  "REPUTABLE_REPORTING",
] as const;

const refSchema = z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
const idSchema = z.string().trim().min(1).max(200);
const noEmailSchema = z.string().refine(
  (value) => !/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(value),
  "Email addresses are not allowed in directory imports.",
);

function isReservedHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  const labels = host.split(".");
  const malformedDnsName =
    labels.length < 2 ||
    labels.some((label) =>
      label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label),
    ) ||
    !(/^[a-z]{2,63}$/.test(labels.at(-1) ?? "") || /^xn--[a-z0-9-]{4,59}$/.test(labels.at(-1) ?? ""));
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".invalid") ||
    host.endsWith(".test") ||
    host.endsWith(".example") ||
    host === "example.com" ||
    host.endsWith(".example.com") ||
    host === "example.org" ||
    host.endsWith(".example.org") ||
    host === "example.net" ||
    host.endsWith(".example.net") ||
    malformedDnsName ||
    isIP(host) !== 0
  );
}

export function canonicalizePublicWebsite(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Website must be an absolute public HTTP or HTTPS URL.");
  }

  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    isReservedHost(url.hostname)
  ) {
    throw new Error("Website must use a non-reserved public domain.");
  }

  return url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
}

const publicUrlSchema = z
  .string()
  .trim()
  .url()
  .refine((value) => {
    try {
      canonicalizePublicWebsite(value);
      return true;
    } catch {
      return false;
    }
  }, "URL must use a non-reserved public HTTP or HTTPS domain.");

const sourceSchema = z
  .object({
    ref: refSchema,
    sourceType: z.enum(DIRECTORY_SOURCE_TYPES),
    title: z.string().trim().min(1).max(300),
    url: publicUrlSchema,
    accessedAt: z.string().datetime({ offset: true }),
  })
  .strict();

const evidenceSchema = z
  .object({
    ref: refSchema,
    sourceRef: refSchema,
    excerpt: noEmailSchema.trim().min(1).max(1200),
    locator: z.string().trim().min(1).max(300).optional(),
  })
  .strict();

const startupClaimSchema = z
  .object({
    key: z.enum(STARTUP_FACT_KEYS),
    value: noEmailSchema.trim().min(1).max(4000),
    evidenceRef: refSchema,
    provenance: factProvenanceSchema,
  })
  .strict()
  .superRefine((claim, context) => {
    if (claim.key === "website") {
      try {
        canonicalizePublicWebsite(claim.value);
      } catch {
        context.addIssue({ code: "custom", path: ["value"], message: "Website claim must use a non-reserved public domain." });
      }
    }
    if (claim.key === "foundedYear") {
      const year = Number(claim.value);
      const currentYear = new Date().getUTCFullYear();
      if (!/^\d{4}$/.test(claim.value) || year < 1800 || year > currentYear + 1) {
        context.addIssue({ code: "custom", path: ["value"], message: "Founded year must be a plausible four-digit year." });
      }
    }
    if (claim.key === "country" && claim.value.length > 100) {
      context.addIssue({ code: "custom", path: ["value"], message: "Country claim is too long." });
    }
    if (/\b(valuation|valued at|funding amount|raised \$|raised ₹|series [a-f]|seed round)\b|(?:\$|₹|\b(?:USD|INR)\s*)\s*\d/i.test(claim.value)) {
      context.addIssue({ code: "custom", path: ["value"], message: "Funding amounts and valuations are not allowed in this directory import." });
    }
  });

const startupSchema = z
  .object({
    ref: refSchema,
    existingId: idSchema.nullable().optional(),
    name: noEmailSchema.trim().min(1).max(300),
    nameEvidenceRef: refSchema,
    nameProvenance: factProvenanceSchema,
    claims: z.array(startupClaimSchema).max(50),
  })
  .strict();

const founderSchema = z
  .object({
    // Stable curator-assigned key. Keep it unchanged across manifest revisions;
    // it gives re-imports an identity that does not depend on a person's name.
    ref: refSchema,
    existingId: idSchema.nullable().optional(),
    name: noEmailSchema.trim().min(1).max(300),
    nameEvidenceRef: refSchema,
    nameProvenance: factProvenanceSchema,
  })
  .strict();

// StartupFact and FounderFact are attribute fact records and require explicit
// factProvenanceSchema data. FounderStartup is a separate relationship assertion:
// it requires evidence here, but does not store fact provenance in the current model.
const founderStartupSchema = z
  .object({
    ref: refSchema,
    founderRef: refSchema,
    startupRef: refSchema,
    role: noEmailSchema.trim().min(1).max(160),
    evidenceRef: refSchema,
  })
  .strict();

export const directoryManifestSchema = z
  .object({
    formatVersion: z.literal(2),
    illustrativeOnly: z.literal(false).optional(),
    sources: z.array(sourceSchema).min(1).max(500),
    evidence: z.array(evidenceSchema).min(1).max(1500),
    startups: z.array(startupSchema).max(250),
    founders: z.array(founderSchema).max(500),
    founderStartups: z.array(founderStartupSchema).max(1000),
  })
  .strict()
  .superRefine((manifest, context) => {
    const allRefs = [
      ...manifest.sources.map((record) => ({ kind: "source", ref: record.ref })),
      ...manifest.evidence.map((record) => ({ kind: "evidence", ref: record.ref })),
      ...manifest.startups.map((record) => ({ kind: "startup", ref: record.ref })),
      ...manifest.founders.map((record) => ({ kind: "founder", ref: record.ref })),
      ...manifest.founderStartups.map((record) => ({ kind: "founderStartup", ref: record.ref })),
    ];
    const seenRefs = new Set<string>();
    for (const record of allRefs) {
      if (seenRefs.has(record.ref)) {
        context.addIssue({ code: "custom", path: [record.kind, record.ref], message: `Reference "${record.ref}" is repeated.` });
      }
      seenRefs.add(record.ref);
    }

    const sourceRefs = new Set(manifest.sources.map((record) => record.ref));
    const evidenceByRef = new Map(manifest.evidence.map((record) => [record.ref, record]));
    const startupRefs = new Set(manifest.startups.map((record) => record.ref));
    const founderRefs = new Set(manifest.founders.map((record) => record.ref));
    const usedSources = new Set<string>();
    const usedEvidence = new Set<string>();

    manifest.evidence.forEach((evidence, index) => {
      if (!sourceRefs.has(evidence.sourceRef)) {
        context.addIssue({ code: "custom", path: ["evidence", index, "sourceRef"], message: "Evidence must reference a source in this manifest." });
      } else {
        usedSources.add(evidence.sourceRef);
      }
    });

    const requireEvidence = (ref: string, path: (string | number)[]) => {
      if (!evidenceByRef.has(ref)) {
        context.addIssue({ code: "custom", path, message: "Claim must reference evidence in this manifest." });
      } else {
        usedEvidence.add(ref);
      }
    };

    const domains = new Map<string, string>();
    manifest.startups.forEach((startup, index) => {
      requireEvidence(startup.nameEvidenceRef, ["startups", index, "nameEvidenceRef"]);
      startup.claims.forEach((claim, claimIndex) => {
        requireEvidence(claim.evidenceRef, ["startups", index, "claims", claimIndex, "evidenceRef"]);
      });

      const websiteClaims = startup.claims.filter((claim) => claim.key === "website");
      if (websiteClaims.length === 0) {
        context.addIssue({ code: "custom", path: ["startups", index, "claims"], message: "An evidence-backed website claim is required for domain deduplication." });
      }
      for (const claim of websiteClaims) {
        try {
          const domain = canonicalizePublicWebsite(claim.value);
          const previousRef = domains.get(domain);
          if (previousRef && previousRef !== startup.ref) {
            context.addIssue({ code: "custom", path: ["startups", index, "claims"], message: `Website domain "${domain}" appears in more than one startup record.` });
          }
          domains.set(domain, startup.ref);
        } catch {
          // The field schema reports the invalid website value.
        }
      }
      const websiteDomains = new Set(
        websiteClaims.flatMap((claim) => {
          try {
            return [canonicalizePublicWebsite(claim.value)];
          } catch {
            return [];
          }
        }),
      );
      if (websiteDomains.size > 1) {
        context.addIssue({ code: "custom", path: ["startups", index, "claims"], message: "A startup record must use one reviewed website domain; resolve domain changes explicitly." });
      }

      const hasIndianCountry = startup.claims.some(
        (claim) => claim.key === "country" && claim.value.trim().toLowerCase() === "india",
      );
      const hasHeadquarters = startup.claims.some((claim) => claim.key === "headquarters");
      if (!hasIndianCountry || !hasHeadquarters) {
        context.addIssue({ code: "custom", path: ["startups", index, "claims"], message: "Each startup requires evidence-backed country=India and headquarters claims." });
      }
    });

    manifest.founders.forEach((founder, index) => {
      requireEvidence(founder.nameEvidenceRef, ["founders", index, "nameEvidenceRef"]);
    });

    const connectedFounderRefs = new Set<string>();
    manifest.founderStartups.forEach((relationship, index) => {
      requireEvidence(relationship.evidenceRef, ["founderStartups", index, "evidenceRef"]);
      if (!founderRefs.has(relationship.founderRef)) {
        context.addIssue({ code: "custom", path: ["founderStartups", index, "founderRef"], message: "Relationship references an unknown founder." });
      }
      if (!startupRefs.has(relationship.startupRef)) {
        context.addIssue({ code: "custom", path: ["founderStartups", index, "startupRef"], message: "Relationship references an unknown startup." });
      }
      connectedFounderRefs.add(relationship.founderRef);
    });

    manifest.founders.forEach((founder, index) => {
      if (!connectedFounderRefs.has(founder.ref)) {
        context.addIssue({ code: "custom", path: ["founders", index], message: "Each imported founder must be linked to an imported startup with sourced evidence." });
      }
    });

    manifest.evidence.forEach((evidence, index) => {
      if (!usedEvidence.has(evidence.ref)) {
        context.addIssue({ code: "custom", path: ["evidence", index], message: "Evidence record is not used by any claim or relationship." });
      }
    });
    manifest.sources.forEach((source, index) => {
      if (!usedSources.has(source.ref)) {
        context.addIssue({ code: "custom", path: ["sources", index], message: "Source record has no evidence." });
      }
    });
  });

export type DirectoryManifest = z.infer<typeof directoryManifestSchema>;
