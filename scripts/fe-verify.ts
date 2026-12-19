import { enrichWorkEmail } from "../src/providers/fullenrich";
import { sameDomain } from "../src/lib/company";

const mask = (e: string) => e.replace(/^(.{2}).*(@.*)$/, "$1***$2");
const cases: [string, string, string][] = [
  ["Chris Boylan (target Ketch)", "https://www.linkedin.com/in/christophereboylan", "ketch.com"],
  ["Kellie J. (target Domino's)", "https://www.linkedin.com/in/kellie-j-bb640746", "dominos.com"],
  ["Peter Ferrante (target FusionAIrre)", "https://www.linkedin.com/in/peteraferrante", "fusionairre.ai"],
];
for (const [label, linkedinUrl, target] of cases) {
  const out = await enrichWorkEmail({ linkedinUrl });
  const moved = out?.currentCompany?.domain ? !sameDomain(out.currentCompany.domain, target) : false;
  console.log(`${label}\n  email: ${out ? `${mask(out.email)} [${out.status}]` : "none"}\n  FullEnrich says they work at: ${out?.currentCompany ? `${out.currentCompany.name} (${out.currentCompany.domain})` : "unknown"}\n  Loki would warn they moved: ${moved ? "YES" : "no"}`);
}
