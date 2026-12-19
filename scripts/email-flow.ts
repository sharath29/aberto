import { chromium } from "playwright";
import fs from "node:fs";

const base = process.env.BASE ?? "http://localhost:3100";
const out = process.env.OUT ?? "data/shots";
fs.mkdirSync(out, { recursive: true });
const t0 = Date.now();
const log = (m: string) => console.log(`[${String(Math.round((Date.now() - t0) / 1000)).padStart(3)}s] ${m}`);
const settled = async (p: import("playwright").Page) => {
  await p.waitForFunction(() => !/Working/.test(document.querySelector("header [role=status]")?.textContent ?? "Working"), undefined, { timeout: 240000 });
  await p.waitForTimeout(1500);
};
const mask = (e: string) => e.replace(/^(.{2}).*(@.*)$/, "$1***$2");

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
try {
  if (process.env.MISSION) {
    await page.goto(`${base}/missions/${process.env.MISSION}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(2500);
  } else {
  await page.goto(base + "/playbook", { waitUntil: "networkidle" });
  await page.fill("#products_text", "CodeFlow is a developer productivity platform that cuts CI build time and pull request review latency.");
  await page.fill("#icp_text", "Engineering organizations with 200+ developers. Platform engineering and developer experience buy; VPs of engineering approve budget.");
  await page.fill("#playbook_text", "Start with the engineers closest to the pain, then their leadership. Ask me before first-touch emails or executives. Never automate LinkedIn.");
  await page.waitForSelector("text=What Loki will ask you first", { timeout: 30000 });
  await page.click("text=Save playbook");
  await page.waitForSelector("text=Saved");
  await page.goto(base + "/", { waitUntil: "networkidle" });
  await page.fill("#company", process.env.COMPANY ?? "Stripe");
  await page.click("text=Start mission");
  await page.waitForURL(/\/missions\//);
  await settled(page);
  log("research done");
  }

  const nodes = page.locator('svg [role="button"][tabindex="0"]');
  const labels = await nodes.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
  const withEmail = process.env.MISSION ? await page.locator("svg g", { has: page.locator("text=@") }).count() : 0;
  const idx = process.env.MISSION ? labels.findIndex((l) => /Yvette/.test(l)) : labels.findIndex((l) => !/not found yet/.test(l));
  const name = labels[idx].split(",")[0];
  log(`opening ${name}`);
  await nodes.nth(idx).click();
  if (!process.env.MISSION) {
    await page.click("text=Find work email");
    await page.waitForSelector("text=Looking it up", { timeout: 5000 });
    log("lookup started (button shows progress)");
  }
  void withEmail;
  await page.getByText(/Found by FullEnrich|found no email/).first().waitFor({ timeout: 150000 });
  const detail = await page.locator('[role="dialog"]').innerText();
  const email = detail.match(/[\w.+-]+@[\w.-]+\.\w+/)?.[0];
  log(`detail shows: ${email ? mask(email) : "no email"} | ${/Found by FullEnrich, ([^.]+)\./.exec(detail)?.[1] ?? "n/a"}`);
  await page.screenshot({ path: `${out}/email-1-detail.png` });
  await page.keyboard.press("Escape");
  log("feed row: " + ((await page.locator("body").innerText()).includes("Found a work email for") ? "yes" : "NO"));
  log("map badge: " + ((await page.locator("svg text", { hasText: "@" }).count()) > 0 ? "yes" : "NO"));

  if (email) {
    await page.locator("#chat").fill(`Draft the first email to ${name} now so I can approve it.`);
    await page.locator("#chat").press("Enter");
    await page.getByText(`To ${name}`).first().waitFor({ timeout: 240000 });
    const card = await page.locator("aside[aria-label='Needs you']").innerText();
    log("approval card shows the real address: " + (card.includes(email) ? "yes" : "NO"));
    await page.screenshot({ path: `${out}/email-2-approval.png` });
  }
  log("DONE");
} catch (e) {
  log("FAILED: " + (e as Error).message.split("\n")[0]);
  await page.screenshot({ path: `${out}/email-failure.png` });
  process.exitCode = 1;
} finally {
  await browser.close();
}
