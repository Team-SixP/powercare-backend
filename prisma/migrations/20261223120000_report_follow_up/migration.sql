-- Set once everything that runs after a report is saved (grouping, AI triage, recurrence,
-- notifications) has finished. Null means it may have been cut off and is run again.
ALTER TABLE "reports" ADD COLUMN "followUpDoneAt" TIMESTAMP(3);

-- Reports from before this column were handled by the old code: don't run them again.
UPDATE "reports" SET "followUpDoneAt" = "createdAt";

CREATE INDEX "reports_followUpDoneAt_createdAt_idx" ON "reports"("followUpDoneAt", "createdAt");
