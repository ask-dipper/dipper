// A workspace from before notes and preferences existed has no lasting IDs to hang them on. An admin
// adds them once from here (concept/access.md#stable-references).
import type { ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api } from "../../api.ts";
import { CARD } from "../../components/card-style.ts";
import { useAction } from "../../data/action.ts";
import { Problem } from "../../states/problem.tsx";

interface TurnOnProps {
  readonly api: Pick<Api, "turnOnKnowledge">;
  readonly admin: boolean;
  readonly onDone: () => void;
}

export function TurnOn({ api, admin, onDone }: TurnOnProps): ReactNode {
  const { busy, problem, run } = useAction({ again: true });
  return (
    <section
      aria-label="Turn on notes"
      className={cn(CARD, "flex flex-wrap items-center justify-between gap-4 px-5 py-4")}
    >
      <div className="flex max-w-prose flex-col gap-0.5">
        <h2 className="text-body font-semibold text-foreground">
          Dipper can’t keep notes or preferences here yet
        </h2>
        <p className="text-label text-fg-2">
          {admin
            ? "Turning this on gives each app, number, source and person a lasting ID, saved as one change. Numbers and access stay the same."
            : "Ask an admin to open this page and turn it on."}
        </p>
        <Problem text={problem} />
      </div>
      {admin ? (
        <Button
          size="sm"
          disabled={busy}
          onClick={() => {
            run(async () => {
              await api.turnOnKnowledge();
              onDone();
            });
          }}
        >
          Turn on
        </Button>
      ) : null}
    </section>
  );
}
