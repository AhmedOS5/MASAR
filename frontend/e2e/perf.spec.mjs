// Performance measurement with the browser's own APIs (navigation timing, paint, LCP, CLS, script weight), on a
// production build served locally against the real backend: once at desktop speed and once with a 4x slower CPU and a
// phone-sized screen. The numbers are printed for the record; the budgets below are generous so only a real regression
// (or a page that became heavy) fails. Chromium only: CPU throttling goes through the DevTools protocol.
import { expect, test } from "@playwright/test";

const REAL = process.env.E2E_BACKEND === "real";
const API = `http://localhost:${process.env.MOCK_PORT || 4010}`;
test.skip(!REAL, "needs the real backend and its demo data");
test.skip(({ browserName }) => browserName !== "chromium", "CPU throttling needs Chromium");
test.setTimeout(300_000);

const ROUTES = ["/login", "/dashboard", "/dashboard/projects", "/dashboard/beneficiaries", "/dashboard/field-ops", "/dashboard/hr", "/dashboard/units"];
const PROFILES = [
  { name: "desktop", viewport: { width: 1366, height: 800 }, cpu: 1, budget: { lcp: 4000, cls: 0.1, ttfb: 1200, scriptKB: 600 } },
  { name: "phone, 4x slower CPU", viewport: { width: 390, height: 844 }, cpu: 4, budget: { lcp: 6500, cls: 0.1, ttfb: 1500, scriptKB: 600 } },
];

async function signIn(page) {
  await fetch(`${API}/__control/reset`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  await page.goto("/login");
  await page.getByLabel("البريد الإلكتروني").fill("admin@org.org");
  await page.getByLabel("كلمة المرور").fill("Passw0rd!");
  await page.getByRole("button", { name: /دخول الآن/ }).click();
  await page.waitForURL("**/dashboard");
}

const measure = () =>
  new Promise((resolve) => {
    const nav = performance.getEntriesByType("navigation")[0];
    const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null;
    let lcp = 0;
    let cls = 0;
    new PerformanceObserver((l) => l.getEntries().forEach((e) => (lcp = e.startTime))).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) cls += e.value; })).observe({ type: "layout-shift", buffered: true });
    setTimeout(() => {
      const scripts = performance.getEntriesByType("resource").filter((r) => r.initiatorType === "script" || /\.js(\?|$)/.test(r.name));
      resolve({
        ttfb: nav.responseStart,
        fcp,
        lcp,
        cls,
        domReady: nav.domContentLoadedEventEnd,
        load: nav.loadEventEnd,
        scriptKB: scripts.reduce((n, r) => n + (r.encodedBodySize || r.transferSize || 0), 0) / 1024,
      });
    }, 1500);
  });

for (const profile of PROFILES) {
  test(`performance: ${profile.name}`, async ({ page }) => {
    await page.setViewportSize(profile.viewport);
    await signIn(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpu });
    const rows = [];
    const over = [];
    for (const route of ROUTES) {
      if (route === "/login") {
        await page.context().clearCookies(); // the login page redirects a signed-in visitor
      }
      await page.goto(route, { waitUntil: "load" });
      await page.waitForLoadState("networkidle").catch(() => {});
      const m = await page.evaluate(measure);
      rows.push({ route, ...Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v == null ? null : Number(v.toFixed(k === "cls" ? 3 : 0))])) });
      for (const [k, limit] of Object.entries(profile.budget)) {
        if (m[k] > limit) over.push(`${route}: ${k} ${m[k].toFixed(k === "cls" ? 3 : 0)} > ${limit}`);
      }
      if (route === "/login") await signIn(page); // sign back in for the pages that follow
    }
    console.log(`PERF ${profile.name} (ms, scripts in KB compressed)\n` + rows.map((r) => ` ${r.route.padEnd(28)} ttfb ${String(r.ttfb).padStart(5)}  fcp ${String(r.fcp).padStart(5)}  lcp ${String(r.lcp).padStart(5)}  cls ${r.cls}  dom ${String(r.domReady).padStart(5)}  load ${String(r.load).padStart(5)}  js ${String(r.scriptKB).padStart(4)}`).join("\n"));
    expect(over, "performance budget exceeded").toEqual([]);
  });
}
