-- CreateTable
CREATE TABLE "device_inventory" (
    "deviceId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "manufacturer" TEXT,
    "model" TEXT,
    "serialNumber" TEXT,
    "cpuName" TEXT,
    "cpuCores" INTEGER,
    "memoryBytes" BIGINT,
    "osName" TEXT,
    "osVersion" TEXT,
    "osBuild" TEXT,
    "disks" JSONB NOT NULL,
    "collectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_inventory_pkey" PRIMARY KEY ("deviceId")
);

-- CreateTable
CREATE TABLE "installed_programs" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" TEXT,
    "publisher" TEXT,

    CONSTRAINT "installed_programs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "device_inventory_deviceId_orgId_key" ON "device_inventory"("deviceId", "orgId");

-- CreateIndex
CREATE INDEX "installed_programs_deviceId_idx" ON "installed_programs"("deviceId");

-- CreateIndex
CREATE INDEX "installed_programs_orgId_name_idx" ON "installed_programs"("orgId", "name");

-- AddForeignKey
ALTER TABLE "device_inventory" ADD CONSTRAINT "device_inventory_deviceId_orgId_fkey" FOREIGN KEY ("deviceId", "orgId") REFERENCES "devices"("id", "orgId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "installed_programs" ADD CONSTRAINT "installed_programs_deviceId_orgId_fkey" FOREIGN KEY ("deviceId", "orgId") REFERENCES "devices"("id", "orgId") ON DELETE CASCADE ON UPDATE CASCADE;

