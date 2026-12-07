-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "ResumeDocument" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "originalFileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "extractionStatus" TEXT NOT NULL DEFAULT 'UPLOADED',
    "extractedProfileJson" TEXT,
    "parserVersion" TEXT,
    "extractedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ResumeDocument_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ProfessionalProfile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "summary" TEXT,
    "targetRole" TEXT,
    "interests" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ProfessionalProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ProfileSkill" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "profileId" TEXT NOT NULL,
    "sourceResumeId" TEXT,
    "name" TEXT NOT NULL,
    "level" TEXT,
    "confirmedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProfileSkill_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "ProfessionalProfile" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ProfileSkill_sourceResumeId_fkey" FOREIGN KEY ("sourceResumeId") REFERENCES "ResumeDocument" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ProfileEducation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "profileId" TEXT NOT NULL,
    "sourceResumeId" TEXT,
    "institution" TEXT NOT NULL,
    "qualification" TEXT,
    "fieldOfStudy" TEXT,
    "startYear" INTEGER,
    "endYear" INTEGER,
    "confirmedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProfileEducation_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "ProfessionalProfile" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ProfileEducation_sourceResumeId_fkey" FOREIGN KEY ("sourceResumeId") REFERENCES "ResumeDocument" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ProfileExperience" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "profileId" TEXT NOT NULL,
    "sourceResumeId" TEXT,
    "organization" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "description" TEXT,
    "startYear" INTEGER,
    "endYear" INTEGER,
    "confirmedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProfileExperience_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "ProfessionalProfile" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ProfileExperience_sourceResumeId_fkey" FOREIGN KEY ("sourceResumeId") REFERENCES "ResumeDocument" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Source" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceType" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "accessedAt" DATETIME NOT NULL,
    "usageNotes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Evidence" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceId" TEXT NOT NULL,
    "excerpt" TEXT NOT NULL,
    "locator" TEXT,
    "capturedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Evidence_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Startup" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "selectedNameFactId" TEXT,
    "archivedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Startup_selectedNameFactId_fkey" FOREIGN KEY ("selectedNameFactId") REFERENCES "StartupFact" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "StartupFact" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "startupId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CURRENT',
    "evidenceId" TEXT NOT NULL,
    "staleAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "StartupFact_startupId_fkey" FOREIGN KEY ("startupId") REFERENCES "Startup" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StartupFact_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "Evidence" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Founder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "selectedNameFactId" TEXT,
    "archivedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Founder_selectedNameFactId_fkey" FOREIGN KEY ("selectedNameFactId") REFERENCES "FounderFact" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "FounderFact" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "founderId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CURRENT',
    "evidenceId" TEXT NOT NULL,
    "staleAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "FounderFact_founderId_fkey" FOREIGN KEY ("founderId") REFERENCES "Founder" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FounderFact_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "Evidence" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "FounderStartup" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "founderId" TEXT NOT NULL,
    "startupId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CURRENT',
    "evidenceId" TEXT NOT NULL,
    "staleAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "FounderStartup_founderId_fkey" FOREIGN KEY ("founderId") REFERENCES "Founder" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FounderStartup_startupId_fkey" FOREIGN KEY ("startupId") REFERENCES "Startup" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FounderStartup_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "Evidence" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "FounderContact" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "founderId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "verificationStatus" TEXT NOT NULL DEFAULT 'UNVERIFIED',
    "evidenceId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "FounderContact_founderId_fkey" FOREIGN KEY ("founderId") REFERENCES "Founder" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FounderContact_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "Evidence" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MatchRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "algorithmVersion" TEXT NOT NULL,
    "profileSnapshotJson" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MatchRun_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MatchRun_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "ProfessionalProfile" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MatchResult" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "matchRunId" TEXT NOT NULL,
    "founderId" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "explanationJson" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MatchResult_matchRunId_fkey" FOREIGN KEY ("matchRunId") REFERENCES "MatchRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MatchResult_founderId_fkey" FOREIGN KEY ("founderId") REFERENCES "Founder" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "EmailDraft" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "founderId" TEXT NOT NULL,
    "matchResultId" TEXT,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "generationProvider" TEXT NOT NULL DEFAULT 'TEMPLATE',
    "modelName" TEXT,
    "factsUsedJson" TEXT NOT NULL,
    "reviewedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "EmailDraft_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "EmailDraft_founderId_fkey" FOREIGN KEY ("founderId") REFERENCES "Founder" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "EmailDraft_matchResultId_fkey" FOREIGN KEY ("matchResultId") REFERENCES "MatchResult" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "OutreachEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "founderId" TEXT NOT NULL,
    "emailDraftId" TEXT,
    "eventType" TEXT NOT NULL,
    "details" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OutreachEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "OutreachEvent_founderId_fkey" FOREIGN KEY ("founderId") REFERENCES "Founder" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "OutreachEvent_emailDraftId_fkey" FOREIGN KEY ("emailDraftId") REFERENCES "EmailDraft" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "ResumeDocument_storageKey_key" ON "ResumeDocument"("storageKey");

