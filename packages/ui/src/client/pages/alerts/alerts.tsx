// The Alerts page (concept/alerts.md#commands-and-pages), which the avatar menu and the agent
// open: the person's alerts, each with its state, its schedule in words, how its check last went,
// and when it next runs.
import type { AlertView } from "@dipper/core/browser";
import { Dipping } from "../../states/dipping.tsx";
import { useCallback, type ReactNode } from "react";
import { api as dipperApi } from "../../api.ts";
import { useClock } from "../../data/clock.ts";
import { Loaded } from "../../states/loaded.tsx";
import { useLoad, type Load } from "../../data/load.ts";
import { usePageTitle } from "../../states/title.ts";
import { AlertTable, type AlertApi } from "../../alerts/table.tsx";
import { CARD } from "../../components/card-style.ts";

interface AlertsPageProps {
  readonly api?: AlertApi;
  /** The moment "today" is read from, for tests and stories. */
  readonly now?: Date;
}

export function AlertsPage({ api = dipperApi, now }: AlertsPageProps): ReactNode {
  usePageTitle("Alerts");
  const alerts: Load<AlertView[]> = useLoad(
    useCallback(async () => api.listAlerts(false), [api]),
    { keepEqual: false },
  );
  const clock = useClock(api, now);
  if (alerts.state === "loading" || (alerts.state === "loaded" && clock === undefined)) {
    return <Dipping label="Opening Alerts…" />;
  }
  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-6 pt-8 pb-16">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-bold tracking-tight text-foreground">Alerts</h1>
        <p className="max-w-[640px] text-[13.5px] text-fg-2">
          An alert checks your data on a schedule and emails you when its check turns true. Ask
          Dipper in the chat to make one, such as “tell me when net revenue passes 50,000 this
          week.”
        </p>
      </header>
      <section aria-label="Your alerts" className={CARD}>
        <Loaded load={alerts}>
          {(mine) =>
            clock === undefined ? null : (
              <AlertTable
                api={api}
                alerts={mine}
                snapshot={alerts}
                clock={clock}
                empty="You have no alerts yet."
              />
            )
          }
        </Loaded>
      </section>
    </main>
  );
}
