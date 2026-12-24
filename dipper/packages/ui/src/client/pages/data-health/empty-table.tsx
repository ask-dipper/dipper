// Confirming, from a failed load, that a source has really emptied a table: count its rows, then
// delete them once a developer agrees. Dipper Connectors checks the source again before it does.
import type { EmptiedTable, EmptyPreview, EmptyStatus } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useAction } from "../../data/action.ts";
import { counted } from "../../data/format.ts";
import { useLoad } from "../../data/load.ts";
import { useRefreshes } from "../../data/refresh.ts";
import { inFlight } from "../../data/run-status.ts";
import type { EmptyTableCommands } from "../../stack-api.ts";
import { Problem } from "../../states/problem.tsx";

interface Props {
  readonly at: EmptiedTable;
  readonly api: EmptyTableCommands;
  /** Called once a run started, so the page reads the runs again. */
  readonly changed: () => void;
}

interface Work {
  readonly step: "preview" | "apply";
  readonly id: string;
}

const moving = ({ run }: EmptyStatus): boolean => inFlight(run.status);

/** How the run went, once it has ended. */
function useEnded(api: EmptyTableCommands, work: Work | undefined) {
  const ticks = useRefreshes(work === undefined ? undefined : 4_000);
  const read = useCallback(async (): Promise<EmptyStatus> => {
    if (work === undefined) {
      throw new Error("There is no run to read.");
    }
    return api.status(work.id);
  }, [api, work]);
  const status = useLoad(work === undefined ? undefined : read, {
    poll: { ticks, busy: moving, idleEvery: 2 },
  });
  if (work === undefined || status.state === "loading") {
    return {};
  }
  if (status.state === "failed") {
    return { problem: status.message };
  }
  const { run, total } = status.value;
  if (run.id !== work.id || inFlight(run.status)) {
    return {};
  }
  return total === undefined
    ? { problem: run.reason ?? "The run didn’t finish. Nothing was deleted." }
    : { total };
}

export function EmptyTable({ at, api, changed }: Props): ReactNode {
  const [work, setWork] = useState<Work>();
  const { busy, problem, run } = useAction({ again: true });
  const ended = useEnded(api, work);
  const start = (step: Work["step"], ask: () => Promise<EmptyPreview>) => {
    run(async () => {
      setWork(undefined);
      const started = await ask();
      setWork({ step, id: started.run.id });
      changed();
    });
  };
  const failure = problem ?? ended.problem;
  const { total } = ended;
  if (work === undefined || failure !== undefined) {
    return (
      <Offer
        table={at.table}
        problem={failure}
        busy={busy}
        count={() => {
          start("preview", async () => api.preview(at));
        }}
      />
    );
  }
  if (total === undefined) {
    return <Said>{work.step === "preview" ? "Counting the rows…" : "Deleting the rows…"}</Said>;
  }
  const rows = `${counted(total, "row")} of ${at.table} from ${[at.source, at.connection].filter(Boolean).join(".")}`;
  if (work.step === "apply") {
    return <Said>Deleted {rows}. Run the load again to update reports.</Said>;
  }
  return (
    <Review
      rows={rows}
      busy={busy}
      keep={() => {
        setWork(undefined);
      }}
      remove={() => {
        start("apply", async () => api.apply({ ...at, preview: work.id, rows: total }));
      }}
    />
  );
}

function Said({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <p role="status" className="text-[12.5px] text-fg-2">
      {children}
    </p>
  );
}

interface OfferProps {
  readonly table: string;
  readonly problem: string | undefined;
  readonly busy: boolean;
  readonly count: () => void;
}

/** Says when to confirm, and counts the rows first. */
function Offer({ table, problem, busy, count }: OfferProps): ReactNode {
  return (
    <div className="flex flex-col items-start gap-1.5 text-[12.5px] text-fg-2">
      <Problem text={problem} className="text-[12.5px] text-bad" />
      <p>If {table} really is empty in the right account, you can confirm it.</p>
      <Button type="button" size="xs" variant="outline" disabled={busy} onClick={count}>
        {busy ? "Starting…" : "Count the rows to delete"}
      </Button>
    </div>
  );
}

interface ReviewProps {
  readonly rows: string;
  readonly busy: boolean;
  readonly keep: () => void;
  readonly remove: () => void;
}

function Review({ rows, busy, keep, remove }: ReviewProps): ReactNode {
  return (
    <div className="flex flex-col items-start gap-1.5 text-[12.5px] text-fg-2">
      <p>
        This deletes {rows}, nested rows included. It can’t be undone. Dipper checks the source
        again first, and deletes nothing if a row came back.
      </p>
      <div className="flex flex-wrap gap-1.5">
        <Button type="button" size="xs" variant="destructive" disabled={busy} onClick={remove}>
          Delete rows
        </Button>
        <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={keep}>
          Keep them
        </Button>
      </div>
    </div>
  );
}
