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
import { errorMessage, type Change } from "../data/load.ts";
import { Link } from "../navigation/router.tsx";
import { useSaves } from "../data/ahead.ts";
import { ConfirmRemove } from "../components/confirm-remove.tsx";
import { When } from "../components/as-of-time.tsx";
import { ActionTable } from "../components/action-table.tsx";

export type AlertApi = Pick<
  Api,
  "listAlerts" | "pauseAlert" | "resumeAlert" | "removeAlert" | "calendar"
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
        <span className="max-w-[320px] text-caption text-fg-3">{alert.pausedReason}</span>
      )}
    </span>
  );
}

interface AlertTableProps {
  readonly api: AlertApi;
  readonly alerts: AlertView[];
  /** Changes the alerts, as the person changes them here. */
  readonly change: Change<AlertView[]>;
  readonly clock: Clock;
  /** True in All alerts, where each row names its owner and nothing is turned back on. */
  readonly everyone?: boolean;
  readonly empty: string;
}

/** The alerts as the person's changes leave them, and what runs each change. */
function useAlertChanges(alerts: AlertView[], change: Change<AlertView[]>) {
  const [problem, setProblem] = useState<string>();
  const { shown, send } = useSaves(alerts, change);
  const act = async (run: () => Promise<void>) => {
    setProblem(undefined);
    try {
      await run();
    } catch (error) {
      setProblem(errorMessage(error));
    }
  };
  /** Shows the alert paused or turned on at once, then as the command left it. */
  const turn = (id: string, state: "active" | "paused", run: () => Promise<AlertView>) => {
    void act(async () =>
      send(
        (all) =>
          all.map((alert) => (alert.id === id ? { ...alert, state, pausedReason: null } : alert)),
        async () => {
          const now = await run();
          change((all) => all.map((alert) => (alert.id === id ? now : alert)));
        },
      ),
    );
  };
  return { shown, problem, act, turn };
}

export function AlertTable({
  api,
  alerts,
  change,
  clock,
  everyone = false,
  empty,
}: AlertTableProps): ReactNode {
  const { shown, problem, act, turn } = useAlertChanges(alerts, change);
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
          pause={() => {
            turn(alert.id, "paused", async () => api.pauseAlert(alert.id));
          }}
          resume={() => {
            turn(alert.id, "active", async () => api.resumeAlert(alert.id));
          }}
          remove={async () =>
            act(async () => {
              await api.removeAlert(alert.id);
              change((all) => all.filter(({ id }) => id !== alert.id));
            })
          }
        />
      ))}
    </ActionTable>
  );
}

interface AlertRowProps {
  readonly alert: AlertView;
  readonly clock: Clock;
  readonly everyone: boolean;
  readonly pause: () => void;
  readonly resume: () => void;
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
      onConfirm={remove}
      beside={
        toggle === undefined ? null : (
          <Button
            size="sm"
            variant="outline"
            aria-label={`${toggle.label} ${alert.name}`}
            onClick={toggle.act}
          >
            {toggle.label}
          </Button>
        )
      }
    />
  );
}
