import { chromium, type Page } from "playwright";
import fs from "node:fs";

const base = process.env.BASE ?? "http://localhost:3100";
const out = process.env.OUT ?? "data/shots";
fs.mkdirSync(out, { recursive: true });
const t0 = Date.now();
const log = (m: string) => console.log(`[${String(Math.round((Date.now() - t0) / 1000)).padStart(3)}s] ${m}`);

const status = (p: Page) => p.evaluate(() => document.querySelector("header [role=status]")?.textContent?.trim() ?? "");
async function settled(p: Page, label: string) {
  await p.waitForFunction(() => !/Working/.test(document.querySelector("header [role=status]")?.textContent ?? "Working"), undefined, { timeout: 240000 });
  await p.waitForTimeout(1500);
  log(`${label}: status = ${await status(p)}`);
}
const body = (p: Page) => p.evaluate(() => document.body.innerText);

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
try {
  // Playbook
  await page.goto(base + "/playbook", { waitUntil: "networkidle" });
  await page.fill("#products_text", "CodeFlow is a developer productivity platform. Pipeline Cache cuts CI build time by up to 60 percent, and ReviewFlow shortens pull request review latency.");
  await page.fill("#icp_text", "Engineering organizations with 200+ developers at scale-ups and enterprises. Buyers sit in platform engineering and developer experience. VPs of engineering approve budget.");
  await page.fill("#playbook_text", "Start with the engineers closest to the pain, then bring in their leadership. Keep emails short and technical. Ask me before first-touch emails or approaching executives. Never automate LinkedIn.");
  await page.waitForSelector("text=What Loki will ask you first", { timeout: 30000 });
  await page.click("text=Save playbook");
  await page.waitForSelector("text=Saved");
  log("playbook saved with rule chips");

  // Mission 1
  await page.goto(base + "/", { waitUntil: "networkidle" });
  await page.fill("#company", process.env.COMPANY ?? "Stripe");
  await page.click("text=Start mission");
  await page.waitForURL(/\/missions\//);
  log("mission started");
  await page.waitForTimeout(25000);
  await page.screenshot({ path: `${out}/rehearsal-1a-working.png` });
  await settled(page, "first run");
  await page.screenshot({ path: `${out}/rehearsal-1-research.png` });

  // Approval, if the agent asked for one
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  if (await approve.count()) {
    log("approval card present: approving");
    await approve.first().click();
    await page.waitForTimeout(3000);
    await settled(page, "after approval");
    await page.screenshot({ path: `${out}/rehearsal-1b-approved.png` });
  } else log("no approval requested on the first run");

  // Staged signal
  await page.click("text=Demo tools");
  await page.click("text=Simulate signal");
  await page.waitForSelector("text=New signal", { timeout: 20000 });
  log("staged signal visible, DEMO badge: " + ((await body(page)).includes("DEMO") ? "yes" : "NO"));
  await page.waitForFunction(() => /Working/.test(document.querySelector("header [role=status]")?.textContent ?? ""), undefined, { timeout: 30000 }).catch(() => log("(never saw Working; run may have been quick)"));
  await settled(page, "replan run");
  await page.keyboard.press("Escape");
  await page.screenshot({ path: `${out}/rehearsal-2-replan.png` });
  log("replan panel: " + ((await body(page)).includes("What changed") ? "shown" : "not shown"));

  // Memory
  const input = page.locator("#chat");
  await input.fill("Don't approach executives yet. Remember that for similar accounts.");
  await input.press("Enter");
  await page.waitForSelector("text=Remember this for", { timeout: 120000 });
  await page.screenshot({ path: `${out}/rehearsal-3a-scope.png` });
  await page.click("text=Future similar accounts");
  await page.waitForTimeout(3000);
  await settled(page, "after preference");
  log("preference saved");

  // Mission 2 for another company
  await page.goto(base + "/", { waitUntil: "networkidle" });
  await page.fill("#company", process.env.COMPANY2 ?? "Notion");
  await page.click("text=Start mission");
  await page.waitForURL(/\/missions\//);
  await page.waitForSelector("text=Applying your preference", { timeout: 20000 });
  log("second mission shows: Applying your preference");
  await settled(page, "second mission");
  await page.screenshot({ path: `${out}/rehearsal-4-second.png` });
  log("DONE");
} catch (e) {
  log("FAILED: " + (e as Error).message.split("\n")[0]);
  await page.screenshot({ path: `${out}/rehearsal-failure.png` });
  process.exitCode = 1;
} finally {
  await browser.close();
}
