import Database from "better-sqlite3";

const base = process.env.BASE ?? "http://localhost:3100";
const companies = (process.env.COMPANIES ?? "superset.com,Stripe").split(",");
const real = new Database("data/loki.db", { readonly: true }).prepare("select products_text, icp_text, playbook_text from seller_profile").get() as { products_text: string; icp_text: string; playbook_text: string };
const smoke = new Database("data/smoke.db", { readonly: true });
const json = async (path: string, init?: RequestInit) => (await fetch(base + path, { ...init, headers: { "content-type": "application/json" } })).json() as Promise<any>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

await json("/api/profile", { method: "PUT", body: JSON.stringify(real) });
for (const company of companies) {
  const m = await json("/api/missions", { method: "POST", body: JSON.stringify({ company }) });
  let calm = 0;
  for (let waited = 0; waited < 360 && calm < 3; waited += 3) {
    await sleep(3000);
    const status = (await json(`/api/missions/${m.id}`)).mission.status;
    calm = status === "working" ? 0 : calm + 1;
  }
  const events = smoke.prepare("select type, payload from event where mission_id=? order by seq").all(m.id) as { type: string; payload: string }[];
  const pick = (type: string) => events.filter((e) => e.type === type).map((e) => JSON.parse(e.payload));
  const fit = pick("fit.assessed").at(-1);
  const plan = pick("plan.updated").at(-1)?.plan;
  const tools = (smoke.prepare("select tool, status from action where mission_id=? order by created_at").all(m.id) as { tool: string; status: string }[]).map((a) => `${a.tool}:${a.status}`);
  console.log(`\n================ ${company}`);
  console.log("fit:", fit ? `${fit.verdict} | ${fit.reasons.join(" / ")} | instead: ${fit.alternative ?? "-"}` : "NONE");
  console.log("plan:", plan ? `${plan.headline} || ${plan.steps.map((s: any) => `${s.status}:${s.text}`).join(" | ")}` : "NONE");
  console.log("held outreach?:", tools.some((t) => t.startsWith("find_work_email") || t.startsWith("send_message")) ? "no, it spent on lookups/sends" : "yes, none attempted");
  console.log("tools:", tools.join(", "));
  console.log("first message to seller:\n" + (pick("agent.message")[0]?.text ?? "(none)"));
  console.log("failures:", pick("run.failed").map((f) => f.message));
}
