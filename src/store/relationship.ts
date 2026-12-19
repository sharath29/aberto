import { appendEvent } from "@/store/events";
import { getStakeholder, setRelationshipStatus } from "@/store/people";
import { RELATIONSHIP_ORDER, type RelationshipStatus } from "@/types";

/** One real step at a time: something that arrives later in the ladder (a reply, a meeting) still passes through the steps before it. */
export function advanceRelationship(stakeholderId: string, target: RelationshipStatus, missionId: string): void {
  let person = getStakeholder(stakeholderId);
  while (person && RELATIONSHIP_ORDER.indexOf(person.relationship_status) < RELATIONSHIP_ORDER.indexOf(target)) {
    const next = RELATIONSHIP_ORDER[RELATIONSHIP_ORDER.indexOf(person.relationship_status) + 1]!;
    try {
      person = setRelationshipStatus(person.id, next);
    } catch {
      return;
    }
    appendEvent(missionId, "stakeholder.updated", { stakeholder: person });
  }
}
