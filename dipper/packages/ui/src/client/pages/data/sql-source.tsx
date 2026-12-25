// A read-only source file for the Data page's SQL tab. Opening it reads no warehouse rows.
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { copy } from "../../components/copy.ts";
import { SqlText } from "../../components/sql-text.tsx";
import type { Load } from "../../data/load.ts";
import type { ModelSql } from "@dipper/core/browser";
import { Loaded } from "../../states/loaded.tsx";
import { TableSkeleton } from "../../states/skeleton.tsx";

function SourceFile({ file, sql }: NonNullable<ModelSql>): ReactNode {
  const [status, setStatus] = useState("");
  const lines = sql
    .trimEnd()
    .split("\n")
    .map((_line, index) => String(index + 1));
  return (
    <div className="my-4 overflow-hidden rounded-control border bg-sunken">
      <div className="flex min-w-0 items-center justify-between gap-3 border-b px-3 py-2">
        <p className="min-w-0 break-all font-mono text-caption text-fg-2">{file}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          onClick={() => {
            setStatus("");
            void copy(sql).then(
              () => {
                setStatus("SQL copied.");
              },
              () => {
                setStatus("Couldn’t copy. Select the SQL and copy it manually.");
              },
            );
          }}
        >
          Copy SQL
        </Button>
      </div>
      {status !== "" && (
        <p role="status" className="px-3 pt-2 text-caption text-fg-2">
          {status}
        </p>
      )}
      <div className="flex gap-4 overflow-x-auto p-3 font-mono text-label leading-relaxed">
        <pre aria-hidden="true" className="text-right text-fg-3 select-none">
          {lines.join("\n")}
        </pre>
        <pre>
          <code>
            <SqlText sql={sql} />
          </code>
        </pre>
      </div>
    </div>
  );
}

export function SqlSource({
  source,
  fromConnectors,
}: {
  readonly source: Load<ModelSql>;
  readonly fromConnectors: boolean;
}): ReactNode {
  return (
    <Loaded load={source} skeleton={<TableSkeleton />} heading="Couldn’t load the SQL.">
      {(found) =>
        found === null ? (
          <p className="py-6 text-label text-fg-2">
            {fromConnectors
              ? "Dipper Connectors manages this staging table. Its SQL isn’t in this workspace’s dbt project."
              : "This model has no SQL file in the workspace’s dbt project."}
          </p>
        ) : (
          <SourceFile {...found} />
        )
      }
    </Loaded>
  );
}
