import { emailMatchesDomain, sameDomain } from "@/lib/company";
import { enrichWorkEmail } from "@/providers/fullenrich";
import { appendEvent } from "@/store/events";
import { getMission } from "@/store/missions";
import { getStakeholder, setStakeholderEmail } from "@/store/people";
import type { Stakeholder } from "@/types";

export interface EnrichDeps {
  enrichWorkEmail: typeof enrichWorkEmail;
}

export type EnrichResult = {
  status: "found" | "not_found" | "mismatch" | "already_known";
  stakeholder: Stakeholder;
  rejectedDomain?: string;
};

/** Looks up a stakeholder's work email once, from their LinkedIn profile. A found email or a recorded miss is never paid for twice. */
export async function enrichStakeholderEmail(stakeholderId: string, deps: EnrichDeps = { enrichWorkEmail }): Promise<EnrichResult> {
  const person = getStakeholder(stakeholderId);
  if (!person || person.is_missing_role) throw new Error("There is no person to look up.");
  if (person.email) return { status: "already_known", stakeholder: person };
  if (person.email_status === "NOT_FOUND") return { status: "not_found", stakeholder: person };
  if (person.email_status === "DOMAIN_MISMATCH") return { status: "mismatch", stakeholder: person };
  if (!person.profile_url) {
    throw new Error(`There is no LinkedIn profile for ${person.name} yet. Find it first: a name and company alone often match the wrong person.`);
  }
  const mission = getMission(person.mission_id);
  const found = await deps.enrichWorkEmail({ linkedinUrl: person.profile_url });

  // FullEnrich can still return an address outside the target's domain. Never keep one.
  if (found && mission?.domain && !emailMatchesDomain(found.email, mission.domain)) {
    const rejected = setStakeholderEmail(person.id, null, "DOMAIN_MISMATCH");
    appendEvent(person.mission_id, "stakeholder.updated", { stakeholder: rejected });
    return { status: "mismatch", stakeholder: rejected, rejectedDomain: found.email.split("@")[1] };
  }

  // The address can be right for the account yet stale: FullEnrich's own profile may say the person has since moved.
  const current = found?.currentCompany;
  const moved = !!(found && mission?.domain && current?.domain && !sameDomain(current.domain, mission.domain));
  const note = moved ? `Their latest profile says ${person.name} now works at ${current!.name ?? current!.domain}${current!.name && current!.domain ? ` (${current!.domain})` : ""}, so this address may be out of date.` : null;

  const updated = found ? setStakeholderEmail(person.id, found.email, found.status, note) : setStakeholderEmail(person.id, null, "NOT_FOUND");
  appendEvent(person.mission_id, "stakeholder.updated", { stakeholder: updated });
  return { status: found ? "found" : "not_found", stakeholder: updated };
}
