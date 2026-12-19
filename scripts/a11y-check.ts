import { chromium } from "playwright";
const base = process.env.BASE ?? "http://localhost:3100";
const id = process.env.MISSION!;
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
const page = await ctx.newPage();
const errors: string[] = [];
page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text().slice(0, 140)}`));
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message.slice(0, 140)}`));
for (const path of ["/", "/playbook", `/missions/${id}`]) {
  await page.goto(base + path, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  console.log(path.slice(0, 18).padEnd(18), "ok, title:", await page.title());
}
const nodes = await page.locator('svg [role="button"][tabindex="0"]').count();
console.log("focusable map nodes:", nodes);
await page.locator('svg [role="button"][tabindex="0"]').first().focus();
const focused = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
console.log("first node aria-label:", focused);
await page.keyboard.press("Enter");
console.log("detail dialog opens on Enter:", (await page.locator('[role="dialog"]').count()) > 0);
await page.keyboard.press("Escape");
console.log("dialog closes on Escape:", (await page.locator('[role="dialog"]').count()) === 0);
const motion = await page.evaluate(() => getComputedStyle(document.querySelector("button")!).transitionDuration);
console.log("reduced-motion transition duration:", motion);
console.log("console/page errors:", errors.length ? errors : "none");
await browser.close();
