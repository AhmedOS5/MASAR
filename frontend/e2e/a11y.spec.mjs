// Accessibility audit with axe-core (WCAG 2.0/2.1/2.2 A + AA) over the public pages and every dashboard screen, light and
// dark. Fails on serious or critical violations; moderate and minor ones are printed so they can be worked through.
// axe-core is already installed (eslint-plugin-jsx-a11y depends on it), so no new dependency. bypassCSP only lets the
// harness inject axe — the policy itself is verified in tour.spec.mjs (any violation shows up there as a console error).
import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";

const REAL = process.env.E2E_BACKEND === "real";
const API = `http://localhost:${process.env.MOCK_PORT || 4010}`;
const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
test.skip(!REAL, "needs the real backend and its demo data");
test.use({ bypassCSP: true });
test.setTimeout(420_000);

const PUBLIC = ["/", "/login", "/register", "/forgot-password", "/terms", "/privacy"];
const SCREENS = [
  "/dashboard", "/dashboard/projects", "/dashboard/requests", "/dashboard/tasks", "/dashboard/employees", "/dashboard/roles",
  "/dashboard/files", "/dashboard/reports", "/dashboard/notifications", "/dashboard/units", "/dashboard/settings", "/dashboard/account",
  "/dashboard/meal", "/dashboard/meal/indicators", "/dashboard/meal/complaints", "/dashboard/meal/field-data", "/dashboard/meal/reports",
  "/dashboard/beneficiaries", "/dashboard/field-ops", "/dashboard/field-ops?tab=distributions", "/dashboard/field-ops?tab=stock",
  "/dashboard/hr", "/dashboard/hr?tab=leave", "/dashboard/hr?tab=approvals", "/dashboard/hr?tab=contracts", "/dashboard/hr?tab=types",
];
const DARK_SUBSET = ["/dashboard", "/dashboard/projects", "/dashboard/beneficiaries", "/dashboard/field-ops", "/dashboard/hr?tab=contracts", "/dashboard/units"];
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function signIn(page) {
  await fetch(`${API}/__control/reset`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  await page.goto("/login");
  await page.getByLabel("البريد الإلكتروني").fill("admin@org.org");
  await page.getByLabel("كلمة المرور").fill("Passw0rd!");
  await page.getByRole("button", { name: /دخول الآن/ }).click();
  await page.waitForURL("**/dashboard");
}

async function audit(page, route, label, found) {
  await page.goto(route);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForSelector('[aria-busy="true"]', { state: "detached", timeout: 5000 }).catch(() => {});
  await page.addScriptTag({ path: AXE });
  const { violations } = await page.evaluate((tags) => window.axe.run(document, { runOnly: { type: "tag", values: tags } }), TAGS);
  for (const v of violations) {
    found.push({
      where: `${label} ${route}`,
      id: v.id,
      impact: v.impact,
      help: v.help,
      count: v.nodes.length,
      sample: v.nodes.slice(0, 2).map((n) => `${n.target.join(" ")} :: ${(n.failureSummary || "").split("\n").slice(1, 3).join(" ").slice(0, 160)}`),
    });
  }
}

function report(title, found) {
  const lines = found.map((f) => ` - [${f.impact}] ${f.id} x${f.count} @ ${f.where}: ${f.help}\n     ${f.sample.join("\n     ")}`);
  console.log(`AXE ${title}: ${found.length} violation group(s)\n${lines.join("\n")}`);
  const blocking = found.filter((f) => f.impact === "serious" || f.impact === "critical");
  expect(blocking.map((f) => `${f.id} @ ${f.where}`), "serious/critical accessibility violations").toEqual([]);
}

test("axe: public pages", async ({ page }) => {
  const found = [];
  for (const route of PUBLIC) await audit(page, route, "public", found);
  report("public pages", found);
});

for (const theme of ["light", "dark"]) {
  test(`axe: dashboard screens (${theme})`, async ({ page }) => {
    const found = [];
    if (theme === "dark") await page.addInitScript(() => localStorage.setItem("masar-theme", "dark"));
    await signIn(page);
    for (const route of theme === "dark" ? DARK_SUBSET : SCREENS) await audit(page, route, theme, found);
    report(`dashboard (${theme})`, found);
  });
}
