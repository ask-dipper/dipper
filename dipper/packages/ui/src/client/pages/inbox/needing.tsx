// What an admin can do about work that needs someone, under the notice that told them
// (concept/work.md#work-that-needs-someone).
import type { InboxItem } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useAction } from "../../data/action.ts";
import { Problem } from "../../states/problem.tsx";
import { COLUMN, type Reader, type Update } from "./model.ts";

export interface SharedProps {
  readonly item: InboxItem;
  readonly reader: Reader;
  readonly update: Update;
}

/** The decision panel, for what only this person can answer. */
function Panel({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <div className="rounded-control bg-background px-4 py-4">
      <div className={`${COLUMN} flex flex-col gap-3 [@media(max-height:450px)]:gap-1`}>
        {children}
      </div>
    </div>
  );
}

/** Asks whether a change that was cut off ran, once the person has looked. */
function Settle({ run, item, reader, update }: SharedProps & { readonly run: string }): ReactNode {
  const action = useAction({ again: true });
  const settle = (happened: boolean) => {
    action.run(async () => {
      await reader.api.runSettle(run, happened);
      update(await reader.api.inboxGet(item.id));
    });
  };
  const choice = (label: string, happened: boolean) => (
    <Button
      size="sm"
      variant="outline"
      disabled={action.busy}
      onClick={() => {
        settle(happened);
      }}
    >
      {label}
    </Button>
  );
  return (
    <Panel>
      <h3 className="text-body font-semibold">Dipper was cut off. Did it run?</h3>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {choice("It ran", true)}
        {choice("It didn’t run", false)}
        <span className="text-caption text-fg-2">
          Check first. Dipper never repeats it by itself.
        </span>
      </div>
      <Problem text={action.problem} />
    </Panel>
  );
}

function Stop({ run, item, reader, update }: SharedProps & { readonly run: string }): ReactNode {
  const action = useAction({ again: true });
  return (
    <Panel>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={action.busy}
          onClick={() => {
            action.run(async () => {
              await reader.api.workStop(run);
              update(await reader.api.inboxGet(item.id));
            });
          }}
        >
          {action.busy ? "Stopping…" : "Stop it"}
        </Button>
        <span className="text-caption text-fg-2">What it already did stays done.</span>
      </div>
      <Problem text={action.problem} />
    </Panel>
  );
}

export function Needing(props: SharedProps): ReactNode {
  const { work } = props.item;
  if (work === undefined) {
    return <p className="text-label text-fg-2">This no longer needs anyone.</p>;
  }
  return work.needs === "stuck" ? (
    <Stop {...props} run={work.run} />
  ) : (
    <Settle {...props} run={work.run} />
  );
}
