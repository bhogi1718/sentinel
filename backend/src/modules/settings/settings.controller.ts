import { Request, Response } from "express";
import { sendSuccess } from "../../common/ApiResponse";
import { getOrg, getUser } from "../../common/requestContext";
import { preferencesService } from "../notification/preferences.service";
import { settingsService } from "./settings.service";
import { ConnectTelegramInput, ConnectWebhookInput, EmailAlertsInput, NotificationPreferencesInput } from "./settings.validation";

export const settingsController = {
  async getIntegrationStatus(req: Request, res: Response): Promise<void> {
    const status = await settingsService.getIntegrationStatus(getOrg(req).id);
    sendSuccess(res, status);
  },

  async connectTelegram(req: Request, res: Response): Promise<void> {
    const { botToken, chatId } = req.body as ConnectTelegramInput;
    await settingsService.connectTelegram(getOrg(req).id, botToken, chatId);
    sendSuccess(res, { connected: true });
  },

  async connectWebhook(req: Request, res: Response): Promise<void> {
    const { url } = req.body as ConnectWebhookInput;
    sendSuccess(res, { connected: true, ...(await settingsService.connectWebhook(getOrg(req).id, url)) });
  },

  async getMyNotifications(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await preferencesService.get(getUser(req).id, getOrg(req).id));
  },

  async setMyNotifications(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await preferencesService.set(getUser(req).id, getOrg(req).id, req.body as NotificationPreferencesInput));
  },

  async setEmailAlerts(req: Request, res: Response): Promise<void> {
    const { enabled } = req.body as EmailAlertsInput;
    await settingsService.setEmailAlerts(getOrg(req).id, enabled);
    sendSuccess(res, { enabled });
  },

  async disconnectWebhook(req: Request, res: Response): Promise<void> {
    await settingsService.disconnectWebhook(getOrg(req).id);
    sendSuccess(res, { connected: false });
  },

  async disconnectTelegram(req: Request, res: Response): Promise<void> {
    await settingsService.disconnectTelegram(getOrg(req).id);
    sendSuccess(res, { connected: false });
  },
};
