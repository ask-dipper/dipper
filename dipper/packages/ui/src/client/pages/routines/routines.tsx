// The Routines page (concept/routines.md#interface-and-commands), which the avatar menu and the agent open: what the
// person has Dipper do by itself, alerts among it, each with its state, its schedule in words, how
// it last went, and when it next runs.
import { Dipping } from "../../states/dipping.tsx";
import { useCallback, type ReactNode } from "react";
import { api as dipperApi } from "../../api.ts";
import { usePageChat } from "../../page-chat.ts";
import { useClock } from "../../data/clock.ts";
import { Loaded } from "../../states/loaded.tsx";
import { useLoad } from "../../data/load.ts";
import { usePageTitle } from "../../states/title.ts";
import { RoutineTable, type RoutineTableApi } from "../../routines/table.tsx";
import { CARD } from "../../components/card-style.ts";

interface RoutinesPageProps {
  readonly api?: RoutineTableApi;
  /** The moment "today" is read from, for tests and stories. */
  readonly now?: Date;
}

export function RoutinesPage({ api = dipperApi, now }: RoutinesPageProps): ReactNode {
  usePageTitle("Routines");
  const routines = useLoad(useCallback(async () => api.listRoutines(), [api]));
  const clock = useClock(api, now);
  const chat = usePageChat() !== undefined;
  if (routines.state === "loading" || (routines.state === "loaded" && clock === undefined)) {
    return <Dipping label="Opening Routines…" />;
  }
  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-6 pt-8 pb-16">
      <header className="flex flex-col gap-1">
        <h1 className="text-display font-bold tracking-tight text-foreground">Routines</h1>
        <p className="max-w-[640px] text-body text-fg-2">
          What Dipper does for you by itself, on a schedule or when your data calls for it.{" "}
          {chat
            ? "Ask in the chat to make one, such as “tell me when net revenue passes 50,000 this week” or “sum up last week’s sales every Monday.”"
            : "To be told when a number passes a limit, open an app and choose Alert me in a card’s ⋯ menu."}
        </p>
      </header>
      <section aria-label="Your routines" className={CARD}>
        <Loaded load={routines}>
          {(mine) =>
            clock === undefined ? null : (
              <RoutineTable
                api={api}
                routines={mine}
                change={routines.change}
                clock={clock}
                empty="You have no routines yet."
              />
            )
          }
        </Loaded>
      </section>
    </main>
  );
}
