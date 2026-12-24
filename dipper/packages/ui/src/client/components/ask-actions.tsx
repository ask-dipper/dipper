// What a reader can ask about a selected bar or line point (concept/chat.md#ask-about-a-bar-or-a-line-point).
// The words come from what the chart already knows of the selection, with no AI model call. Each
// one opens a draft in chat to edit; nothing is sent.
import type { BarSelection } from "@dipper/agent/browser";
import { ChartPieIcon, LightbulbIcon, MessageCircleIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import type { AskAboutSelection } from "../page-chat.ts";

interface Action {
  readonly label: string;
  readonly Icon: LucideIcon;
  /** The question to draft. An open question leaves the ask box to the person. */
  readonly question?: string;
}

/** What to hold the value against: its comparison, the dates around it, or the chart's other bars. */
function explain({ point, displayed, bucket }: BarSelection): string {
  if ((point ?? displayed)?.comparison !== undefined) {
    return "What explains the difference between this value and its comparison period?";
  }
  return bucket === undefined
    ? "What explains this value, next to the others in this chart?"
    : "What explains this value, next to the dates around it?";
}

function actionsFor(selection: BarSelection): Action[] {
  return [
    { label: "Explain this", Icon: LightbulbIcon, question: explain(selection) },
    // A derived dataset's rows are already worked out, so there may be no dimension to split by.
    ...(selection.derivedPeriod === undefined
      ? [
          {
            label: "Break this down",
            Icon: ChartPieIcon,
            question: "Break this value down by the dimensions that say the most about it.",
          },
        ]
      : []),
    { label: "Ask a question", Icon: MessageCircleIcon },
  ];
}

interface AskActionsProps {
  readonly selection: BarSelection;
  readonly choose: AskAboutSelection;
}

export function AskActions({ selection, choose }: AskActionsProps): ReactNode {
  return (
    <div className="flex flex-col">
      {actionsFor(selection).map(({ label, Icon, question }) => (
        <Button
          key={label}
          type="button"
          variant="ghost"
          size="sm"
          className="w-full justify-start"
          onClick={() => {
            choose(selection, question);
          }}
        >
          <Icon aria-hidden className="size-4" />
          {label}
        </Button>
      ))}
    </div>
  );
}
