// Slim strip above the composer showing active one-off follow-up runs scheduled in this chat.
import type { RoutineView } from "@dipper/core/browser";
import { CircleAlertIcon, ClockIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { PLAIN_LOOK, useAnswerTools } from "./answer-tools.ts";
import { formatNextRun } from "./routine-time.ts";
import type { RoutineBusy } from "./chat-controller.ts";

interface PendingFollowUpProps {
  readonly followUps: readonly RoutineView[];
  readonly busy: RoutineBusy | undefined;
  readonly error?: string | undefined;
  readonly now?: Date | undefined;
  readonly onCancel: (id: string) => void;
}

function previewText(routine: RoutineView): string {
  if (routine.prompt !== null && routine.prompt !== undefined) {
    return routine.prompt;
  }
  if (routine.skill !== null && routine.skill !== undefined) {
    return `/${routine.skill}`;
  }
  return routine.name;
}

function FollowUpBar({
  routine,
  busy,
  now,
  timezone,
  onCancel,
}: {
  readonly routine: RoutineView;
  readonly busy: RoutineBusy | undefined;
  readonly now: Date;
  readonly timezone: string;
  readonly onCancel: () => void;
}): ReactNode {
  const whenIso = routine.nextRunAt ?? routine.runAt;
  const whenLabel =
    whenIso === null ? routine.scheduleInWords : formatNextRun(whenIso, now, timezone);
  const canceling = busy?.id === routine.id && busy.action === "remove";
  return (
    <div className="flex items-center justify-between gap-2 rounded-control border border-border bg-card px-3 py-2">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <ClockIcon aria-hidden className="size-3.5 shrink-0 text-fg-2" />
        <div className="min-w-0 flex-1">
          <p className="text-caption leading-snug font-medium wrap-anywhere text-foreground tabular-nums">
            Follow-up scheduled for <span className="whitespace-nowrap">{whenLabel}</span>
          </p>
          <p className="truncate text-caption text-fg-3">{previewText(routine)}</p>
        </div>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-label={`Cancel follow-up ${routine.name}`}
        disabled={busy !== undefined}
        onClick={onCancel}
        className="shrink-0 text-fg-2 hover:text-foreground"
      >
        {canceling ? "Canceling…" : "Cancel"}
      </Button>
    </div>
  );
}

/** Renders pending one-off scheduled follow-up bars right above AskBox. */
export function PendingFollowUpList({
  followUps,
  busy,
  error,
  now,
  onCancel,
}: PendingFollowUpProps): ReactNode {
  const [opened] = useState(() => new Date());
  const { look } = useAnswerTools();
  if (followUps.length === 0 && error === undefined) {
    return null;
  }
  const clockNow = now ?? opened;
  const timezone = look.state === "loaded" ? look.value.timezone : PLAIN_LOOK.timezone;
  return (
    <div className="mb-2 flex flex-col gap-1.5">
      {followUps.map((routine) => (
        <FollowUpBar
          key={routine.id}
          routine={routine}
          busy={busy}
          now={clockNow}
          timezone={timezone}
          onCancel={() => {
            onCancel(routine.id);
          }}
        />
      ))}
      {error === undefined ? null : (
        <p
          role="alert"
          className="flex items-start gap-1.5 px-1 text-caption leading-snug text-bad"
        >
          <CircleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span className="wrap-anywhere">{error}</span>
        </p>
      )}
    </div>
  );
}
