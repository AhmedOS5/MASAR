// Exploratory sweep (real backend only): visits every dashboard screen as the demo admin, on desktop and phone widths,
// and reports anything a person would notice — console/page errors, failed API calls, broken text ("undefined", "NaN",
// "[object Object]"), horizontal overflow, empty screens — then opens every "add/new" dialog and closes it with Escape.
import { expect, test } from "@playwright/test";

const REAL = process.env.E2E_BACKEND === "real";
const API = `http://localhost:${process.env.MOCK_PORT || 4010}`;
test.skip(!REAL, "needs the real backend and its demo data");
test.setTimeout(420_000);

const BROKEN_TEXT = /\b(undefined|NaN)\b|\[object Object\]|\bnull\b|Invalid Date/;
const ROUTES = [
  "/dashboard", "/dashboard/projects", "/dashboard/requests", "/dashboard/tasks", "/dashboard/employees", "/dashboard/roles",
  "/dashboard/files", "/dashboard/reports", "/dashboard/notifications", "/dashboard/units", "/dashboard/settings", "/dashboard/account",
  "/dashboard/meal", "/dashboard/meal/indicators", "/dashboard/meal/complaints", "/dashboard/meal/field-data", "/dashboard/meal/reports",
  "/dashboard/beneficiaries", "/dashboard/field-ops", "/dashboard/field-ops?tab=distributions", "/dashboard/field-ops?tab=stock",
  "/dashboard/hr", "/dashboard/hr?tab=leave", "/dashboard/hr?tab=approvals", "/dashboard/hr?tab=contracts", "/dashboard/hr?tab=types",
];

async function signIn(page) {
  await fetch(`${API}/__control/reset`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  await page.goto("/login");
  await page.getByLabel("البريد الإلكتروني").fill("admin@org.org");
  await page.getByLabel("كلمة المرور").fill("Passw0rd!");
  await page.getByRole("button", { name: /دخول الآن/ }).click();
  await page.waitForURL("**/dashboard");
}

function watch(page, issues, where) {
  page.on("pageerror", (e) => issues.push(`[${where()}] uncaught: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") issues.push(`[${where()}] console.error: ${m.text().slice(0, 300)}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && r.url().includes("/api/")) issues.push(`[${where()}] HTTP ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
  });
}

async function inspect(page, issues, label) {
  await page.waitForLoadState("networkidle").catch(() => {});
  const body = await page.locator("main, body").first().innerText();
  if (body.trim().length < 20) issues.push(`[${label}] screen is empty`);
  const bad = BROKEN_TEXT.exec(body);
  if (bad) issues.push(`[${label}] broken text "${bad[0]}" near: ${body.slice(Math.max(0, bad.index - 40), bad.index + 40).replace(/\s+/g, " ")}`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (overflow > 1) issues.push(`[${label}] horizontal overflow of ${overflow}px`);
  const unnamed = await page.evaluate(() =>
    [...document.querySelectorAll("button, a[href], input, select, textarea")]
      .filter((el) => el.offsetParent !== null && !el.type?.match?.(/hidden/))
      .filter((el) => !(el.getAttribute("aria-label") || el.innerText?.trim() || el.labels?.length || el.getAttribute("title") || el.getAttribute("placeholder")))
      .map((el) => el.tagName.toLowerCase() + (el.className ? "." + String(el.className).split(" ")[0] : "")),
  );
  if (unnamed.length) issues.push(`[${label}] ${unnamed.length} control(s) without an accessible name: ${[...new Set(unnamed)].slice(0, 5).join(", ")}`);
}

for (const [name, viewport] of [["desktop", { width: 1366, height: 800 }], ["phone", { width: 390, height: 844 }]]) {
  test(`tour: every dashboard screen (${name})`, async ({ page }) => {
    const issues = [];
    let where = "login";
    const report = () => {
      console.log(`TOUR ${name}: ${issues.length} issue(s)\n${issues.map((i) => " - " + i).join("\n")}`);
      expect(issues, "issues found while touring the screens").toEqual([]);
    };
    test.info().annotations.push({ type: "tour", description: name });
    watch(page, issues, () => where);
    await page.setViewportSize(viewport);
    await signIn(page);

    for (const route of ROUTES) {
      where = `${name} ${route}`;
      await page.goto(route);
      await inspect(page, issues, where);
    }

    // detail pages: open the first item of each list
    for (const [list, pattern] of [["/dashboard/projects", /\/dashboard\/projects\/\d+/], ["/dashboard/requests", /\/dashboard\/requests\/\d+/], ["/dashboard/tasks", /\/dashboard\/tasks\/\d+/], ["/dashboard/field-ops?tab=distributions", /\/dashboard\/field-ops\/distributions\/\d+/]]) {
      where = `${name} ${list} -> detail`;
      await page.goto(list);
      await page.waitForLoadState("networkidle").catch(() => {});
      const href = await page.locator(`a[href^="${list.split("?")[0]}/"]`).first().getAttribute("href").catch(() => null);
      if (!href || !pattern.test(href)) { issues.push(`[${where}] no link to a detail page found`); continue; }
      await page.goto(href);
      where = `${name} ${href}`;
      await inspect(page, issues, where);
    }

    // every "add / new" button opens a dialog that Escape closes
    if (name === "desktop") {
      for (const route of ["/dashboard/projects", "/dashboard/requests", "/dashboard/tasks", "/dashboard/employees", "/dashboard/roles", "/dashboard/meal/indicators", "/dashboard/meal/complaints", "/dashboard/field-ops?tab=distributions", "/dashboard/field-ops?tab=stock", "/dashboard/hr?tab=contracts", "/dashboard/hr?tab=leave"]) { // field data is an inline 4-step form (covered by ui.spec)
        where = `${name} ${route} (dialogs)`;
        await page.goto(route);
        await page.waitForLoadState("networkidle").catch(() => {});
        const buttons = page.getByRole("button", { name: /^(إضافة|إنشاء|طلب جديد|مهمة جديدة|مشروع جديد|دور جديد|توزيع جديد|صنف جديد|عقد جديد|طلب إجازة|تسجيل (شكوى|بيانات|مؤشر))/ });
        const n = await buttons.count();
        if (n === 0) issues.push(`[${where}] no add/new button found`);
        for (let i = 0; i < Math.min(n, 2); i++) {
          const b = buttons.nth(i);
          const text = (await b.innerText({ timeout: 3000 }).catch(() => "")).trim();
          if (!text || !(await b.isEnabled().catch(() => false))) continue;
          if (!(await b.click({ timeout: 5000 }).then(() => true, () => false))) { issues.push(`[${where}] could not click "${text}" (re-rendered or covered)`); continue; }
          const dialog = page.getByRole("dialog");
          if (!(await dialog.first().isVisible({ timeout: 3000 }).catch(() => false))) { issues.push(`[${where}] "${text}" opened no dialog`); continue; }
          const unnamedField = await dialog.first().evaluate((d) => [...d.querySelectorAll("input:not([type=hidden]), select, textarea")].filter((el) => !(el.labels?.length || el.getAttribute("aria-label"))).length);
          if (unnamedField) issues.push(`[${where}] "${text}" dialog has ${unnamedField} field(s) without a label`);
          await page.keyboard.press("Escape");
          if (await dialog.first().isVisible({ timeout: 1500 }).catch(() => false)) issues.push(`[${where}] "${text}" dialog does not close with Escape`);
        }
      }
    }

    report();
  });
}
