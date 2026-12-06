// The table of alerts, on the Alerts page and in Settings' All alerts (concept/alerts.md): each
// alert's state, its schedule in words, how its check last went, and when it next runs. The
// person pauses, turns back on, and removes alerts here.
import type { AlertView } from "@dipper/core/browser";
import { pathOf } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { TableCell, TableRow } from "../../vendor/shadcn/table.tsx";
import type { Api } from "../api.ts";
import type { Clock } from "../data/clock.ts";
import { formatAsOf } from "../data/as-of.ts";
import { errorMessage } from "../data/load.ts";
import { useOverlay } from "../data/overlay.ts";
import { Link } from "../navigation/router.tsx";
import { useAction } from "../data/action.ts";
import { ConfirmRemove } from "../components/confirm-remove.tsx";
import { ActionTable } from "../components/action-table.tsx";

export type AlertApi = Pick<
  Api,
  | "listAlerts"
  | "getAlert"
  | "pauseAlert"
  | "resumeAlert"
  | "removeAlert"
  | "alertRuns"
  | "calendar"
>;

const STATES: Readonly<Record<AlertView["state"], string>> = {
  active: "Active",
  paused: "Paused",
  expired: "Expired",
};

export const OUTCOMES = {
  true: "True",
  false: "False",
  skipped: "Skipped",
  failed: "Failed",
} as const;

/** An alert's state, with why Dipper paused it when it did. */
export function StateOf({ alert }: { readonly alert: AlertView }): ReactNode {
  return (
    <span className="flex flex-col gap-0.5">
      <span className={alert.state === "active" ? "font-medium" : "font-medium text-fg-3"}>
        {STATES[alert.state]}
      </span>
      {alert.pausedReason === null ? null : (
        <span className="max-w-[320px] text-[12.5px] text-fg-3">{alert.pausedReason}</span>
      )}
    </span>
  );
}

/** A time as "9:00 AM" today, or "Nov 17, 12:00 AM" on another day. */
export function When({ at, clock }: { readonly at: string; readonly clock: Clock }): ReactNode {
  return (
    <time dateTime={at} className="whitespace-nowrap tabular-nums">
      {formatAsOf(at, clock.timezone, clock.now)}
    </time>
  );
}

interface AlertTableProps {
  readonly api: AlertApi;
  readonly alerts: readonly AlertView[];
  readonly snapshot: object;
  readonly clock: Clock;
  /** True in All alerts, where each row names its owner and nothing is turned back on. */
  readonly everyone?: boolean;
  readonly empty: string;
}

/** The alerts as the person left them here: each changed one as it now is, less the removed. */
function useChanges(alerts: readonly AlertView[], snapshot: object) {
  const { values: changed, keep } = useOverlay<AlertView | null>(snapshot);
  const [problem, setProblem] = useState<string>();
  const act = async (id: string, change: () => Promise<AlertView | null>) => {
    setProblem(undefined);
    try {
      const after = await change();
      keep(id, after);
    } catch (error) {
      setProblem(errorMessage(error));
    }
  };
  const shown = alerts.flatMap((alert) => {
    const now = changed.has(alert.id) ? changed.get(alert.id) : alert;
    return now === null || now === undefined ? [] : [now];
  });
  return { shown, problem, act };
}

const removed = async (remove: Promise<void>): Promise<null> => {
  await remove;
  return null;
};

export function AlertTable({
  api,
  alerts,
  snapshot,
  clock,
  everyone = false,
  empty,
}: AlertTableProps): ReactNode {
  const { shown, problem, act } = useChanges(alerts, snapshot);
  const headings = [
    "Alert",
    ...(everyone ? ["Owner"] : []),
    "State",
    "Schedule",
    "Last run",
    "Next run",
  ];
  return (
    <ActionTable
      headings={headings}
      problem={problem}
      empty={shown.length === 0 ? empty : undefined}
    >
      {shown.map((alert) => (
        <AlertRow
          key={alert.id}
          alert={alert}
          clock={clock}
          everyone={everyone}
          pause={async () => act(alert.id, async () => api.pauseAlert(alert.id))}
          resume={async () => act(alert.id, async () => api.resumeAlert(alert.id))}
          remove={async () => act(alert.id, async () => removed(api.removeAlert(alert.id)))}
        />
      ))}
    </ActionTable>
  );
}

interface AlertRowProps {
  readonly alert: AlertView;
  readonly clock: Clock;
  readonly everyone: boolean;
  readonly pause: () => Promise<void>;
  readonly resume: () => Promise<void>;
  readonly remove: () => Promise<void>;
}

function AlertRow({ alert, clock, everyone, pause, resume, remove }: AlertRowProps): ReactNode {
  return (
    <TableRow>
      <TableCell className="font-medium">
        <Link
          href={pathOf({ page: "alerts", alert: alert.id })}
          className="text-foreground hover:underline"
        >
          {alert.name}
        </Link>
      </TableCell>
      {everyone ? <TableCell>{alert.owner}</TableCell> : null}
      <TableCell>
        <StateOf alert={alert} />
      </TableCell>
      <TableCell>{alert.scheduleInWords}</TableCell>
      <TableCell>
        {alert.lastRun === null ? (
          <span className="text-fg-3">Not yet</span>
        ) : (
          <>
            {OUTCOMES[alert.lastRun.outcome]}, <When at={alert.lastRun.at} clock={clock} />
          </>
        )}
      </TableCell>
      <TableCell>
        {alert.nextRunAt === null ? (
          <span className="text-fg-3">–</span>
        ) : (
          <When at={alert.nextRunAt} clock={clock} />
        )}
      </TableCell>
      <TableCell className="text-right">
        <RowActions
          alert={alert}
          everyone={everyone}
          pause={pause}
          resume={resume}
          remove={remove}
        />
      </TableCell>
    </TableRow>
  );
}

/** Pause or turn back on, and Remove, which asks first. */
function RowActions({
  alert,
  everyone,
  pause,
  resume,
  remove,
}: Omit<AlertRowProps, "clock">): ReactNode {
  const { busy, run } = useAction({ again: true });
  const active = alert.state === "active";
  // An admin pauses and removes anyone's alert, and only its owner turns one back on.
  const toggle = active
    ? { label: "Pause", act: pause }
    : everyone
      ? undefined
      : { label: "Turn on", act: resume };
  return (
    <ConfirmRemove
      name={alert.name}
      variant="ghost"
      disabled={busy}
      onConfirm={remove}
      beside={
        toggle === undefined ? null : (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            aria-label={`${toggle.label} ${alert.name}`}
            onClick={() => {
              run(toggle.act);
            }}
          >
            {toggle.label}
          </Button>
        )
      }
    />
  );
}
