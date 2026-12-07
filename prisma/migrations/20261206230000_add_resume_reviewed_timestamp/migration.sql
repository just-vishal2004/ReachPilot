-- Records an explicit user action marking suggestions reviewed without confirmation.
ALTER TABLE "ResumeDocument" ADD COLUMN "reviewedAt" DATETIME;
