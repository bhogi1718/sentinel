-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'LOST_MODE_SET';
ALTER TYPE "AuditAction" ADD VALUE 'LOST_MODE_CLEARED';

-- AlterTable
ALTER TABLE "devices" ADD COLUMN     "lostAt" TIMESTAMP(3),
ADD COLUMN     "lostContact" TEXT,
ADD COLUMN     "lostMessage" TEXT;

