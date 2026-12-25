// What a person can do next with an answer (concept/chat.md#next-steps): a few buttons under the
// newest reply once it has shown a chart, a table, or a number. Each sends fixed words, as a
// starter does, so the chat shows what it can do at the moment it is useful. Which buttons show
// is a rule on the conversation and the person's role, never an AI model's choice.
import { BellIcon, NotebookPenIcon, RepeatIcon, SparklesIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { Row } from "./rows.ts";

export interface NextStep {
  readonly label: string;
  readonly icon: LucideIcon;
  /** The message the button sends. */
  readonly sends: string;
}

const ALERT: NextStep = {
  label: "Alert me",
  icon: BellIcon,
  sends: "Alert me when this changes. Ask me what to watch for.",
};

/** It names no cadence: Dipper asks how often, as for any routine. */
const REPEAT: NextStep = {
  label: "Repeat this…",
  icon: RepeatIcon,
  sends: "Run this again on a schedule. Ask me how often.",
};

const SAVE: NextStep = {
  label: "Save as a skill",
  icon: SparklesIcon,
  sends: "Save this as a skill.",
};

const KEEP: NextStep = {
  label: "Keep as an analysis",
  icon: NotebookPenIcon,
  sends: "Keep this as an analysis I can rerun.",
};

interface For {
  /** Whether the agent is still working on the reply. */
  readonly running: boolean;
  /** Whether the person can save a private skill. */
  readonly writesSkills: boolean;
  /** Whether the person can make an analysis. */
  readonly makesAnalyses: boolean;
}

/**
 * The next steps under the newest reply: none until it has ended with the agent's words, and none
 * unless it showed a chart, a table, or a number since the person last wrote.
 */
export function nextStepsOf(
  rows: readonly Row[],
  { running, writesSkills, makesAnalyses }: For,
): NextStep[] {
  const last = rows.at(-1);
  if (running || last?.kind !== "answer" || last.streaming) {
    return [];
  }
  const asked = rows.findLastIndex(({ kind }) => kind === "person");
  if (!rows.slice(asked + 1).some(({ kind }) => kind === "shown")) {
    return [];
  }
  return [ALERT, REPEAT, ...(makesAnalyses ? [KEEP] : []), ...(writesSkills ? [SAVE] : [])];
}

interface NextStepsProps {
  readonly steps: readonly NextStep[];
  readonly onSend: (text: string) => void;
}

export function NextSteps({ steps, onSend }: NextStepsProps): ReactNode {
  return (
    <div role="group" aria-label="Next steps" className="flex flex-wrap items-center gap-1.5">
      {steps.map(({ label, icon: Icon, sends }) => (
        <button
          key={label}
          type="button"
          title={`Sends “${sends}”`}
          onClick={() => {
            onSend(sends);
          }}
          className="flex h-7 items-center gap-1.5 rounded-full border bg-card px-2.5 text-caption font-medium text-fg-2 transition-[background-color,color,scale] hover:bg-hover hover:text-foreground focus-visible:text-foreground motion-safe:active:scale-[0.97]"
        >
          <Icon aria-hidden="true" className="size-3.5" />
          {label}
        </button>
      ))}
    </div>
  );
}
