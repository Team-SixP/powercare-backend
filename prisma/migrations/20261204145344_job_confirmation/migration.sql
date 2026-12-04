-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'JOB_COMPLETED';
ALTER TYPE "NotificationType" ADD VALUE 'JOB_SENT_BACK';

-- AlterTable
ALTER TABLE "assignments" ADD COLUMN     "confirmedAt" TIMESTAMP(3),
ADD COLUMN     "confirmedById" TEXT,
ADD COLUMN     "sentBackAt" TIMESTAMP(3),
ADD COLUMN     "sentBackReason" TEXT;

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_confirmedById_fkey" FOREIGN KEY ("confirmedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- At most one active job per incident and per report (reassigning closes the previous one first).
CREATE UNIQUE INDEX "assignments_one_active_per_incident_key"
  ON "assignments"("incidentId")
  WHERE "isActive" AND "incidentId" IS NOT NULL;

CREATE UNIQUE INDEX "assignments_one_active_per_report_key"
  ON "assignments"("reportId")
  WHERE "isActive" AND "reportId" IS NOT NULL;
