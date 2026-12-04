const { chromium } = require("playwright-core");
const fs = require("node:fs");
require("dotenv").config({ path: ".env.local", quiet: true });
require("dotenv").config({ path: ".env", quiet: true });

const EDGE = process.env.EDGE_PATH || "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const BASE = process.env.APP_URL || "http://localhost:3000";
const EMAIL = process.env.SEED_ADMIN_EMAIL || process.env.DEMO_EMAIL;
const PASSWORD = process.env.SEED_ADMIN_PASSWORD || process.env.DEMO_PASSWORD;
if (!EMAIL || !PASSWORD) throw new Error("Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD to run the screenshot check");

(async () => {
  fs.mkdirSync("screenshots", { recursive: true });
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: "Asia/Ho_Chi_Minh" });
  const page = await context.newPage();
  const errors = [];
  page.on("console", (msg: { type(): string; text(): string }) => {
    if (msg.type() === "error") errors.push(`console: ${msg.text()}`);
  });
  page.on("pageerror", (err: Error) => errors.push(`pageerror: ${err.message}`));
  page.on("response", (response: { status(): number; url(): string }) => {
    if (response.status() >= 400) errors.push(`http ${response.status()}: ${response.url()}`);
  });

  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.screenshot({ path: "screenshots/login.png" });
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await Promise.all([page.waitForURL("**/dashboard", { timeout: 30000 }), page.click('button[type="submit"]')]);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: "screenshots/dashboard.png" });

  const routes = [
    ["/monitors", "monitors"],
    ["/incidents", "incidents"],
    ["/status-pages", "status-pages"],
    ["/maintenance", "maintenance"],
    ["/alerts", "alerts"],
    ["/reports", "reports"],
    ["/activity", "activity"],
    ["/settings", "settings"],
    ["/settings?tab=email", "settings-email"],
  ];
  for (const [route, name] of routes) {
    await page.goto(`${BASE}${route}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `screenshots/${name}.png` });
    const text = await page.locator("body").innerText();
    if (/Something went wrong|Application error|Internal Server Error/i.test(text)) {
      errors.push(`route ${route} rendered an error state`);
    }
  }

  // Monitor detail
  await page.goto(`${BASE}/monitors`, { waitUntil: "networkidle" });
  const monitorHref = await page.locator('a[href^="/monitors/"]').first().getAttribute("href");
  if (monitorHref) {
    await page.goto(`${BASE}${monitorHref}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(2000);
    await page.screenshot({ path: "screenshots/monitor-detail.png" });
  }

  // Mobile dashboard
  const mobile = await context.newPage();
  await mobile.setViewportSize({ width: 390, height: 844 });
  await mobile.goto(`${BASE}/dashboard`, { waitUntil: "networkidle" });
  await mobile.waitForTimeout(1500);
  await mobile.screenshot({ path: "screenshots/dashboard-mobile.png" });

  console.log("Errors:", errors.length);
  for (const error of errors) console.log(error);
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
