import { telegramService } from "../telegram/telegram.service";
import { pushService } from "../push/push.service";
import { emailChannelService } from "./emailChannel.service";
import { webhookService } from "./webhook.service";

/// One message for every channel an organization has connected. `html` is
/// Telegram's (bold device names); `text` is the same message plain, for
/// webhooks.
export interface Notification {
  html: string;
}

export function toPlainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/// Fire-and-forget: each channel logs its own failures and none can fail
/// the event or alert that triggered the message.
export function notifyOrg(orgId: string, notification: Notification): void {
  void telegramService.sendMessage(orgId, notification.html);
  void webhookService.send(orgId, toPlainText(notification.html));
  void emailChannelService.send(orgId, toPlainText(notification.html));
  void pushService.sendToOrg(orgId, toPlainText(notification.html));
}
