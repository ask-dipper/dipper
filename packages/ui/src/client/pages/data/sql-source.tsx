// A read-only source file for the Data page's SQL tab. Opening it reads no warehouse rows.
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { copy } from "../../components/copy.ts";
import type { Load } from "../../data/load.ts";
import type { ModelSql } from "@dipper/core/browser";
import { TableSkeleton } from "../../states/skeleton.tsx";
import { TileError } from "../../states/tile-states.tsx";
import { sqlTokens, type SqlTokenKind } from "./sql-highlight.ts";

// The series colors, which have a light and a dark value, so the code reads in both modes.
const TOKEN_CLASS: Record<SqlTokenKind, string | undefined> = {
  plain: undefined,
  keyword: "text-look-sky",
  function: "text-look-teal",
  string: "text-look-sage",
  number: "text-look-honey",
  comment: "text-fg-3 italic",
  jinja: "text-look-plum",
};

function Highlighted({ sql }: { readonly sql: string }): ReactNode {
  return sqlTokens(sql).map((token, index) => {
    const className = TOKEN_CLASS[token.kind];
    return className === undefined ? (
      token.text
    ) : (
      // The pieces never move, so their place is a stable key.
      <span key={String(index)} className={className}>
        {token.text}
      </span>
    );
  });
}

function SourceFile({ file, sql }: NonNullable<ModelSql>): ReactNode {
  const [status, setStatus] = useState("");
  const lines = sql
    .trimEnd()
    .split("\n")
    .map((_line, index) => String(index + 1));
  return (
    <div className="my-4 overflow-hidden rounded-control border bg-sunken">
      <div className="flex min-w-0 items-center justify-between gap-3 border-b px-3 py-2">
        <p className="min-w-0 break-all font-mono text-[12px] text-fg-2">{file}</p>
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
        <p role="status" className="px-3 pt-2 text-[12px] text-fg-2">
          {status}
        </p>
      )}
      <div className="flex gap-4 overflow-x-auto p-3 font-mono text-[13px] leading-relaxed">
        <pre aria-hidden="true" className="text-right text-fg-3 select-none">
          {lines.join("\n")}
        </pre>
        <pre>
          <code>
            <Highlighted sql={sql} />
          </code>
        </pre>
      </div>
    </div>
  );
}

export function SqlSource({
  source,
  fromPipelines,
}: {
  readonly source: Load<ModelSql>;
  readonly fromPipelines: boolean;
}): ReactNode {
  if (source.state === "loading") {
    return <TableSkeleton />;
  }
  if (source.state === "failed") {
    return (
      <TileError heading="Couldn’t load the SQL." message={source.message} onRetry={source.retry} />
    );
  }
  if (source.value === null) {
    return (
      <p className="py-6 text-[13px] text-fg-2">
        {fromPipelines
          ? "Pipelines manages this staging table. Its SQL isn’t in this workspace’s dbt project."
          : "This model has no SQL file in the workspace’s dbt project."}
      </p>
    );
  }
  return <SourceFile {...source.value} />;
}
