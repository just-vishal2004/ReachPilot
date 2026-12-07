PRAGMA foreign_keys=OFF;
BEGIN IMMEDIATE;

CREATE TABLE "new_StartupFact" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "startupId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CURRENT',
    "evidenceId" TEXT NOT NULL,
    "provenance" TEXT NOT NULL,
    "derivationRule" TEXT,
    "derivationNote" TEXT,
    "curatorReviewedAt" DATETIME,
    "staleAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "StartupFact_startupId_fkey" FOREIGN KEY ("startupId") REFERENCES "Startup" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StartupFact_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "Evidence" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_StartupFact" (
    "id", "startupId", "key", "value", "status", "evidenceId", "provenance",
    "derivationRule", "derivationNote", "curatorReviewedAt", "staleAt", "createdAt", "updatedAt"
)
SELECT
    "id", "startupId", "key", "value", "status", "evidenceId", "provenance",
    "derivationRule", "derivationNote", "curatorReviewedAt", "staleAt", "createdAt", "updatedAt"
FROM "StartupFact";
DROP TABLE "StartupFact";
ALTER TABLE "new_StartupFact" RENAME TO "StartupFact";
CREATE INDEX "StartupFact_startupId_key_status_idx" ON "StartupFact"("startupId", "key", "status");
CREATE INDEX "StartupFact_evidenceId_idx" ON "StartupFact"("evidenceId");

CREATE TABLE "new_FounderFact" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "founderId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CURRENT',
    "evidenceId" TEXT NOT NULL,
    "provenance" TEXT NOT NULL,
    "derivationRule" TEXT,
    "derivationNote" TEXT,
    "curatorReviewedAt" DATETIME,
    "staleAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "FounderFact_founderId_fkey" FOREIGN KEY ("founderId") REFERENCES "Founder" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FounderFact_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "Evidence" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_FounderFact" (
    "id", "founderId", "key", "value", "status", "evidenceId", "provenance",
    "derivationRule", "derivationNote", "curatorReviewedAt", "staleAt", "createdAt", "updatedAt"
)
SELECT
    "id", "founderId", "key", "value", "status", "evidenceId", "provenance",
    "derivationRule", "derivationNote", "curatorReviewedAt", "staleAt", "createdAt", "updatedAt"
FROM "FounderFact";
DROP TABLE "FounderFact";
ALTER TABLE "new_FounderFact" RENAME TO "FounderFact";
CREATE INDEX "FounderFact_founderId_key_status_idx" ON "FounderFact"("founderId", "key", "status");
CREATE INDEX "FounderFact_evidenceId_idx" ON "FounderFact"("evidenceId");

COMMIT;
PRAGMA foreign_keys=ON;
