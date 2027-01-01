// Compact header strip for recurring routine conversations: slim title on row 1, schedule and
// next run plus Run now and Pause/Resume controls on row 2.
import type { RoutineView } from "@dipper/core/browser";
import { CircleAlertIcon, PauseIcon, PlayIcon, RepeatIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { StatusChip } from "../components/status-chip.tsx";
import { PLAIN_LOOK, useAnswerTools } from "./answer-tools.ts";
import { formatNextRun } from "./routine-time.ts";
import type { RoutineController } from "./chat-controller.ts";
import { RoutineOwner, type RoutineOwnerApi } from "./routine-owner.tsx";

interface RoutineProps {
  readonly api: RoutineOwnerApi;
  readonly routine: RoutineView;
  readonly controller: RoutineController;
}

function PauseResumeButton({ routine, controller }: Omit<RoutineProps, "api">): ReactNode {
  const paused = routine.state === "paused";
  const label = paused ? "Resume routine" : "Pause routine";
  return (
    <Button
      type="button"
      variant="ghost"
      size={paused ? "xs" : "icon-xs"}
      aria-label={label}
      title={label}
      disabled={controller.busy !== undefined}
      onClick={() => {
        if (paused) {
          controller.resume(routine.id);
        } else {
          controller.pause(routine.id);
        }
      }}
      className="text-fg-2"
    >
      {paused ? "Resume" : <PauseIcon />}
    </Button>
  );
}

function RoutineControls({
  api,
  routine,
  controller,
  running,
}: RoutineProps & { readonly running: boolean }): ReactNode {
  const { busy } = controller;
  const pending = busy?.id === routine.id ? busy : undefined;
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label="Run routine now"
        title={pending?.action === "run" ? "Starting run…" : "Run now"}
        disabled={busy !== undefined || running}
        onClick={() => {
          controller.runNow(routine.id);
        }}
        className="text-fg-2"
      >
        <PlayIcon />
      </Button>
      <RoutineOwner api={api} routine={routine} controller={controller} />
      <PauseResumeButton routine={routine} controller={controller} />
    </div>
  );
}

function RoutineSubtitle({
  routine,
  now,
  timezone,
}: {
  readonly routine: RoutineView;
  readonly now: Date;
  readonly timezone: string;
}): ReactNode {
  const nextLabel =
    routine.state !== "paused" && routine.nextRunAt !== null
      ? formatNextRun(routine.nextRunAt, now, timezone)
      : undefined;
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1 text-caption tabular-nums">
      <span className="max-w-full shrink-0 truncate font-medium text-fg-2">
        {routine.scheduleInWords}
      </span>
      {nextLabel === undefined ? null : (
        <span className="hidden min-w-0 truncate text-fg-3 @[21rem]/routine-bar:inline">
          · Next {nextLabel}
        </span>
      )}
    </div>
  );
}

function RoutineNotices({
  pausedReason,
  error,
}: {
  readonly pausedReason: string | undefined;
  readonly error: string | undefined;
}): ReactNode {
  return (
    <>
      {pausedReason === undefined ? null : (
        <p className="mt-1 flex items-start gap-1.5 text-caption leading-snug text-warning">
          <CircleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span className="wrap-anywhere">{pausedReason}</span>
        </p>
      )}
      {error === undefined ? null : (
        <p
          role="alert"
          className="mt-1 flex items-start gap-1.5 text-caption leading-snug text-bad"
        >
          <CircleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span className="wrap-anywhere">{error}</span>
        </p>
      )}
    </>
  );
}

/** Slim two-row header strip anchored beneath ChatHeader when viewing a recurring routine. */
function RoutineHeader({
  api,
  routine,
  controller,
  running,
  now,
}: RoutineProps & {
  readonly running: boolean;
  readonly now?: Date | undefined;
}): ReactNode {
  const [opened] = useState(() => new Date());
  const clockNow = now ?? opened;
  const { look } = useAnswerTools();
  const timezone = look.state === "loaded" ? look.value.timezone : PLAIN_LOOK.timezone;
  const paused = routine.state === "paused";
  const pausedReason =
    paused && routine.pausedReason !== null && routine.pausedReason !== ""
      ? routine.pausedReason
      : undefined;
  return (
    <section
      aria-label={`Routine ${routine.name}`}
      className="@container/routine-bar shrink-0 border-y border-border bg-card px-4 py-2"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <RepeatIcon aria-hidden className="size-3.5 shrink-0 text-fg-3" />
          <span className="min-w-0 flex-1 truncate text-label font-semibold text-foreground">
            {routine.name}
          </span>
        </div>
        {paused ? <StatusChip tone="bg-warning-bg text-warning">Paused</StatusChip> : null}
      </div>
      <div className="mt-0.5 flex items-center justify-between gap-2">
        <RoutineSubtitle routine={routine} now={clockNow} timezone={timezone} />
        <RoutineControls api={api} routine={routine} controller={controller} running={running} />
      </div>
      <RoutineNotices pausedReason={pausedReason} error={controller.error} />
    </section>
  );
}

/** Mount the header and its clock only for a recurring routine's conversation. */
export function ActiveRoutineHeader({
  api,
  routines,
  running,
  now,
}: {
  readonly api: RoutineOwnerApi;
  readonly routines: RoutineController | undefined;
  readonly running: boolean;
  readonly now?: Date | undefined;
}): ReactNode {
  if (routines?.current === undefined) {
    return null;
  }
  return (
    <RoutineHeader
      api={api}
      routine={routines.current}
      controller={routines}
      running={running}
      now={now}
    />
  );
}
