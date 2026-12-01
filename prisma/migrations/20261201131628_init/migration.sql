-- CreateEnum
CREATE TYPE "Role" AS ENUM ('RESIDENT', 'MANAGER', 'TECHNICIAN', 'ADMIN');

-- CreateEnum
CREATE TYPE "FaultCategory" AS ENUM ('NO_POWER', 'PARTIAL_POWER', 'VOLTAGE_FLUCTUATION', 'SOCKET', 'LIGHTING', 'SWITCH', 'BREAKER_TRIPPING', 'METER', 'WIRING', 'SPARKS_OR_SMOKE', 'OTHER');

-- CreateEnum
CREATE TYPE "WorkStatus" AS ENUM ('REPORTED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED');

-- CreateEnum
CREATE TYPE "IncidentType" AS ENUM ('GRID_OUTAGE', 'BUILDING_FAULT', 'UNIT_FAULT', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "Severity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "ReportChannel" AS ENUM ('QR', 'WEB');

-- CreateEnum
CREATE TYPE "ClassificationSource" AS ENUM ('SYSTEM', 'MANAGER');

-- CreateEnum
CREATE TYPE "TriageStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "AlertStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'INSPECTION_SCHEDULED', 'CLOSED');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('NEW_REPORT', 'DANGER_FLAG', 'INCIDENT_CREATED', 'INCIDENT_UPDATED', 'ASSIGNMENT', 'RECURRENCE_ALERT', 'STATUS_CHANGE');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "passwordHash" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "estate_staff" (
    "userId" TEXT NOT NULL,
    "estateId" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "estate_staff_pkey" PRIMARY KEY ("userId","estateId")
);

-- CreateTable
CREATE TABLE "estates" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "estates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "estate_settings" (
    "estateId" TEXT NOT NULL,
    "groupingWindowMinutes" INTEGER NOT NULL DEFAULT 30,
    "recurrenceThreshold" INTEGER NOT NULL DEFAULT 3,
    "recurrenceWindowDays" INTEGER NOT NULL DEFAULT 60,
    "gridOutageMinBuildings" INTEGER NOT NULL DEFAULT 2,

    CONSTRAINT "estate_settings_pkey" PRIMARY KEY ("estateId")
);

