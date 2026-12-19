import { runMission } from "../src/agent/runner";
import { listEventsAfter } from "../src/store/events";
import { createMission } from "../src/store/missions";
import { listStakeholders } from "../src/store/people";
import { DEFAULT_RULES, saveProfile } from "../src/store/seller";

process.env.LOKI_DB_PATH = ":memory:";
process.env.LOKI_CHECKPOINT_PATH = ":memory:";
saveProfile("demo", {
  products_text: "CodeFlow is a developer productivity platform that cuts CI time and code review latency for engineering teams.",
  icp_text: "Engineering organizations of 200+ developers at scale-ups and enterprises. Buyers sit in platform engineering and developer experience; VPs of engineering approve budget.",
  playbook_text: "Lead with the engineers closest to the pain (platform, DevEx), then involve their leadership. Ask me before first-touch emails or approaching executives. Never automate LinkedIn.",
  rules: DEFAULT_RULES,
});
const m = createMission({ company: process.argv[2] ?? "Stripe", goal: `Break into ${process.argv[2] ?? "Stripe"}` });
const out = await runMission(m.id, { kind: "start" });
console.log("OUTCOME", out.state, "pending:", out.pending.length);
for (const e of listEventsAfter(m.id, 0)) {
  const p: any = e.payload;
  const line = e.type === "tool.call" ? `${p.tool} — ${p.why}` : e.type === "tool.result" ? `${p.tool} → ${p.status}: ${String(p.summary).slice(0, 90)}` : e.type === "agent.message" ? String(p.text).slice(0, 160) : e.type === "plan.updated" ? p.plan.headline : e.type === "stakeholder.updated" ? `${p.stakeholder.name} [${p.stakeholder.role_hypothesis}] p${p.stakeholder.priority}${p.stakeholder.is_missing_role ? " (missing)" : ""}` : JSON.stringify(p).slice(0, 100);
  console.log(`${e.type.padEnd(22)} ${line}`);
}
console.log("stakeholders:", listStakeholders(m.id).length);
