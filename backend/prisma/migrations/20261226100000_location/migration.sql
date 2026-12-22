-- AlterTable
ALTER TABLE "devices" ADD COLUMN     "lostTrackLocation" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "device_locations" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "accuracyMeters" INTEGER,
    "source" TEXT NOT NULL DEFAULT '',
    "error" TEXT,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_locations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "device_locations_deviceId_capturedAt_idx" ON "device_locations"("deviceId", "capturedAt");

-- AddForeignKey
ALTER TABLE "device_locations" ADD CONSTRAINT "device_locations_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

