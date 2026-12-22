-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'SCHEDULE_SAVED';
ALTER TYPE "AuditAction" ADD VALUE 'SCHEDULE_DELETED';

-- AlterTable
ALTER TABLE "script_runs" ADD COLUMN     "scheduleId" TEXT;

-- CreateTable
CREATE TABLE "script_schedules" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "scriptId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdByEmail" TEXT NOT NULL,
    "intervalMinutes" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "nextRunAt" TIMESTAMP(3) NOT NULL,
    "lastRunAt" TIMESTAMP(3),
    "lastNote" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "script_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "script_schedules_orgId_idx" ON "script_schedules"("orgId");

-- CreateIndex
CREATE INDEX "script_schedules_enabled_nextRunAt_idx" ON "script_schedules"("enabled", "nextRunAt");

-- AddForeignKey
ALTER TABLE "script_schedules" ADD CONSTRAINT "script_schedules_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "script_schedules" ADD CONSTRAINT "script_schedules_scriptId_fkey" FOREIGN KEY ("scriptId") REFERENCES "scripts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "script_schedules" ADD CONSTRAINT "script_schedules_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

