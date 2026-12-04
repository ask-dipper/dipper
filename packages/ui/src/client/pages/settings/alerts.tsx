// All alerts (concept/settings.md#workspace): every person's alerts, for an admin, who can pause
// or remove any. An alert's results stay with its owner.
import { useCallback, type ReactNode } from "react";
import { Loaded } from "../../states/loaded.tsx";
import { useLoad } from "../../data/load.ts";
import { useClock } from "../../data/clock.ts";
import { AlertTable, type AlertApi } from "../../alerts/table.tsx";
import { PanelHeader, Section } from "./parts.tsx";

export function AllAlertsSection({ api }: { readonly api: AlertApi }): ReactNode {
  const load = useLoad(
    useCallback(async () => api.listAlerts(true), [api]),
    { keepEqual: false },
  );
  const clock = useClock(api);
  return (
    <div className="flex flex-col gap-5">
      <PanelHeader
        title="All alerts"
        intro="Every person’s alerts, with who owns each and how it last ran. Pause or remove any. What an alert’s check found stays with its owner."
      />
      <Section title="Everyone’s alerts">
        <Loaded load={load}>
          {(alerts) =>
            clock === undefined ? null : (
              <AlertTable
                api={api}
                alerts={alerts}
                snapshot={load}
                clock={clock}
                everyone
                empty="Nobody has an alert."
              />
            )
          }
        </Loaded>
      </Section>
    </div>
  );
}
