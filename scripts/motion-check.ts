import { chromium } from "playwright";
import { execSync } from "node:child_process";

const base = process.env.BASE ?? "http://localhost:3100";
const env = { ...process.env, LOKI_DB_PATH: "data/smoke.db" };
const id = execSync("npx tsx scripts/seed-demo.ts 1", { env }).toString().trim().split("\n").pop()!;

for (const reduced of [false, true]) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: reduced ? "reduce" : "no-preference" });
  const page = await ctx.newPage();
  await page.goto(`${base}/missions/${id}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(2200);
  const positions = async () => page.evaluate(() => Array.from(document.querySelectorAll('svg g[role="button"]')).map((g) => { const r = (g as SVGGElement).getBoundingClientRect(); return `${Math.round(r.x)},${Math.round(r.y)}`; }));
  const before = await positions();
  execSync(`npx tsx scripts/seed-demo.ts 2 ${id}`, { env });
  const samples: string[][] = [];
  let rippleSeen = false;
  let panelOpacities: number[] = [];
  for (let i = 0; i < 36; i++) {
    await page.waitForTimeout(100);
    samples.push(await positions());
    rippleSeen ||= (await page.locator('svg circle[stroke="#9A5C00"]').count()) > 0;
    panelOpacities.push(await page.evaluate(() => { const el = document.querySelector('aside[aria-label="What changed"]'); return el ? Number(getComputedStyle(el).opacity) : -1; }));
  }
  // how many distinct positions did the moving node pass through?
  const moving = before.map((_, node) => new Set(samples.map((s) => s[node])).size);
  const maxSteps = Math.max(...moving);
  const fades = panelOpacities.filter((o) => o > 0 && o < 1).length;
  console.log(`${reduced ? "REDUCED MOTION " : "normal motion  "} | node moved through ${maxSteps} distinct positions (many = smooth spring, 2 = a jump) | ripple ring appeared: ${rippleSeen} | panel faded in over ${fades} frames`);
  await browser.close();
}
