-- A per-organization webhook (Discord, Slack or generic), stored encrypted.
ALTER TABLE "organization_settings" ADD COLUMN "webhookUrl" TEXT;
