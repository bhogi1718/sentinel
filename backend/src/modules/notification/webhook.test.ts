import { describe, expect, it } from "vitest";
import { toPlainText } from "./notifier";
import { webhookKind, webhookPayload } from "./webhook.service";

describe("webhooks", () => {
  it("recognises Discord addresses, and nothing that merely mentions Discord", () => {
    expect(webhookKind(new URL("https://discord.com/api/webhooks/1/abc"))).toBe("discord");
    expect(webhookKind(new URL("https://discordapp.com/api/webhooks/1/abc"))).toBe("discord");
    expect(webhookKind(new URL("https://canary.discord.com/api/webhooks/1/abc"))).toBe("discord");
    expect(webhookKind(new URL("https://discord.com/other"))).toBe("generic");
    expect(webhookKind(new URL("https://evil.com/discord.com/api/webhooks/1"))).toBe("generic");
    expect(webhookKind(new URL("https://hooks.slack.com/services/T/B/x"))).toBe("generic");
  });

  it("shapes the message for each kind, and stops Discord mentions", () => {
    expect(webhookPayload("discord", "hello")).toEqual({ content: "hello", allowed_mentions: { parse: [] } });
    expect(webhookPayload("generic", "hello")).toEqual({ text: "hello" });
  });

  it("cuts a message that would be too long for Discord", () => {
    const body = webhookPayload("discord", "x".repeat(5000)).content as string;
    expect(body.length).toBeLessThanOrEqual(1901);
    expect(body.endsWith("…")).toBe(true);
  });

  it("turns Telegram's HTML into plain text", () => {
    expect(toPlainText("🟢 <b>Ann &amp; Bo&lt;1&gt;</b> booted up")).toBe("🟢 Ann & Bo<1> booted up");
  });
});
