/* Seeds a fictional mission into the smoke database so the UI can be built and screenshotted without provider calls.
   Usage: LOKI_DB_PATH=data/smoke.db npx tsx scripts/seed-demo.ts 1|2|approval [missionId] */
import { appendEvent } from "../src/store/events";
import { createMission, getMission, insertPlan, updateMission } from "../src/store/missions";
import { setRelationshipStatus, upsertStakeholder } from "../src/store/people";
import { createHumanTask } from "../src/store/work";
import { stagedSignal } from "../src/demo/fixtures";
import { applyPlanOps, ensureCloseStep } from "../src/agent/path";
import { saveBrief } from "../src/store/steps";
import type { Stakeholder } from "../src/types";

process.env.LOKI_DB_PATH ??= "data/smoke.db";
const phase = process.argv[2] ?? "1";
const given = process.argv[3];
const m = given ? getMission(given)! : createMission({ company: "Northwind Labs", goal: "Break into Northwind Labs" });
// A demo logo as an inline image, so the demo needs no network: a purple tile with a cut-out "N".
if (!given) updateMission(m.id, { logo_url: `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#5752CA"/><path d="M20 46V18h6l12 18V18h6v28h-6L26 28v18z" fill="#fff"/></svg>')}` });
const ev = (t: string, p: Record<string, unknown>, demo = false) => appendEvent(m.id, t, p, { isDemo: demo });
// Demo photos are inline images so the demo needs no network: a face-like avatar in a colour, and one link that will not load.
const avatar = (bg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="${bg}"/><circle cx="40" cy="31" r="14" fill="#f4d9c4"/><path d="M12 80c2-20 14-28 28-28s26 8 28 28z" fill="#2c3a37"/></svg>`)}`;
const PHOTOS: Record<string, string> = { "Priya Nair": avatar("#cdeee5"), "Marcus Webb": avatar("#f3e3c0"), "Dana Kim": "https://crustdata-media.invalid/person/missing.jpg" };
const person = (name: string, title: string, role: string, priority: number, conf: "low" | "medium" | "high", claim: string, missing = false): Stakeholder =>
  upsertStakeholder({ mission_id: m.id, name, title, role_hypothesis: role, evidence: [{ claim, source_url: "https://example.com/source" }], confidence: conf, relationship_status: "identified", is_missing_role: missing, priority, profile_url: null, rationale: claim, photo_url: PHOTOS[name] ?? null });
const tool = (id: string, name: string, why: string, status: string, summary: string, sources?: { title: string; url: string }[]) => {
  ev("tool.call", { actionId: id, tool: name, why });
  ev("tool.result", { actionId: id, tool: name, status, summary, sources });
};

if (phase === "1" || phase === "approval" || phase === "linkedin" || phase === "weak" || phase === "path") {
  ev("run.started", { kind: "start" });
  tool("a1", "web_search", "Look for engineering initiatives and pain around build speed.", "executed", "5 results", [
    { title: "How Northwind rebuilt its CI platform", url: "https://example.com/ci" },
    { title: "Northwind engineering blog: developer experience", url: "https://example.com/devex" },
  ]);
  tool("a2", "find_people", "Find platform and DevEx people closest to the pain.", "executed", "Found 9 people via Crustdata");
  const people = [
    person("Priya Nair", "Staff Engineer, Developer Experience", "potential_champion", 1, "medium", "Leads the build-speed working group."),
    person("Marcus Webb", "Director of Platform Engineering", "technical_evaluator", 2, "medium", "Owns CI and release tooling."),
    person("Elena Rossi", "Senior Engineer, Code Review Tools", "business_user", 3, "low", "Maintains the internal review bot."),
    person("Dana Kim", "VP Engineering", "economic_buyer", 4, "low", "Runs the org that owns the platform budget."),
    person("Tomas Berg", "Chief Technology Officer", "executive_sponsor", 5, "low", "Executive sponsor of the developer productivity program."),
  ];
  for (const p of people) ev("stakeholder.updated", { stakeholder: p });
  const ghost = person("Not found yet", null as unknown as string, "security_reviewer", 3, "low", "A security reviewer usually signs off on CI tooling.", true);
  ev("stakeholder.updated", { stakeholder: ghost });
  for (const [i, p] of people.entries()) void i, void p;
  const plan = insertPlan({ mission_id: m.id, headline: "Open with Priya, bring in Marcus, hold executives", steps: [{ text: "Email Priya about build speed", status: "next" }, { text: "Ask Priya to introduce Marcus", status: "queued" }, { text: "Find the security reviewer", status: "queued" }, { text: "Executives wait for a champion", status: "held" }], reason: "First plan from public evidence.", trigger_event_id: null });
  ev("plan.updated", { plan });
  ev("agent.message", { text: "I found five people who matter for developer productivity at Northwind Labs. Priya Nair looks closest to the pain. These are hypotheses from titles and public posts, not confirmed roles." });
  // In the path phase the play is what waits for the seller; no separate task or approval clutters it.
  const task = phase === "path" ? null : createHumanTask({ mission_id: m.id, person: "Priya Nair", action: "Comment on her post about build times", why: "She posted about slow builds this week. A comment from you is a warm first touch.", url: "https://example.com/post", suggested_copy: "Great breakdown. We saw the same thing when cache misses crossed 30 percent. Curious how you are measuring it." });
  if (task) ev("task.created", { task });
  if (phase === "weak") {
    ev("fit.assessed", { verdict: "weak", reasons: ["A startup studio with no sales team", "Only two people found, none in sales"], alternative: "Its portfolio companies, which are more likely to have sales teams", overridden: false });
    updateMission(m.id, { status: "awaiting_seller" });
    ev("run.ended", { state: "awaiting_seller" });
  } else if (phase === "path") {
    ensureCloseStep(m.id);
    ev("fit.assessed", { verdict: "strong", reasons: ["About 600 engineers and revenue that depends on build throughput"], alternative: null, overridden: false });
    const brief = saveBrief(m.id, "A platform-heavy engineering org with a stalled build-speed effort", [
      { label: "Why they fit", text: "About 600 engineers, 12 repos on one monorepo, and a public working group on build speed: the three markers in your ICP.", basis: "known", sources: [{ title: "engineering blog", url: "https://example.com/devex" }] },
      { label: "What changed", text: "Oct 21: announced a new platform team. Oct 23: Marcus said the CI budget is frozen this quarter.", basis: "known" },
      { label: "How buying likely works", text: "Platform owns the problem, the VP signs, security review can stall it. No security reviewer found yet.", basis: "inferred" },
      { label: "Least sure about", text: "Whether the freeze is budget or timing. Priya sits next to the decision and would know.", basis: "unknown" },
    ]);
    ev("brief.updated", { brief });
    ev("signal.demo", stagedSignal("Northwind Labs", "Marcus Webb") as unknown as Record<string, unknown>, true);
    ev("timeline.outcome", { kind: "setback", title: "Marcus: budget frozen", detail: "He said CI spend is on hold until next quarter.", person: "Marcus Webb" });
    const day = 86_400_000;
    const at = (d: number) => new Date(Date.now() + d * day).toISOString().slice(0, 10);
    // The whole plan, laid out on the first run: a cadence for each person worked, and the seller's own tasks.
    applyPlanOps(m.id, [
      { op: "add_cadence", angle: "Priya owns build speed and has a review on Thursday. Open with a LinkedIn request, then give her numbers she can use in the room, and ask nothing big until she replies.", summary: "Four short emails over three weeks. It stops if she replies.", person: "Priya Nair", start: at(2), why: "She is closest to the pain, and the LinkedIn note opens the door.", touches: [
        { day: 0, channel: "linkedin", body: "" },
        { day: 3, channel: "email", subject: "Cache hit rates at teams like yours", body: "Hi Priya,\n\nFollowing my LinkedIn request: we put together a short comparison of cache hit rates across platform teams of your size, and the gap between the best and the median is bigger than I expected.\n\nWorth sharing with the build-speed working group?\n\nBest,\nAlex", ask: "Whether the comparison is useful" },
        { day: 6, channel: "email", subject: "For the build-speed review", body: "Hi Priya,\n\nOne thought ahead of Thursday's review: the numbers on how much CI time comes from cold caches, in case they are useful in the room.\n\nHappy to send them over.\n\nBest,\nAlex" },
        { day: 11, channel: "email", subject: "A platform team that cut CI time", body: "Hi Priya,\n\nA short example: a platform team about your size cut CI time by a third without changing how engineers work. I wrote up what they did in one page.\n\nWant it?\n\nBest,\nAlex" },
        { day: 16, channel: "email", subject: "Closing the loop", body: "Hi Priya,\n\nI will stop here so I do not crowd your inbox. If build speed becomes a priority this quarter, the comparison is yours for the asking.\n\nBest,\nAlex" },
      ] },
      { op: "add_task", summary: "Two emails to keep him warm until his budget freeze lifts.", title: "Get a warm introduction to the security reviewer", owner: "seller", due: at(4), done_when: "Dana agrees or declines.", prep: "Dana Kim knows the security team. Ask her for two lines: who reviews CI tooling and whether she would introduce you. If she cannot, I will cold-email the reviewer in week three.", why: "A warm path beats a cold cadence.", person: "Dana Kim" },
      { op: "add_task", summary: "Ask Dana Kim for a two-line intro to the security reviewer.", title: "Agree an evaluation with Marcus", kind: "meeting", condition: "Priya becomes a champion", done_when: "A scoped evaluation is agreed.", why: "The step that turns interest into a real evaluation.", person: "Marcus Webb" },
    ]);
    // Never two people on the same day: the plan refuses a clash, so try the next day until Marcus's cadence fits.
    for (let offset = 1; offset < 10; offset++) {
      const [r] = applyPlanOps(m.id, [{ op: "add_cadence", angle: "Marcus likes the idea but his budget is frozen. Ask for no money now; offer a benchmark he can use to make his case next quarter, and wait.", summary: "Once Priya is on board, agree a small trial with Marcus.", person: "Marcus Webb", start: at(offset), why: "He owns CI. His budget freeze is about timing, not interest.", touches: [
        { day: 0, channel: "email", subject: "A benchmark for next quarter", body: "Hi Marcus,\n\nI am not asking for budget now. Only whether a benchmark of your CI against similar teams would help your case for next quarter.\n\nA yes or no is plenty.\n\nBest,\nAlex", ask: "A yes or no on the benchmark" },
        { day: 5, channel: "email", subject: "The benchmark is ready", body: "Hi Marcus,\n\nThe benchmark is ready whenever the freeze lifts. No rush on your side.\n\nBest,\nAlex" },
      ] }]);
      if (r.ok) break;
    }
    applyPlanOps(m.id, [{ op: "add_task", summary: "Watch for a new platform role. It would reopen the budget talk.", title: "Re-open the CI budget conversation", kind: "watch", due: at(14), done_when: "A platform role is posted, or the freeze lifts.", why: "A new platform role would reopen it.", ask_seller: true }]);
    updateMission(m.id, { status: "awaiting_seller" });
    ev("run.ended", { state: "awaiting_seller" });
  } else if (phase === "linkedin") {
    ev("approval.requested", { interruptId: "seed-linkedin-1", kind: "approval", actionId: "a8", tool: "send_message", summary: "LinkedIn to Priya Nair", reason: "First message to this person needs your approval.", draft: { recipient_name: "Priya Nair", recipient_title: "Staff Engineer, Developer Experience", recipient_email: null, channel: "linkedin", subject: "", body: "Hi Priya, I read your note on slow builds. We help platform teams cut CI time without changing workflows. Would be glad to connect.", linkedin: { touch: "connect_followup", followup: "Thanks for connecting. A short comparison of cache hit rates might be useful. Want me to send it?" } } });
    updateMission(m.id, { status: "awaiting_seller" });
    ev("run.ended", { state: "awaiting_seller" });
  } else if (phase === "approval") {
    ev("approval.requested", { interruptId: "seed-approval-1", kind: "approval", actionId: "a9", tool: "send_message", summary: "Email to Priya Nair", reason: "First message to this person needs your approval.", draft: { recipient_name: "Priya Nair", recipient_title: "Staff Engineer, Developer Experience", channel: "email", subject: "Your build-speed working group", body: "Hi Priya,\n\nI read your note on build times. We help platform teams cut CI time without changing how engineers work. Would a short comparison of cache hit rates be useful?\n\nBest," } });
    updateMission(m.id, { status: "awaiting_seller" });
    ev("run.ended", { state: "awaiting_seller" });
  } else {
    ev("run.ended", { state: "awaiting_signal" });
    updateMission(m.id, { status: "awaiting_signal" });
  }
}

if (phase === "2") {
  const sig = stagedSignal("Northwind Labs", "Elena Rossi");
  const e = ev("signal.demo", sig as unknown as Record<string, unknown>, true);
  ev("run.started", { kind: "heartbeat" });
  tool("b1", "web_search", "Check Elena's current role before acting on the staged signal.", "executed", "3 results", [{ title: "Elena Rossi on code review at scale", url: "https://example.com/elena" }]);
  const moved = person("Elena Rossi", "Senior Engineer, Code Review Tools", "potential_champion", 1, "medium", "Spoke about the cost of slow builds and owns the review tooling.");
  ev("stakeholder.updated", { stakeholder: moved });
  const plan = insertPlan({ mission_id: m.id, headline: "Engage Elena first, then Priya", steps: [{ text: "Email Elena about review latency", status: "next" }, { text: "Keep Priya warm with the LinkedIn comment", status: "queued" }, { text: "Ask Elena who owns security review", status: "queued" }, { text: "Executives still wait", status: "held" }], reason: "Elena's staged signal makes her the closest person to the pain, and her role was verified. The signal is staged, so the email cites her public talks, not the signal.", trigger_event_id: e.seq });
  ev("plan.updated", { plan });
  ev("agent.message", { text: "Elena Rossi moved to priority 1. The staged signal adds topical fit, but I am not citing it externally. I drafted nothing yet because your playbook asks you to approve first emails." });
  ev("run.ended", { state: "awaiting_seller" });
}
console.log(m.id);
