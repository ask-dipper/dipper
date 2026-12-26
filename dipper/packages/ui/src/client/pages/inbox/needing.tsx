// What an admin can do about work that needs someone, under the notice that told them
// (concept/work.md#work-that-needs-someone).
import type { ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useAction } from "../../data/action.ts";
import { Problem } from "../../states/problem.tsx";
import { Panel, Settle, type SharedProps } from "./requests.tsx";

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
