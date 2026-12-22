import { expect, test } from "@playwright/test";

// The public demo: a simulated laptop runs inside the backend and speaks the
// real agent protocol, so these exercise request-and-reply end to end.

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try the live demo" }).click();
  await expect(page.getByText(/you're exploring a demo/i)).toBeVisible();
});

test("the demo laptop is online and shows its inventory", async ({ page }) => {
  await page.getByRole("link", { name: "Demo laptop" }).click();
  await expect(page.getByText("Agent connected")).toBeVisible();
  await expect(page.getByText("Demo Laptop 14")).toBeVisible();
  await expect(page.getByText("Google Chrome")).toBeVisible();
});

test("services and the event log answer through the simulated agent", async ({ page }) => {
  await page.getByRole("link", { name: "Demo laptop" }).click();
  await page.getByRole("link", { name: "Services" }).click();
  await expect(page.getByText("Print Spooler")).toBeVisible();

  await page.getByRole("link", { name: "Events" }).click();
  await page.getByRole("button", { name: "Load events" }).click();
  await expect(page.getByText("Service Control Manager").first()).toBeVisible();
});

test("the demo cannot be used to change things", async ({ page }) => {
  await page.getByRole("link", { name: "Demo laptop" }).click();
  await page.getByRole("link", { name: "Services" }).click();
  await expect(page.getByText("Print Spooler")).toBeVisible();
  // Start/stop buttons are hidden: the demo organization blocks services:manage.
  await expect(page.getByRole("button", { name: /^(Start|Stop|Restart) /i })).toHaveCount(0);
});
