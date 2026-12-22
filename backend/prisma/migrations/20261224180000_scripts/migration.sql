-- CreateEnum
CREATE TYPE "ScriptRunStatus" AS ENUM ('RUNNING', 'SUCCESS', 'FAILED', 'TIMEOUT', 'REFUSED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'SCRIPT_SAVED';
ALTER TYPE "AuditAction" ADD VALUE 'SCRIPT_DELETED';
ALTER TYPE "AuditAction" ADD VALUE 'SCRIPT_RUN';

-- CreateTable
CREATE TABLE "scripts" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "body" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scripts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "script_runs" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "scriptId" TEXT,
    "scriptName" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "deviceId" TEXT,
    "deviceName" TEXT NOT NULL,
    "startedById" TEXT,
    "startedByEmail" TEXT NOT NULL,
    "status" "ScriptRunStatus" NOT NULL DEFAULT 'RUNNING',
    "exitCode" INTEGER,
    "output" TEXT NOT NULL DEFAULT '',
    "durationMs" INTEGER,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "script_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "scripts_orgId_idx" ON "scripts"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "scripts_orgId_name_key" ON "scripts"("orgId", "name");

-- CreateIndex
CREATE INDEX "script_runs_orgId_startedAt_idx" ON "script_runs"("orgId", "startedAt");

-- AddForeignKey
ALTER TABLE "scripts" ADD CONSTRAINT "scripts_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scripts" ADD CONSTRAINT "scripts_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "script_runs" ADD CONSTRAINT "script_runs_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "script_runs" ADD CONSTRAINT "script_runs_scriptId_fkey" FOREIGN KEY ("scriptId") REFERENCES "scripts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "script_runs" ADD CONSTRAINT "script_runs_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

