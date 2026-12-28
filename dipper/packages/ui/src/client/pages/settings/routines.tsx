// All routines (concept/settings.md#workspace): every person's routines, for an admin, who can pause
// or remove any. What a routine does and finds stays with its owner.
import { useCallback, type ReactNode } from "react";
import { Loaded } from "../../states/loaded.tsx";
import { useLoad } from "../../data/load.ts";
import { useClock } from "../../data/clock.ts";
import { RoutineTable, type RoutineTableApi } from "../../routines/table.tsx";
import { Section, SettingsPanel } from "./parts.tsx";

export function AllRoutinesSection({ api }: { readonly api: RoutineTableApi }): ReactNode {
  const load = useLoad(useCallback(async () => api.listAllRoutines(), [api]));
  const clock = useClock(api);
  return (
    <SettingsPanel
      title="All routines"
      intro="Every person’s routines and alerts, with who owns each and how it last ran. Pause or remove any. What each one finds stays with its owner."
    >
      <Section title="Everyone’s routines">
        <Loaded load={load}>
          {(routines) =>
            clock === undefined ? null : (
              <RoutineTable
                api={api}
                routines={routines}
                change={load.change}
                clock={clock}
                everyone
                empty="Nobody has a routine."
              />
            )
          }
        </Loaded>
      </Section>
    </SettingsPanel>
  );
}
