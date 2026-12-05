// Compact header strip for recurring routine conversations: slim title on row 1, schedule and
// next run plus Run now, Permissions popover, and Pause/Resume controls on row 2.
import type { RoutineGrant, RoutineView } from "@dipper/core/browser";
import { CircleAlertIcon, PauseIcon, PlayIcon, RepeatIcon, ShieldCheckIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import { StatusChip } from "../components/status-chip.tsx";
import { dayOf } from "../data/when.ts";
import { PLAIN_LOOK, useAnswerTools } from "./answer-tools.ts";
import { formatNextRun } from "./routine-time.ts";
import type { RoutineBusy, RoutineController } from "./chat-controller.ts";

interface RoutineHeaderProps {
  readonly routine: RoutineView;
  readonly busy: RoutineBusy | undefined;
  readonly error: string | undefined;
  readonly running: boolean;
  readonly now?: Date | undefined;
  readonly defaultPermissionsOpen?: boolean | undefined;
  readonly onRunNow: () => void;
  readonly onTogglePause: () => void;
  readonly onRevokeGrant: (grantId: string) => void;
}

function GrantsList({
  grants,
  revokingId,
  now,
  timezone,
  onRevoke,
}: {
  readonly grants: readonly RoutineGrant[];
  readonly revokingId: string | undefined;
  readonly now: Date;
  readonly timezone: string;
  readonly onRevoke: (grantId: string) => void;
}): ReactNode {
  if (grants.length === 0) {
    return (
      <p className="px-3.5 py-4 text-[12.5px] leading-snug text-fg-3">
        No standing permissions yet. Choose “Allow always for this routine” on a confirmation card
        to approve future runs for a target.
      </p>
    );
  }
  return (
    <ul className="max-h-64 divide-y divide-border overflow-y-auto">
      {grants.map((grant) => {
        const revoking = revokingId === grant.id;
        return (
          <li key={grant.id} className="flex items-start justify-between gap-2 px-3.5 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium wrap-anywhere text-foreground">{grant.label}</p>
              <p className="mt-0.5 text-[12px] text-fg-3 tabular-nums">
                {grant.command} · Granted {dayOf(grant.grantedAt, now, timezone)}
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-label={`Revoke ${grant.label}`}
              disabled={revokingId !== undefined}
              onClick={() => {
                onRevoke(grant.id);
              }}
              className="shrink-0 text-fg-2 hover:bg-bad-bg hover:text-destructive"
            >
              {revoking ? "Revoking…" : "Revoke"}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

function PermissionsHeader({ count }: { readonly count: number }): ReactNode {
  const countLabel = count === 0 ? "None" : `${String(count)} active`;
  return (
    <div className="border-b border-border px-3.5 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
          <ShieldCheckIcon aria-hidden className="size-4 text-fg-2" />
          <span>Routine permissions</span>
        </div>
        <span className="text-[12px] text-fg-3 tabular-nums">{countLabel}</span>
      </div>
      <p className="mt-1 text-[12px] leading-snug text-fg-3">
        Saved for this routine only. Every action still runs with your current access.
      </p>
    </div>
  );
}

function PermissionsPopover({
  grants,
  revokingId,
  now,
  timezone,
  defaultOpen,
  onRevoke,
}: {
  readonly grants: readonly RoutineGrant[];
  readonly revokingId: string | undefined;
  readonly now: Date;
  readonly timezone: string;
  readonly defaultOpen?: boolean | undefined;
  readonly onRevoke: (grantId: string) => void;
}): ReactNode {
  const triggerLabel =
    grants.length === 0 ? "Routine permissions" : `Routine permissions (${String(grants.length)})`;
  return (
    <Popover defaultOpen={defaultOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-label={triggerLabel}
          title="Routine permissions"
          className="text-fg-2 tabular-nums"
        >
          <ShieldCheckIcon />
          {grants.length > 0 ? <span>{grants.length}</span> : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={6}
        className="w-[22rem] max-w-[calc(100vw-2rem)] overflow-hidden p-0"
      >
        <PermissionsHeader count={grants.length} />
        <GrantsList
          grants={grants}
          revokingId={revokingId}
          now={now}
          timezone={timezone}
          onRevoke={onRevoke}
        />
      </PopoverContent>
    </Popover>
  );
}

function PauseResumeButton({
  paused,
  disabled,
  onToggle,
}: {
  readonly paused: boolean;
  readonly disabled: boolean;
  readonly onToggle: () => void;
}): ReactNode {
  return paused ? (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      aria-label="Resume routine"
      title="Resume routine"
      disabled={disabled}
      onClick={onToggle}
      className="text-fg-2"
    >
      Resume
    </Button>
  ) : (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      aria-label="Pause routine"
      title="Pause routine"
      disabled={disabled}
      onClick={onToggle}
      className="text-fg-2"
    >
      <PauseIcon />
    </Button>
  );
}

function RoutineControls({
  routine,
  busy,
  running,
  now,
  timezone,
  defaultPermissionsOpen,
  onRunNow,
  onTogglePause,
  onRevokeGrant,
}: Omit<RoutineHeaderProps, "error"> & {
  readonly now: Date;
  readonly timezone: string;
}): ReactNode {
  const isBusy = busy !== undefined;
  const startingRun = busy?.id === routine.id && busy.action === "run";
  const revokingId = busy?.id === routine.id && busy.action === "revoke" ? busy.grantId : undefined;
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label="Run routine now"
        title={startingRun ? "Starting run…" : "Run now"}
        disabled={isBusy || running}
        onClick={onRunNow}
        className="text-fg-2"
      >
        <PlayIcon />
      </Button>
      <PermissionsPopover
        grants={routine.grants ?? []}
        revokingId={revokingId}
        now={now}
        timezone={timezone}
        defaultOpen={defaultPermissionsOpen}
        onRevoke={onRevokeGrant}
      />
      <PauseResumeButton
        paused={routine.state === "paused"}
        disabled={isBusy}
        onToggle={onTogglePause}
      />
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
    <div className="flex min-w-0 flex-1 items-center gap-1 text-[12px] tabular-nums">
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
        <p className="mt-1 flex items-start gap-1.5 text-[12px] leading-snug text-warning">
          <CircleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span className="wrap-anywhere">{pausedReason}</span>
        </p>
      )}
      {error === undefined ? null : (
        <p role="alert" className="mt-1 flex items-start gap-1.5 text-[12px] leading-snug text-bad">
          <CircleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span className="wrap-anywhere">{error}</span>
        </p>
      )}
    </>
  );
}

/** Slim two-row header strip anchored beneath ChatHeader when viewing a recurring routine. */
function RoutineHeader({
  routine,
  busy,
  error,
  running,
  now,
  defaultPermissionsOpen,
  onRunNow,
  onTogglePause,
  onRevokeGrant,
}: RoutineHeaderProps): ReactNode {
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
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-foreground">
            {routine.name}
          </span>
        </div>
        {paused ? <StatusChip tone="bg-warning-bg text-warning">Paused</StatusChip> : null}
      </div>
      <div className="mt-0.5 flex items-center justify-between gap-2">
        <RoutineSubtitle routine={routine} now={clockNow} timezone={timezone} />
        <RoutineControls
          routine={routine}
          busy={busy}
          running={running}
          now={clockNow}
          timezone={timezone}
          defaultPermissionsOpen={defaultPermissionsOpen}
          onRunNow={onRunNow}
          onTogglePause={onTogglePause}
          onRevokeGrant={onRevokeGrant}
        />
      </div>
      <RoutineNotices pausedReason={pausedReason} error={error} />
    </section>
  );
}

/** Renders RoutineHeader when the open conversation belongs to a recurring routine. */
export function ActiveRoutineHeader({
  routines,
  running,
  now,
}: {
  readonly routines: RoutineController | undefined;
  readonly running: boolean;
  readonly now?: Date | undefined;
}): ReactNode {
  const routine = routines?.current;
  if (routines === undefined || routine === undefined) {
    return null;
  }
  return (
    <RoutineHeader
      routine={routine}
      busy={routines.busy}
      error={routines.error}
      running={running}
      now={now}
      onRunNow={() => {
        routines.runNow(routine.id);
      }}
      onTogglePause={() => {
        if (routine.state === "paused") {
          routines.resume(routine.id);
        } else {
          routines.pause(routine.id);
        }
      }}
      onRevokeGrant={(grantId) => {
        routines.revokeGrant(routine.id, grantId);
      }}
    />
  );
}
