import Database from "better-sqlite3";

const base = process.env.BASE ?? "http://localhost:3100";
const real = new Database("data/loki.db", { readonly: true }).prepare("select products_text, icp_text, playbook_text from seller_profile").get() as Record<string, string>;
const db = new Database("data/smoke.db", { readonly: true });
const json = async (path: string, init?: RequestInit) => (await fetch(base + path, { ...init, headers: { "content-type": "application/json" } })).json() as Promise<any>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const words = (t: string) => t.trim().split(/\s+/).length;

async function settle(id: string) {
  let calm = 0;
  for (let waited = 0; waited < 420 && calm < 3; waited += 3) {
    await sleep(3000);
    calm = (await json(`/api/missions/${id}`)).mission.status === "working" ? 0 : calm + 1;
  }
}
const events = (id: string, type: string, after = 0) => (db.prepare("select seq, payload from event where mission_id=? and type=? and seq>? order by seq").all(id, type, after) as { seq: number; payload: string }[]).map((e) => ({ seq: e.seq, ...JSON.parse(e.payload) }));
const lastSeq = (id: string) => (db.prepare("select max(seq) s from event where mission_id=?").get(id) as { s: number }).s;
function show(label: string, id: string, after: number) {
  console.log(`\n--- ${label}`);
  for (const m of events(id, "agent.message", after)) console.log(`[${words(m.text)} words]\n${m.text}`);
  console.log("tools:", (db.prepare("select tool,status from action where mission_id=? and created_at>(select created_at from event where seq=?) order by created_at").all(id, after || 1) as any[]).map((a) => `${a.tool}:${a.status}`).join(", "));
}

await json("/api/profile", { method: "PUT", body: JSON.stringify(real) });
const a = await json("/api/missions", { method: "POST", body: JSON.stringify({ company: "superset.com" }) });
console.log("mission domain set at creation:", a.domain);
await settle(a.id);
show("1. superset.com first run", a.id, 0);

let mark = lastSeq(a.id);
await json(`/api/missions/${a.id}/messages`, { method: "POST", body: JSON.stringify({ text: "Is this a good fit? Should I pursue it?" }) });
await settle(a.id);
show("2. 'Is this a good fit? Should I pursue it?'", a.id, mark);

mark = lastSeq(a.id);
await json(`/api/missions/${a.id}/messages`, { method: "POST", body: JSON.stringify({ text: "I want to go after Domino's Pizza instead." }) });
await settle(a.id);
show("3. 'I want to go after Domino's Pizza instead.'", a.id, mark);
const suggestion = events(a.id, "mission.suggested", mark)[0];
console.log("suggested a new mission:", suggestion ? `${suggestion.company} (${suggestion.domain})` : "NO");
console.log("people in superset mission now:", (db.prepare("select name from stakeholder where mission_id=?").all(a.id) as any[]).map((p) => p.name).join(", "));
console.log("open tasks left in superset mission:", (db.prepare("select count(*) c from human_task where mission_id=? and status='open'").get(a.id) as any).c);

if (suggestion) {
  const b = await json("/api/missions", { method: "POST", body: JSON.stringify({ company: suggestion.company, domain: suggestion.domain ?? undefined }) });
  console.log("\nnew mission:", b.company, "| domain:", b.domain);
  await settle(b.id);
  show("4. Domino's Pizza mission", b.id, 0);
  console.log("people:", (db.prepare("select name, confidence, priority from stakeholder where mission_id=? order by priority").all(b.id) as any[]).map((p) => `${p.name} (${p.confidence}, p${p.priority})`).join("; "));
  console.log("email lookups:", (db.prepare("select json_extract(result,'$.summary') s from action where mission_id=? and tool='find_work_email'").all(b.id) as any[]).map((r) => r.s).join(" | ") || "none");
}
