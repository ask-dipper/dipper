// A code run under "View activity" (concept/sandbox.md): its answer and table, labeled Custom calculation,
// and behind "The script" what the agent wrote, what it printed, and the commands it called.
import { AI_NOTE, CUSTOM_CALCULATION, type DatasetResult } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { More } from "../components/more.tsx";
import { DataTable } from "../components/data-table.tsx";
import { counted, formatCount, formatNumber } from "../data/format.ts";
import type { Script } from "@dipper/agent/browser";
import { useWording } from "../wording/level.tsx";
import { CHAT } from "../wording/chat.ts";

/** How long the run took, in seconds, and what it called. */
function ranLine({ calls, ms }: Script["result"]): string {
  const seconds = `${formatNumber(Math.round(ms / 100) / 10)} s`;
  const failed = calls.filter((call) => !call.ok).length;
  const called = counted(calls.length, "command");
  return [`Ran in ${seconds}`, called, failed === 0 ? undefined : `${formatCount(failed)} failed`]
    .filter((part) => part !== undefined)
    .join(" · ");
}

function Code({ label, text }: { readonly label: string; readonly text: string }): ReactNode {
  return (
    <figure className="flex min-w-0 flex-col gap-1">
      <figcaption className="text-caption text-fg-3">{label}</figcaption>
      <pre className="max-h-72 overflow-auto rounded-chip bg-sunken p-2 font-mono text-caption leading-relaxed whitespace-pre text-foreground">
        {text}
      </pre>
    </figure>
  );
}

export function ScriptCard({ script }: { readonly script: Script }): ReactNode {
  const say = useWording(CHAT);
  const { result } = script;
  const table = result.table;
  const dataset: DatasetResult | undefined =
    table === undefined || table.rows.length === 0
      ? undefined
      : {
          columns: table.columns,
          current: { dates: null, rows: table.rows, truncated: false },
          comparison: null,
          note: null,
        };
  return (
    <section
      aria-label="Script result"
      className="flex min-w-0 flex-col gap-2 rounded-card border bg-background p-3 text-body"
    >
      <p className="flex flex-wrap items-center gap-2 text-caption">
        <span className="rounded-chip bg-sunken px-2 py-1 font-medium">{CUSTOM_CALCULATION}</span>
        <span className="text-fg-2">{say("byScript")}</span>
      </p>
      {result.ai === true ? <p className="text-label text-pretty text-fg-2">{AI_NOTE}</p> : null}
      {result.answer === undefined ? null : (
        <p className="text-pretty wrap-anywhere">{result.answer}</p>
      )}
      {dataset === undefined ? null : (
        <div className="h-64">
          <DataTable result={dataset} />
        </div>
      )}
      <More label={say("script")}>
        <div className="flex min-w-0 flex-col gap-2">
          <Code label={say("scriptLanguage")} text={script.code} />
          {result.printed === "" ? null : <Code label="What it printed" text={result.printed} />}
          <p className="text-caption text-fg-2">{ranLine(result)}</p>
        </div>
      </More>
    </section>
  );
}
