// The same journey in every engine and form factor the project claims to support (see playwright.config.mjs):
// sign in, open the main screens, and check that nothing throws, nothing overflows the screen sideways, the page is
// right-to-left, and a dialog opens and closes. Runs in Firefox, WebKit and the phone profiles (Chromium has the full suite).
import { expect, test } from "@playwright/test";

const REAL = process.env.E2E_BACKEND === "real";
const API = `http://localhost:${process.env.MOCK_PORT || 4010}`;
test.skip(!REAL, "needs the real backend and its demo data");
test.setTimeout(240_000);

const SCREENS = [
  ["/dashboard", null], // the heading text sits in the sidebar, which is a drawer on a phone
  ["/dashboard/projects", null],
  ["/dashboard/beneficiaries", null],
  ["/dashboard/field-ops", "العمليات الميدانية"],
  ["/dashboard/field-ops?tab=distributions", "العمليات الميدانية"],
  ["/dashboard/hr", "الموارد البشرية"],
  ["/dashboard/hr?tab=leave", "رصيدي"],
  ["/dashboard/units", null],
];

test("sign in and use the main screens", async ({ page }, info) => {
  const problems = [];
  let watching = true; // stops before the sign-out step: WebKit reports requests cut short by a navigation as uncaught
  // WebKit raises "...due to access control checks" for a fetch that a page.goto() cut short; that is not an app error
  const cutShort = (msg) => /\/api\/.*due to access control checks/.test(msg);
  page.on("pageerror", (e) => watching && !cutShort(e.message) && problems.push(`uncaught: ${e.message}`));
  page.on("console", (m) => {
    if (watching && m.type() === "error") problems.push(`console.error: ${m.text().slice(0, 200)}`);
  });

  await fetch(`${API}/__control/reset`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  await page.goto("/login", { waitUntil: "networkidle" }); // wait for hydration: a tap before it does nothing
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(async () => {
    await page.getByLabel("البريد الإلكتروني").fill("admin@org.org");
    await page.getByLabel("كلمة المرور").fill("Passw0rd!");
    await page.getByRole("button", { name: /دخول الآن/ }).click();
    await page.waitForURL("**/dashboard", { timeout: 15_000 });
  }, "signing in").toPass({ timeout: 60_000 });

  for (const [route, text] of SCREENS) {
    await page.goto(route);
    await page.waitForLoadState("networkidle").catch(() => {});
    await expect(page.locator("main").first(), `${route} renders`).toBeVisible();
    if (text) await expect(page.getByRole("heading", { name: text }).first(), `${route} shows "${text}"`).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${route} overflows sideways on ${info.project.name}`).toBeLessThanOrEqual(1);
  }

  // a form dialog opens, traps focus inside and closes with Escape
  await page.goto("/dashboard/field-ops?tab=distributions");
  await page.getByRole("button", { name: /توزيع جديد/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Tab");
  expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.waitForLoadState("networkidle").catch(() => {});
  watching = false;

  // the sign-out path works too (cookies are cleared, the dashboard is closed again)
  await page.context().clearCookies();
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);

  expect(problems, "errors while using the app").toEqual([]);
});
