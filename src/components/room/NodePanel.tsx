"use client";

import { AnimatePresence, motion } from "motion/react";
import { X } from "@phosphor-icons/react";
import type { MissionView } from "@/lib/mission-state";
import type { PathNode } from "@/lib/path-model";
import { EASE, useReducedMotionSafe } from "@/lib/motion";
import { openQuestion, splitTaskTitle } from "@/lib/path-model";
import type { MessageContext } from "@/lib/message-context";
import { linkedinKindOf } from "@/lib/touch-kind";
import { ApprovalCard, NewMissionCard, ProposalCard, QuestionCard, ScopeCard, TaskCard, type Resolve, type Send } from "./Recommendations";
import { AddStepPanel, StepPanel, TouchPanel } from "./StepPanel";
import { TellAberto } from "./TellAberto";

/** Whatever is active on the road, opened beside it: the card to decide on, or the details of a step. */
export function NodePanel({ node, adding, view, missionId, onResolve, onSend, onClose, onOpen, disabled, closable = true }: { onOpen?: (key: string) => void; node: PathNode | null; adding: boolean; view: MissionView; missionId: string; onResolve: Resolve; onSend: Send; onClose: () => void; disabled: boolean; closable?: boolean }) {
  const { reduce } = useReducedMotionSafe();
  const ref = node?.ref;
  const step = ref?.type === "step" ? view.steps[ref.id] : undefined;
  const touches = step ? Object.values(view.steps).filter((t) => t.parent_id === step.id).sort((a, b) => (a.touch_no ?? 0) - (b.touch_no ?? 0)) : [];
  const label = adding ? "Add a step" : node?.title ?? "Details";

  let body: React.ReactNode = null;
  let about: MessageContext | null = null;
  if (adding) body = <AddStepPanel missionId={missionId} onClose={onClose} />;
  else if (node && ref) {
    switch (ref.type) {
      case "approval": {
        const p = view.pending[ref.id];
        body = p ? <ApprovalCard p={p} onResolve={onResolve} /> : null;
        about = { kind: "approval", label: String(p?.payload.summary ?? node.title), id: ref.id };
        break;
      }
      case "scope": {
        const p = view.pending[ref.id];
        body = p ? <ScopeCard p={p} onResolve={onResolve} /> : null;
        about = { kind: "other", label: "saving your preference" };
        break;
      }
      case "task": {
        const t = view.tasks[ref.id];
        body = t ? <TaskCard t={t} /> : null;
        about = { kind: "task", label: splitTaskTitle(t?.action ?? node.title).title, id: ref.id };
        break;
      }
      case "question": {
        const q = openQuestion(view);
        body = q ? <QuestionCard question={q.question} suggestion={q.suggestion} context={q.context} onSend={onSend} disabled={disabled} /> : null;
        about = { kind: "question", label: q?.question ?? node.title };
        break;
      }
      case "suggestion": {
        const s = view.suggestions.find((x) => x.company === ref.id);
        body = s ? <NewMissionCard suggestion={s} /> : null;
        about = { kind: "other", label: `a mission for ${ref.id}` };
        break;
      }
      case "step":
        about = { kind: "step", label: step?.person && !step.title.includes(step.person) ? `${step.title} (${step.person})` : node.title, id: ref.id };
        body = (
          <div className="space-y-4">
            {step?.proposal ? <ProposalCard step={step} /> : null}
            {step && step.state === "proposed" && step.kind !== "close" ? null : <StepPanel node={node} step={step} touches={touches} evidence={step?.person ? Object.values(view.stakeholders).find((s) => s.name === step.person)?.evidence : undefined} playApproved={!!view.mission?.play_approved_at} onClose={onClose} onSend={onSend} onOpenTouch={(id) => onOpen?.(`x-${id}`)} />}
          </div>
        );
        break;
      case "touch": {
        const touch = view.steps[ref.id];
        const cadence = touch?.parent_id ? view.steps[touch.parent_id] : undefined;
        about = { kind: "touch", label: `${node.title}${cadence?.person ? ` to ${cadence.person}` : ""}`, id: ref.id };
        body = touch ? <TouchPanel touch={touch} cadence={cadence} total={node.touch?.total ?? 1} playApproved={!!view.mission?.play_approved_at} kind={touch.kind === "linkedin" ? linkedinKindOf(touch, Object.values(view.steps).filter((x) => x.parent_id === touch.parent_id)) : undefined} onOpenSequence={() => cadence && onOpen?.(`s-${cadence.id}`)} /> : null;
        break;
      }
      case "past":
        about = { kind: "other", label: node.title };
        body = <StepPanel node={node} step={undefined} onClose={onClose} onSend={onSend} />;
        break;
      default:
        body = null;
    }
  }

  return (
    <AnimatePresence mode="wait" initial={false}>
      {body ? (
        <motion.div key={adding ? "add" : node?.key} role="region" aria-label={label} initial={reduce ? false : { opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.3, ease: EASE }} className="relative">
          {body}
          {about && !adding ? <div className="mt-4"><TellAberto about={about} onSend={onSend} disabled={disabled} /></div> : null}
          {closable || adding ? <button type="button" onClick={onClose} aria-label={adding ? "Cancel" : "Close details"} className="absolute right-4 top-4 z-10 grid size-8 place-items-center rounded-full text-muted transition-colors duration-300 hover:bg-fg/10 hover:text-fg"><X size={16} weight="light" /></button> : null}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
