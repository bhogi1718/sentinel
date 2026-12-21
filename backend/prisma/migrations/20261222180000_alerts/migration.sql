-- Alert rules and the alerts they raise.
CREATE TYPE "AlertKind" AS ENUM ('CPU_OVER', 'MEMORY_OVER', 'DISK_OVER', 'BATTERY_UNDER', 'OFFLINE_FOR');
CREATE TYPE "AlertState" AS ENUM ('FIRING', 'ACKNOWLEDGED', 'RESOLVED');

CREATE TABLE "alert_rules" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "deviceId" TEXT,
    "kind" "AlertKind" NOT NULL,
    "threshold" DOUBLE PRECISION NOT NULL,
    "forMinutes" INTEGER NOT NULL DEFAULT 5,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alert_rules_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "alerts" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "state" "AlertState" NOT NULL DEFAULT 'FIRING',
    "value" DOUBLE PRECISION,
    "firedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledgedAt" TIMESTAMP(3),
    "acknowledgedById" TEXT,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "alerts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "alert_rules_orgId_idx" ON "alert_rules"("orgId");
CREATE INDEX "alerts_orgId_state_idx" ON "alerts"("orgId", "state");
CREATE INDEX "alerts_deviceId_idx" ON "alerts"("deviceId");

-- One open alert per rule and laptop; a resolved one does not count.
CREATE UNIQUE INDEX "alerts_one_open_per_rule_device" ON "alerts"("ruleId", "deviceId") WHERE "state" <> 'RESOLVED';

ALTER TABLE "alert_rules" ADD CONSTRAINT "alert_rules_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "alert_rules" ADD CONSTRAINT "alert_rules_deviceId_orgId_fkey" FOREIGN KEY ("deviceId", "orgId") REFERENCES "devices"("id", "orgId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "alert_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_deviceId_orgId_fkey" FOREIGN KEY ("deviceId", "orgId") REFERENCES "devices"("id", "orgId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_acknowledgedById_fkey" FOREIGN KEY ("acknowledgedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
