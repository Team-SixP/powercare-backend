-- AlterTable
ALTER TABLE "incidents" ADD COLUMN     "severityNote" TEXT;

-- AlterTable
ALTER TABLE "recurrence_alerts" ADD COLUMN     "note" TEXT;

-- AlterTable
ALTER TABLE "reports" ADD COLUMN     "severityNote" TEXT;
