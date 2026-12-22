-- AlterTable
ALTER TABLE "memberships" ADD COLUMN     "emailAlerts" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "quietEndMinute" INTEGER,
ADD COLUMN     "quietStartMinute" INTEGER,
ADD COLUMN     "timezone" TEXT;

