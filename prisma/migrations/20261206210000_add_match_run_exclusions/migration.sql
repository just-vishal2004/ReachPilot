-- Preserve historical runs: exclusions are only recorded for new runs.
ALTER TABLE "MatchRun" ADD COLUMN "exclusionsJson" TEXT;
