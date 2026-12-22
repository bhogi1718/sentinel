import { expect, test } from "@playwright/test";
import { expectSignedIn, MAYA, SAM, SANDBOX_PASSWORD, signIn } from "./helpers";

test("a viewer does not get the owner's controls", async ({ page }) => {
  await signIn(page, SAM);
  await expectSignedIn(page);
  const nav = page.getByRole("navigation");
  await expect(nav.getByRole("link", { name: "Devices" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Audit log" })).toHaveCount(0);
  // No "add a device" call to action either.
  await expect(page.getByText("Getting started")).toHaveCount(0);
});

test("a viewer who opens the audit log by address is turned away", async ({ page }) => {
  await signIn(page, SAM);
  await expectSignedIn(page);
  const orgPath = new URL(page.url()).pathname.split("/").slice(0, 3).join("/");
  await page.goto(`${orgPath}/audit`);
  await expect(page.getByText("Not available for your role")).toBeVisible();
});

type Api = import("@playwright/test").APIRequestContext;

async function token(request: Api, email: string): Promise<string> {
  const res = await request.post("/api/auth/login", { data: { email, password: SANDBOX_PASSWORD } });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { data: { accessToken: string } }).data.accessToken;
}

test("one organization's address does not open another's", async ({ request }) => {
  // Alex owns Bravo. Maya belongs only to Acme and must not reach Bravo's devices, even knowing the id.
  const alex = { Authorization: `Bearer ${await token(request, "alex@bravo.test")}` };
  const orgs = ((await (await request.get("/api/orgs", { headers: alex })).json()) as { data: { id: string; slug: string }[] }).data;
  const bravo = orgs.find((o) => o.slug === "bravo");
  expect(bravo, "Alex can see Bravo").toBeDefined();
  const own = await request.get(`/api/orgs/${bravo?.id}/devices`, { headers: alex });
  expect(own.status()).toBe(200);

  const maya = { Authorization: `Bearer ${await token(request, MAYA)}` };
  const crossing = await request.get(`/api/orgs/${bravo?.id}/devices`, { headers: maya });
  expect([403, 404]).toContain(crossing.status());
});
