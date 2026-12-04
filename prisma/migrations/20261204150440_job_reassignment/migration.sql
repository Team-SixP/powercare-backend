-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'JOB_REASSIGNED';

-- AlterTable
ALTER TABLE "assignments" ADD COLUMN     "reassignedAt" TIMESTAMP(3),
ADD COLUMN     "reassignedReason" TEXT;
