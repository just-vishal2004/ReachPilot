-- Existing facts predate provenance tracking. UNKNOWN preserves that history
-- without falsely claiming that the source directly stated the stored value.
ALTER TABLE "StartupFact" ADD COLUMN "provenance" TEXT NOT NULL DEFAULT 'UNKNOWN';
ALTER TABLE "StartupFact" ADD COLUMN "derivationRule" TEXT;
ALTER TABLE "StartupFact" ADD COLUMN "derivationNote" TEXT;
ALTER TABLE "StartupFact" ADD COLUMN "curatorReviewedAt" DATETIME;

ALTER TABLE "FounderFact" ADD COLUMN "provenance" TEXT NOT NULL DEFAULT 'UNKNOWN';
ALTER TABLE "FounderFact" ADD COLUMN "derivationRule" TEXT;
ALTER TABLE "FounderFact" ADD COLUMN "derivationNote" TEXT;
ALTER TABLE "FounderFact" ADD COLUMN "curatorReviewedAt" DATETIME;
