import { Router } from "express";
import { asyncHandler } from "../../common/asyncHandler";
import { authRateLimiter } from "../../middleware/rateLimiter";
import { requirePermission } from "../../middleware/requirePermission";
import { validateRequest } from "../../middleware/validateRequest";
import { settingsController } from "./settings.controller";
import { connectTelegramSchema, connectWebhookSchema, emailAlertsSchema, notificationPreferencesSchema } from "./settings.validation";

/// Mounted at /api/orgs/:orgId/settings, inside the org-scoped router.
export const settingsRouter = Router({ mergeParams: true });

settingsRouter.get("/integrations", requirePermission("org:view"), asyncHandler(settingsController.getIntegrationStatus));
settingsRouter.post(
  "/integrations/telegram",
  requirePermission("settings:manage"),
  authRateLimiter,
  validateRequest(connectTelegramSchema),
  asyncHandler(settingsController.connectTelegram),
);
settingsRouter.post(
  "/integrations/webhook",
  requirePermission("settings:manage"),
  authRateLimiter,
  validateRequest(connectWebhookSchema),
  asyncHandler(settingsController.connectWebhook),
);
settingsRouter.get("/my-notifications", requirePermission("org:view"), asyncHandler(settingsController.getMyNotifications));
settingsRouter.put(
  "/my-notifications",
  requirePermission("org:view"),
  validateRequest(notificationPreferencesSchema),
  asyncHandler(settingsController.setMyNotifications),
);
settingsRouter.put(
  "/integrations/email",
  requirePermission("settings:manage"),
  authRateLimiter,
  validateRequest(emailAlertsSchema),
  asyncHandler(settingsController.setEmailAlerts),
);
settingsRouter.delete(
  "/integrations/webhook",
  requirePermission("settings:manage"),
  authRateLimiter,
  asyncHandler(settingsController.disconnectWebhook),
);
settingsRouter.delete(
  "/integrations/telegram",
  requirePermission("settings:manage"),
  authRateLimiter,
  asyncHandler(settingsController.disconnectTelegram),
);
