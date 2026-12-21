import { Email } from "./email.service";

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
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
