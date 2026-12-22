import { Email } from "./email.service";

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function alertNotificationEmail(to: string, message: string): Email {
  const firstLine = message.split("\n")[0].trim();
  const subject = `Sentinel: ${firstLine.length > 80 ? `${firstLine.slice(0, 80)}…` : firstLine}`;
  const text = [message, "", "You get this because email alerts are on for your organization. An Admin can turn them off in Settings."].join("\n");
  const html = `<p>${escapeHtml(message).replace(/\n/g, "<br>")}</p>
<p style="color:#666">You get this because email alerts are on for your organization. An Admin can turn them off in Settings.</p>`;
  return { to, subject, text, html };
}

export function verifyEmailEmail(to: string, link: string, hoursValid: number): Email {
  const text = [
    "Welcome to Sentinel. Please confirm this is your email address.",
    "",
    `Open this link to confirm it (it works once, for ${hoursValid} hours):`,
    link,
    "",
    "If you didn't create a Sentinel account, ignore this email.",
  ].join("\n");

  const html = `<p>Welcome to Sentinel. Please confirm this is your email address.</p>
<p><a href="${escapeHtml(link)}">Confirm my email</a><br>It works once, for ${hoursValid} hours.</p>
<p>If you didn't create a Sentinel account, ignore this email.</p>`;

  return { to, subject: "Confirm your Sentinel email address", text, html };
}

export function passwordResetEmail(to: string, link: string, minutesValid: number): Email {
  const text = [
    "Someone asked to reset the password for your Sentinel account.",
    "",
    `Open this link to choose a new password (it works once, for ${minutesValid} minutes):`,
    link,
    "",
    "If that wasn't you, ignore this email: your password stays as it is.",
  ].join("\n");

  const html = `<p>Someone asked to reset the password for your Sentinel account.</p>
<p><a href="${escapeHtml(link)}">Choose a new password</a><br>It works once, for ${minutesValid} minutes.</p>
<p>If that wasn't you, ignore this email: your password stays as it is.</p>`;

  return { to, subject: "Reset your Sentinel password", text, html };
}
