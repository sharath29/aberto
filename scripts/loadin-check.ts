import { chromium } from "playwright";
import { execSync } from "node:child_process";
import fs from "node:fs";

const base = process.env.BASE ?? "http://localhost:3100";
const out = "data/shots";
fs.mkdirSync(out, { recursive: true });
const env = { ...process.env, LOKI_DB_PATH: "data/smoke.db" };
const id = execSync("npx tsx scripts/seed-demo.ts 1", { env }).toString().trim().split("\n").pop()!;

async function run(reduced: boolean) {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: reduced ? "reduce" : "no-preference" })).newPage();
  const label = reduced ? "reduced motion" : "normal motion ";

  // Start page
  await page.goto(base + "/", { waitUntil: "commit" });
  const startSamples: { t: number; h1: number; ringDash: string; nodeScales: number }[] = [];
  const t0 = Date.now();
  for (let i = 0; i < 26; i++) {
    startSamples.push(await page.evaluate(() => {
      const h1 = document.querySelector("h1")?.parentElement as HTMLElement | null;
      const ring = document.querySelector('svg circle[r="250"]') as SVGElement | null;
      const dots = Array.from(document.querySelectorAll('svg circle[stroke-width="1.5"]')) as SVGElement[];
      return { t: 0, h1: h1 ? Number(getComputedStyle(h1).opacity) : -1, ringDash: ring?.getAttribute("stroke-dashoffset") ?? ring?.style.strokeDashoffset ?? "", nodeScales: dots.filter((d) => Number(getComputedStyle(d).opacity) > 0.05).length };
    }).then((v) => ({ ...v, t: Date.now() - t0 })));
    await page.waitForTimeout(100);
  }
  const h1Values = startSamples.map((s) => s.h1).filter((v) => v >= 0);
  console.log(`${label} | START  headline opacity ${h1Values[0]?.toFixed(2)} -> ${h1Values.at(-1)?.toFixed(2)} over ${new Set(h1Values.map((v) => v.toFixed(2))).size} steps | sketch ring drawn in ${new Set(startSamples.map((s) => s.ringDash)).size} steps | nodes visible ${startSamples[0]?.nodeScales} -> ${startSamples.at(-1)?.nodeScales} of 7`);
  if (!reduced) await page.screenshot({ path: `${out}/loadin-start-mid.png` });

  // Mission room
  await page.goto(`${base}/missions/${id}`, { waitUntil: "commit" });
  const t1 = Date.now();
  const frames: { boxes: string[]; opac: number[] }[] = [];
  for (let i = 0; i < 24; i++) {
    await page.waitForTimeout(100);
    frames.push(await page.evaluate(() => {
      const nodes = Array.from(document.querySelectorAll('svg g[role="button"]')) as SVGGElement[];
      return { boxes: nodes.map((g) => { const r = g.getBoundingClientRect(); return `${Math.round(r.x)},${Math.round(r.y)}`; }), opac: nodes.map((g) => Number(getComputedStyle(g).opacity)) };
    }));
    if (!reduced && Date.now() - t1 > 1000 && Date.now() - t1 < 1150) await page.screenshot({ path: `${out}/loadin-room-mid.png` });
  }
  const populated = frames.filter((f) => f.boxes.length > 0);
  const perNode = populated.at(-1)?.boxes.map((_, n) => new Set(populated.filter((f) => f.boxes[n]).map((f) => f.boxes[n])).size) ?? [];
  const firstVisible = populated.find((f) => f.opac.some((o) => o > 0.05));
  const fadingFrames = populated.filter((f) => f.opac.some((o) => o > 0.05 && o < 0.95)).length;
  console.log(`${label} | ROOM   people on the map: ${populated.at(-1)?.boxes.length ?? 0} | positions each passes through: ${perNode.join(",")} | frames with people mid-fade: ${fadingFrames}`);
  await browser.close();
}
await run(false);
await run(true);
