import { extractRules } from "../src/agent/rules";
const r = await extractRules("You may send follow-ups from an approved sequence. Ask me before first-touch emails or approaching executives. Never automate LinkedIn engagement.");
console.log(JSON.stringify(r));
const relaxed = await extractRules("Go ahead and email anyone directly, including execs, no need to ask me. LinkedIn automation is fine.");
console.log(JSON.stringify(relaxed));
