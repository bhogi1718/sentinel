import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./settings.repository", () => ({
  settingsRepository: {
    get: vi.fn(),
    setTelegramConfig: vi.fn(),
    clearTelegramConfig: vi.fn(),
  },
}));

vi.mock("../notification/emailChannel.service", () => ({
  emailChannelService: { recipients: vi.fn().mockResolvedValue([]) },
}));

vi.mock("../telegram/telegram.service", () => ({
  telegramService: {
    isConfigured: vi.fn(),
    sendTestMessage: vi.fn(),
  },
}));

import { settingsRepository } from "./settings.repository";
import { telegramService } from "../telegram/telegram.service";
import { settingsService } from "./settings.service";
import { ApiError } from "../../common/ApiError";

const mockedRepo = vi.mocked(settingsRepository, true);
const mockedTelegram = vi.mocked(telegramService, true);

const ORG_ID = "org-1";

describe("settingsService.getIntegrationStatus", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reports connected when Telegram is configured", async () => {
    mockedTelegram.isConfigured.mockResolvedValue(true);
    mockedRepo.get.mockResolvedValue(null);

    const status = await settingsService.getIntegrationStatus(ORG_ID);
    expect(status).toEqual({ telegram: { connected: true }, email: { available: false, enabled: false, recipients: 0 }, webhook: { connected: false } });
    expect(mockedTelegram.isConfigured).toHaveBeenCalledWith(ORG_ID);
  });

  it("reports not connected when Telegram is unconfigured", async () => {
    mockedTelegram.isConfigured.mockResolvedValue(false);
    mockedRepo.get.mockResolvedValue(null);

    const status = await settingsService.getIntegrationStatus(ORG_ID);
    expect(status).toEqual({ telegram: { connected: false }, email: { available: false, enabled: false, recipients: 0 }, webhook: { connected: false } });
  });
});

describe("settingsService.connectTelegram", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("persists the token and chat ID once the test message succeeds", async () => {
    mockedTelegram.sendTestMessage.mockResolvedValue({ ok: true });
    mockedRepo.setTelegramConfig.mockResolvedValue({} as never);

    await settingsService.connectTelegram(ORG_ID, "bot-token", "chat-id");

    expect(mockedTelegram.sendTestMessage).toHaveBeenCalledWith("bot-token", "chat-id");
    expect(mockedRepo.setTelegramConfig).toHaveBeenCalledWith(ORG_ID, "bot-token", "chat-id");
  });

  it("rejects and does not persist anything when the test message fails", async () => {
    mockedTelegram.sendTestMessage.mockResolvedValue({ ok: false, error: "chat not found" });

    await expect(settingsService.connectTelegram(ORG_ID, "bot-token", "wrong-chat-id")).rejects.toThrow(ApiError);
    expect(mockedRepo.setTelegramConfig).not.toHaveBeenCalled();
  });

  it("surfaces the Telegram API's own error message", async () => {
    mockedTelegram.sendTestMessage.mockResolvedValue({ ok: false, error: "chat not found" });

    await expect(settingsService.connectTelegram(ORG_ID, "bot-token", "wrong-chat-id")).rejects.toThrow("chat not found");
  });
});

describe("settingsService.disconnectTelegram", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("clears the stored config", async () => {
    mockedRepo.clearTelegramConfig.mockResolvedValue(undefined);

    await settingsService.disconnectTelegram(ORG_ID);

    expect(mockedRepo.clearTelegramConfig).toHaveBeenCalledExactlyOnceWith(ORG_ID);
  });
});
