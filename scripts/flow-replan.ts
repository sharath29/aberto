import { chromium } from "playwright";
import { execSync } from "node:child_process";
import fs from "node:fs";

const base = process.env.BASE ?? "http://localhost:3100";
const out = process.env.OUT ?? "data/shots";
fs.mkdirSync(out, { recursive: true });
const env = { ...process.env, LOKI_DB_PATH: "data/smoke.db" };
const id = execSync("npx tsx scripts/seed-demo.ts 1", { env }).toString().trim().split("\n").pop()!;
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await page.goto(`${base}/missions/${id}`, { waitUntil: "networkidle" });
await page.waitForTimeout(2200);
await page.screenshot({ path: `${out}/replan-0-before.png` });
execSync(`npx tsx scripts/seed-demo.ts 2 ${id}`, { env });
const t0 = Date.now();
for (const t of [1300, 1900, 2500, 3400, 5000, 9500]) {
  await page.waitForTimeout(Math.max(0, t - (Date.now() - t0)));
  await page.screenshot({ path: `${out}/replan-${t}.png` });
}
await browser.close();
console.log(id);
