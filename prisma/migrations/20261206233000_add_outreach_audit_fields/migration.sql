ALTER TABLE "OutreachEvent" ADD COLUMN "followUpAt" DATETIME;
ALTER TABLE "OutreachEvent" ADD COLUMN "subjectSnapshot" TEXT;
ALTER TABLE "OutreachEvent" ADD COLUMN "bodySnapshot" TEXT;

CREATE INDEX "EmailDraft_userId_status_updatedAt_idx" ON "EmailDraft"("userId", "status", "updatedAt");
CREATE INDEX "OutreachEvent_userId_emailDraftId_createdAt_idx" ON "OutreachEvent"("userId", "emailDraftId", "createdAt");
