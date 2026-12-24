// One alert's page (concept/alerts.md#history): what it checks, when it runs, and its runs for the
// last 90 days, each with what the check found and whether a message went out. An admin opens
// anyone's alert, and only its owner sees its runs.
import type { AlertRun, AlertView } from "@dipper/core/browser";
import { Dipping } from "../../states/dipping.tsx";
import { checkValues, pathOf } from "@dipper/core/browser";
import { useCallback, type ReactNode } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../../vendor/shadcn/table.tsx";
import { Delivery } from "../../components/alert/delivery.tsx";
import { useAction } from "../../data/action.ts";
import { Problem } from "../../states/problem.tsx";
import { api } from "../../api.ts";
import { Loaded } from "../../states/loaded.tsx";
import { useLoad } from "../../data/load.ts";
import { Link } from "../../navigation/router.tsx";
import { usePageTitle } from "../../states/title.ts";
import { useClock, type Clock } from "../../data/clock.ts";
import { OUTCOMES, StateOf } from "../../alerts/table.tsx";
import { When } from "../../components/as-of-time.tsx";
import { CARD } from "../../components/card-style.ts";

export function AlertPage({
  id,
  me,
}: {
  readonly id: string;
  readonly me?: string | null;
}): ReactNode {
  const alert = useLoad(useCallback(async () => api.getAlert(id), [id]));
  const action = useAction({ again: true });
  const runs = useLoad(useCallback(async () => api.alertRuns(id), [id]));
  const clock = useClock(api);
  usePageTitle(alert.state === "loaded" ? `${alert.value.name} · Alerts` : "Alerts");
  if (alert.state === "loading" || (alert.state === "loaded" && clock === undefined)) {
    return <Dipping label="Opening alert…" />;
  }
  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-6 pt-8 pb-16">
      <Link href={pathOf({ page: "alerts" })} className="text-[13px] text-fg-2 hover:underline">
        ← Alerts
      </Link>
      <Loaded load={alert}>
        {(found) => (clock === undefined ? null : <About alert={found} clock={clock} />)}
      </Loaded>
      {alert.state === "loaded" && me?.toLowerCase() === alert.value.owner ? (
        <fieldset disabled={action.busy} className={`${CARD} px-6 py-4`}>
          <Delivery
            value={alert.value.channel}
            onChange={(channel) => {
              action.run(async () => {
                const saved = await api.changeAlertDelivery(id, channel);
                alert.change(() => saved);
              });
            }}
          />
          <Problem text={action.problem} />
        </fieldset>
      ) : null}
      <section aria-label="Runs" className={`${CARD} flex flex-col gap-3 px-6 py-5`}>
        <header className="flex flex-col gap-0.5">
          <h2 className="text-[18px] font-semibold text-foreground">Runs</h2>
          <p className="text-[13px] text-fg-3">
            Each time the check ran, for the last 90 days, newest first.
          </p>
        </header>
        <Loaded load={runs}>
          {(found) => (clock === undefined ? null : <Runs runs={found} clock={clock} />)}
        </Loaded>
      </section>
    </main>
  );
}

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[12px] font-medium text-fg-3">{label}</dt>
      <dd className="text-[13.5px] wrap-anywhere text-foreground">{children}</dd>
    </div>
  );
}

function About({ alert, clock }: { readonly alert: AlertView; readonly clock: Clock }): ReactNode {
  return (
    <section aria-label="About this alert" className={`${CARD} flex flex-col gap-5 px-6 py-5`}>
      <header className="flex flex-col gap-1">
        <h1 className="text-[20px] font-bold tracking-tight text-foreground">{alert.name}</h1>
        {alert.note === null ? null : <p className="text-[13.5px] text-fg-2">{alert.note}</p>}
      </header>
      <dl className="grid grid-cols-2 gap-x-8 gap-y-4 lg:grid-cols-4">
        <Fact label="State">
          <StateOf alert={alert} />
        </Fact>
        <Fact label="Schedule">{alert.scheduleInWords}</Fact>
        <Fact label="Next run">
          {alert.nextRunAt === null ? "–" : <When at={alert.nextRunAt} clock={clock} />}
        </Fact>
        <Fact label="Owner">{alert.owner}</Fact>
      </dl>
      {alert.app === null ? null : (
        <Link
          href={pathOf({ page: "app", app: alert.app })}
          className="text-[13.5px] text-brand-strong hover:underline"
        >
          Open its app
        </Link>
      )}
      <div className="flex flex-col gap-1.5">
        <h2 className="text-[12px] font-medium text-fg-3">Check</h2>
        <pre className="overflow-x-auto rounded-control bg-sunken px-3 py-2 font-mono text-[12.5px] whitespace-pre-wrap">
          {alert.sql}
        </pre>
      </div>
    </section>
  );
}

/** The check's row as "value: 60,112, threshold: 50,000", without the column that says true or false. */
function valuesOf(row: AlertRun["row"]): string {
  return checkValues(row ?? {})
    .map(([name, text]) => `${name}: ${text}`)
    .join(", ");
}

function Runs({ runs, clock }: { readonly runs: readonly AlertRun[]; readonly clock: Clock }) {
  if (runs.length === 0) {
    return <p className="py-2 text-[13.5px] text-fg-3">It hasn’t run yet.</p>;
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>When</TableHead>
          <TableHead>Check</TableHead>
          <TableHead>Values</TableHead>
          <TableHead>Message</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {runs.map((run) => (
          <TableRow key={run.at}>
            <TableCell>
              <When at={run.at} clock={clock} />
            </TableCell>
            <TableCell className="font-medium">{OUTCOMES[run.outcome]}</TableCell>
            <TableCell>{run.error ?? valuesOf(run.row)}</TableCell>
            <TableCell>{run.sent ? "Sent" : <span className="text-fg-3">–</span>}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
