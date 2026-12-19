import { chromium } from "playwright";
import fs from "node:fs";

const base = process.env.BASE ?? "http://localhost:3100";
const out = process.env.OUT ?? "data/shots";
fs.mkdirSync(out, { recursive: true });
const pages = (process.env.PAGES ?? "/,/playbook").split(",");
const sizes = [{ name: "desktop", width: 1440, height: 900 }, { name: "mobile", width: 390, height: 844 }];
const browser = await chromium.launch();
for (const s of sizes) {
  const ctx = await browser.newContext({ viewport: { width: s.width, height: s.height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  for (const p of pages) {
    await page.goto(base + p, { waitUntil: "networkidle" });
    await page.waitForTimeout(900);
    const file = `${out}/${p.replace(/\W+/g, "_") || "root"}-${s.name}.png`;
    await page.screenshot({ path: file, fullPage: false });
    console.log(file);
  }
  await ctx.close();
}
await browser.close();