-- CreateTable
CREATE TABLE "buildings" (
    "id" TEXT NOT NULL,
    "estateId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "qrToken" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "buildings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "units" (
    "id" TEXT NOT NULL,
    "buildingId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "qrToken" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reports" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "estateId" TEXT NOT NULL,
    "buildingId" TEXT NOT NULL,
    "unitId" TEXT,
    "reporterId" TEXT,
    "reporterName" TEXT,
    "reporterPhone" TEXT,
    "trackingCodeHash" TEXT NOT NULL,
    "channel" "ReportChannel" NOT NULL,
    "category" "FaultCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "status" "WorkStatus" NOT NULL DEFAULT 'REPORTED',
    "keywordFlags" TEXT[],
    "isPotentiallyDangerous" BOOLEAN NOT NULL DEFAULT false,
    "confirmedSeverity" "Severity",
    "severityConfirmedById" TEXT,
    "severityConfirmedAt" TIMESTAMP(3),
    "incidentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_photos" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "publicId" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "triage_results" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "status" "TriageStatus" NOT NULL DEFAULT 'PENDING',
    "suggestedCategory" "FaultCategory",
    "suggestedSeverity" "Severity",
    "dangerFlags" TEXT[],
    "confidence" DOUBLE PRECISION,
    "modelVersion" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "triage_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incidents" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "estateId" TEXT NOT NULL,
    "buildingId" TEXT,
    "title" TEXT NOT NULL,
    "type" "IncidentType" NOT NULL DEFAULT 'UNKNOWN',
    "typeSource" "ClassificationSource" NOT NULL DEFAULT 'SYSTEM',
    "severity" "Severity",
    "status" "WorkStatus" NOT NULL DEFAULT 'REPORTED',
    "reportCount" INTEGER NOT NULL DEFAULT 0,
    "affectedUnitCount" INTEGER NOT NULL DEFAULT 0,
    "firstReportedAt" TIMESTAMP(3) NOT NULL,
    "lastReportedAt" TIMESTAMP(3) NOT NULL,
    "classifiedById" TEXT,
    "classifiedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assignments" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT,
    "reportId" TEXT,
    "technicianId" TEXT NOT NULL,
    "assignedById" TEXT NOT NULL,
    "note" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "workDone" TEXT,

    CONSTRAINT "assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "status_history" (
    "id" TEXT NOT NULL,
    "reportId" TEXT,
    "incidentId" TEXT,
    "fromStatus" "WorkStatus",
    "toStatus" "WorkStatus" NOT NULL,
    "changedById" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recurrence_alerts" (
    "id" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "category" "FaultCategory" NOT NULL,
    "occurrenceCount" INTEGER NOT NULL,
    "windowDays" INTEGER NOT NULL,
    "threshold" INTEGER NOT NULL,
    "firstOccurrenceAt" TIMESTAMP(3) NOT NULL,
    "lastOccurrenceAt" TIMESTAMP(3) NOT NULL,
    "status" "AlertStatus" NOT NULL DEFAULT 'OPEN',
    "acknowledgedById" TEXT,
    "acknowledgedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recurrence_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "NotificationType" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "data" JSONB,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_tokenHash_key" ON "refresh_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "refresh_tokens_userId_idx" ON "refresh_tokens"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "buildings_qrToken_key" ON "buildings"("qrToken");

-- CreateIndex
CREATE UNIQUE INDEX "buildings_estateId_name_key" ON "buildings"("estateId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "units_qrToken_key" ON "units"("qrToken");

-- CreateIndex
CREATE UNIQUE INDEX "units_buildingId_label_key" ON "units"("buildingId", "label");

-- CreateIndex
CREATE UNIQUE INDEX "reports_number_key" ON "reports"("number");

-- CreateIndex
CREATE INDEX "reports_buildingId_createdAt_idx" ON "reports"("buildingId", "createdAt");

-- CreateIndex
CREATE INDEX "reports_unitId_category_createdAt_idx" ON "reports"("unitId", "category", "createdAt");

-- CreateIndex
CREATE INDEX "reports_estateId_status_idx" ON "reports"("estateId", "status");

-- CreateIndex
CREATE INDEX "reports_incidentId_idx" ON "reports"("incidentId");

-- CreateIndex
CREATE INDEX "reports_isPotentiallyDangerous_status_idx" ON "reports"("isPotentiallyDangerous", "status");

-- CreateIndex
CREATE INDEX "report_photos_reportId_idx" ON "report_photos"("reportId");

-- CreateIndex
CREATE UNIQUE INDEX "triage_results_reportId_key" ON "triage_results"("reportId");

-- CreateIndex
CREATE INDEX "triage_results_status_idx" ON "triage_results"("status");

-- CreateIndex
CREATE UNIQUE INDEX "incidents_number_key" ON "incidents"("number");

-- CreateIndex
CREATE INDEX "incidents_buildingId_status_lastReportedAt_idx" ON "incidents"("buildingId", "status", "lastReportedAt");

-- CreateIndex
CREATE INDEX "incidents_estateId_status_idx" ON "incidents"("estateId", "status");

-- CreateIndex
CREATE INDEX "assignments_technicianId_isActive_idx" ON "assignments"("technicianId", "isActive");

-- CreateIndex
CREATE INDEX "assignments_incidentId_idx" ON "assignments"("incidentId");

-- CreateIndex
CREATE INDEX "assignments_reportId_idx" ON "assignments"("reportId");

-- CreateIndex
CREATE INDEX "status_history_reportId_createdAt_idx" ON "status_history"("reportId", "createdAt");

-- CreateIndex
CREATE INDEX "status_history_incidentId_createdAt_idx" ON "status_history"("incidentId", "createdAt");

-- CreateIndex
CREATE INDEX "recurrence_alerts_unitId_category_status_idx" ON "recurrence_alerts"("unitId", "category", "status");

-- CreateIndex
CREATE INDEX "notifications_userId_readAt_idx" ON "notifications"("userId", "readAt");

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "estate_staff" ADD CONSTRAINT "estate_staff_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "estate_staff" ADD CONSTRAINT "estate_staff_estateId_fkey" FOREIGN KEY ("estateId") REFERENCES "estates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "estate_settings" ADD CONSTRAINT "estate_settings_estateId_fkey" FOREIGN KEY ("estateId") REFERENCES "estates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "buildings" ADD CONSTRAINT "buildings_estateId_fkey" FOREIGN KEY ("estateId") REFERENCES "estates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "units" ADD CONSTRAINT "units_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "buildings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_estateId_fkey" FOREIGN KEY ("estateId") REFERENCES "estates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "buildings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_severityConfirmedById_fkey" FOREIGN KEY ("severityConfirmedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "incidents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_photos" ADD CONSTRAINT "report_photos_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "triage_results" ADD CONSTRAINT "triage_results_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_estateId_fkey" FOREIGN KEY ("estateId") REFERENCES "estates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "buildings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_classifiedById_fkey" FOREIGN KEY ("classifiedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "incidents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "reports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "status_history" ADD CONSTRAINT "status_history_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "status_history" ADD CONSTRAINT "status_history_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "status_history" ADD CONSTRAINT "status_history_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurrence_alerts" ADD CONSTRAINT "recurrence_alerts_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "units"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurrence_alerts" ADD CONSTRAINT "recurrence_alerts_acknowledgedById_fkey" FOREIGN KEY ("acknowledgedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ─────────────────────────────────────────────
-- Raw SQL (Prisma can't express these)
-- ─────────────────────────────────────────────

-- A job is either an incident OR a single report, never both or neither.
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_exactly_one_target_chk"
  CHECK (num_nonnulls("incidentId", "reportId") = 1);

-- At most one OPEN recurrence alert per unit + category.
CREATE UNIQUE INDEX "recurrence_alerts_one_open_per_unit_category_key"
  ON "recurrence_alerts"("unitId", "category")
  WHERE "status" = 'OPEN';
