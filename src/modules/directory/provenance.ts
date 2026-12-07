import { z } from "zod";

export const FACT_PROVENANCE_VALUES = ["SOURCE_STATED", "NORMALIZED", "INFERRED"] as const;

const nonEmptyText = z.string().trim().min(3).max(500);

/** JSON/API representation for a fact assertion. UNKNOWN is reserved for migrated legacy rows. */
export const factProvenanceSchema = z
  .object({
    provenance: z.enum(FACT_PROVENANCE_VALUES),
    derivationRule: nonEmptyText.optional(),
    derivationNote: nonEmptyText.optional(),
    curatorReviewedAt: z
      .string()
      .datetime({ offset: true })
      .nullable()
      .optional(),
  })
  .strict()
  .superRefine((fact, context) => {
    if (fact.provenance === "NORMALIZED") {
      if (!fact.derivationRule) {
        context.addIssue({ code: "custom", path: ["derivationRule"], message: "Normalized facts require a named derivation rule." });
      }
      if (!fact.derivationNote) {
        context.addIssue({ code: "custom", path: ["derivationNote"], message: "Normalized facts require an explanation." });
      }
    }
    if (fact.provenance === "INFERRED") {
      if (!fact.derivationNote) {
        context.addIssue({ code: "custom", path: ["derivationNote"], message: "Inferred facts require an explanation." });
      }
      if (fact.derivationRule) {
        context.addIssue({ code: "custom", path: ["derivationRule"], message: "Derivation rules are reserved for normalized facts." });
      }
    }
    if (fact.provenance === "SOURCE_STATED" && (fact.derivationRule || fact.derivationNote)) {
      context.addIssue({ code: "custom", path: ["provenance"], message: "Source-stated facts cannot include derivation metadata." });
    }
  });

export type FactProvenanceInput = z.input<typeof factProvenanceSchema>;
export type FactProvenance = z.output<typeof factProvenanceSchema>;

export function provenanceForDatabase(provenance: FactProvenanceInput) {
  const parsed = factProvenanceSchema.parse({
    provenance: provenance.provenance,
    derivationRule: provenance.derivationRule,
    derivationNote: provenance.derivationNote,
    curatorReviewedAt: provenance.curatorReviewedAt,
  });
  return {
    provenance: parsed.provenance,
    derivationRule: parsed.derivationRule ?? null,
    derivationNote: parsed.derivationNote ?? null,
    curatorReviewedAt: parsed.curatorReviewedAt ? new Date(parsed.curatorReviewedAt) : null,
  };
}
