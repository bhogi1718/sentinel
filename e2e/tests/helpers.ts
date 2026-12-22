import { expect, type Page } from "@playwright/test";

/// The sandbox database (backend/scripts/sandbox-db.ts) seeds these
/// local-only accounts, all with the same password.
export const SANDBOX_PASSWORD = "sandbox-password";
export const MAYA = "maya@acme.test"; // Owner of Acme Studio
export const SAM = "sam@acme.test"; // Viewer in Acme Studio

export async function signIn(page: Page, email: string, password = SANDBOX_PASSWORD): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: /authorize session/i }).click();
}

export async function expectSignedIn(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/o\/[0-9a-f-]+/);
}