-- CreateIndex
CREATE INDEX "ResumeDocument_userId_createdAt_idx" ON "ResumeDocument"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProfessionalProfile_userId_key" ON "ProfessionalProfile"("userId");

-- CreateIndex
CREATE INDEX "ProfileSkill_profileId_idx" ON "ProfileSkill"("profileId");

-- CreateIndex
CREATE UNIQUE INDEX "ProfileSkill_profileId_name_key" ON "ProfileSkill"("profileId", "name");

-- CreateIndex
CREATE INDEX "ProfileEducation_profileId_idx" ON "ProfileEducation"("profileId");

-- CreateIndex
CREATE INDEX "ProfileExperience_profileId_idx" ON "ProfileExperience"("profileId");

-- CreateIndex
CREATE INDEX "Source_url_accessedAt_idx" ON "Source"("url", "accessedAt");

-- CreateIndex
CREATE INDEX "Source_sourceType_idx" ON "Source"("sourceType");

-- CreateIndex
CREATE INDEX "Evidence_sourceId_capturedAt_idx" ON "Evidence"("sourceId", "capturedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Startup_selectedNameFactId_key" ON "Startup"("selectedNameFactId");

-- CreateIndex
CREATE INDEX "Startup_name_idx" ON "Startup"("name");

-- CreateIndex
CREATE INDEX "Startup_archivedAt_idx" ON "Startup"("archivedAt");

-- CreateIndex
CREATE INDEX "StartupFact_startupId_key_status_idx" ON "StartupFact"("startupId", "key", "status");

-- CreateIndex
CREATE INDEX "StartupFact_evidenceId_idx" ON "StartupFact"("evidenceId");

-- CreateIndex
CREATE UNIQUE INDEX "Founder_selectedNameFactId_key" ON "Founder"("selectedNameFactId");

-- CreateIndex
CREATE INDEX "Founder_name_idx" ON "Founder"("name");

-- CreateIndex
CREATE INDEX "Founder_archivedAt_idx" ON "Founder"("archivedAt");

-- CreateIndex
CREATE INDEX "FounderFact_founderId_key_status_idx" ON "FounderFact"("founderId", "key", "status");

-- CreateIndex
CREATE INDEX "FounderFact_evidenceId_idx" ON "FounderFact"("evidenceId");

-- CreateIndex
CREATE INDEX "FounderStartup_founderId_startupId_status_idx" ON "FounderStartup"("founderId", "startupId", "status");

-- CreateIndex
CREATE INDEX "FounderStartup_evidenceId_idx" ON "FounderStartup"("evidenceId");

-- CreateIndex
CREATE INDEX "FounderContact_founderId_email_verificationStatus_idx" ON "FounderContact"("founderId", "email", "verificationStatus");

-- CreateIndex
CREATE INDEX "FounderContact_evidenceId_idx" ON "FounderContact"("evidenceId");

-- CreateIndex
CREATE INDEX "MatchRun_userId_createdAt_idx" ON "MatchRun"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "MatchRun_profileId_createdAt_idx" ON "MatchRun"("profileId", "createdAt");

-- CreateIndex
CREATE INDEX "MatchResult_matchRunId_score_idx" ON "MatchResult"("matchRunId", "score");

-- CreateIndex
CREATE INDEX "MatchResult_founderId_idx" ON "MatchResult"("founderId");

-- CreateIndex
CREATE UNIQUE INDEX "MatchResult_matchRunId_founderId_key" ON "MatchResult"("matchRunId", "founderId");

-- CreateIndex
CREATE INDEX "EmailDraft_userId_updatedAt_idx" ON "EmailDraft"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "EmailDraft_founderId_idx" ON "EmailDraft"("founderId");

-- CreateIndex
CREATE INDEX "EmailDraft_matchResultId_idx" ON "EmailDraft"("matchResultId");

-- CreateIndex
CREATE INDEX "EmailDraft_status_idx" ON "EmailDraft"("status");

-- CreateIndex
CREATE INDEX "OutreachEvent_userId_createdAt_idx" ON "OutreachEvent"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "OutreachEvent_founderId_createdAt_idx" ON "OutreachEvent"("founderId", "createdAt");

-- CreateIndex
CREATE INDEX "OutreachEvent_emailDraftId_idx" ON "OutreachEvent"("emailDraftId");
