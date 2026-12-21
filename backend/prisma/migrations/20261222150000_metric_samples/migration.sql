-- Metric history: one reading per device per minute while it is online.
CREATE TABLE "metric_samples" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "cpuPercent" DOUBLE PRECISION NOT NULL,
    "memoryPercent" DOUBLE PRECISION NOT NULL,
    "diskPercent" DOUBLE PRECISION NOT NULL,
    "batteryPercent" DOUBLE PRECISION,
    "sampledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "metric_samples_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "metric_samples_deviceId_sampledAt_idx" ON "metric_samples"("deviceId", "sampledAt");
CREATE INDEX "metric_samples_sampledAt_idx" ON "metric_samples"("sampledAt");

ALTER TABLE "metric_samples" ADD CONSTRAINT "metric_samples_deviceId_orgId_fkey" FOREIGN KEY ("deviceId", "orgId") REFERENCES "devices"("id", "orgId") ON DELETE CASCADE ON UPDATE CASCADE;
