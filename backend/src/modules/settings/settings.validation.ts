import { z } from "zod";

export const connectTelegramSchema = z.object({
  body: z.object({
    botToken: z.string().min(1, "Bot token is required"),
    chatId: z.string().min(1, "Chat ID is required"),
  }),
});

export const emailAlertsSchema = z.object({ body: z.object({ enabled: z.boolean() }) });
export type EmailAlertsInput = z.infer<typeof emailAlertsSchema>["body"];

export const connectWebhookSchema = z.object({
  body: z.object({
    url: z.string().trim().url("Enter the webhook address, starting with https://").max(2000),
  }),
});

export type ConnectWebhookInput = z.infer<typeof connectWebhookSchema>["body"];
export type ConnectTelegramInput = z.infer<typeof connectTelegramSchema>["body"];
