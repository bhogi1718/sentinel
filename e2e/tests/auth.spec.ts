import { expect, test } from "@playwright/test";
import { expectSignedIn, MAYA, signIn } from "./helpers";

test("the landing page loads and leads to sign-in", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /monitor and control/i })).toBeVisible();
  await page.getByRole("link", { name: "Sign in" }).first().click();
  await expect(page).toHaveURL(/\/login/);
});

test("a seeded owner can sign in and sees their organization", async ({ page }) => {
  await signIn(page, MAYA);
  await expectSignedIn(page);
  await expect(page.getByRole("heading", { name: "Acme Studio" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Design MacBook/ })).toBeVisible();
});

test("a wrong password is refused and says so", async ({ page }) => {
  await signIn(page, MAYA, "definitely-not-the-password");
  await expect(page.getByText(/invalid email or password/i)).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test("a signed-out visitor never sees the console, only the public landing page", async ({ page }) => {
  await page.goto("/o/00000000-0000-0000-0000-000000000000/devices");
  await expect(page).toHaveURL(/localhost:5173\/$/);
  await expect(page.getByRole("heading", { name: /monitor and control/i })).toBeVisible();
});

test("a new account gets an organization and a getting-started checklist", async ({ page }) => {
  const email = `new-${Date.now()}@example.test`;
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Nina Test");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("a-long-test-password");
  await page.getByLabel("Organization").fill("Nina Co");
  await page.getByRole("button", { name: /create account/i }).click();

  await expectSignedIn(page);
  await expect(page.getByRole("heading", { name: "Nina Co" })).toBeVisible();
  await expect(page.getByText("Getting started")).toBeVisible();
  await expect(page.getByText("Add your first laptop")).toBeVisible();

  await page.getByRole("link", { name: "Team" }).click();
  await expect(page.getByText("1 member in Nina Co")).toBeVisible();
});

test("the session lives in an httpOnly cookie, survives a reload, and ends on sign-out", async ({ page, context }) => {
  await signIn(page, MAYA);
  await expectSignedIn(page);

  // Script on the page cannot see the refresh token: it is not in storage and
  // not in document.cookie.
  expect(await page.evaluate(() => localStorage.getItem("sentinel_refresh_token"))).toBeNull();
  expect(await page.evaluate(() => document.cookie)).not.toContain("sentinel_refresh");
  const cookie = (await context.cookies()).find((c) => c.name === "sentinel_refresh");
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe("Strict");

  await page.reload();
  await expectSignedIn(page);
  await expect(page.getByRole("heading", { name: "Acme Studio" })).toBeVisible();

  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/localhost:5173\/(login)?$/);
  expect((await context.cookies()).find((c) => c.name === "sentinel_refresh")).toBeUndefined();
});
