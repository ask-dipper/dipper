import { addressOf } from "@dipper/core/browser";
import { type ReactNode, useId, useRef, useState } from "react";
import { Input } from "../../vendor/shadcn/input.tsx";
import { Label } from "../../vendor/shadcn/label.tsx";
import { readSnapshot, type Snapshot } from "./csv.ts";

export function CsvPreview({ table }: { readonly table: Snapshot }): ReactNode {
  const { header, rows, columns } = table;
  const sample = rows.slice(0, 5);
  return (
    <div className="grid min-w-0 gap-2 text-sm">
      <p className="text-fg-2">
        {rows.length === 1 ? "1 data row" : `${String(rows.length)} data rows`} ·{" "}
        {header.length === 1 ? "1 column" : `${String(header.length)} columns`}
        {rows.length > sample.length ? " · First 5 rows shown" : ""}
      </p>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-left text-sm" aria-label="CSV preview">
          <thead className="bg-muted/50">
            <tr>
              {header.map((name, i) => (
                <th
                  className="min-w-24 border-r px-3 py-2 font-medium last:border-0"
                  scope="col"
                  key={addressOf(0, i)}
                >
                  <div className="max-w-48 truncate" title={name}>
                    {name || addressOf(0, i).slice(0, -1)}
                  </div>
                  <div className="text-xs font-normal text-fg-2">{columns[i]}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sample.map((row, r) => (
              <tr key={addressOf(r + 1, 0)} className="border-t">
                {row.map((text, c) => (
                  <td
                    key={addressOf(r + 1, c)}
                    title={text}
                    className="max-w-52 truncate border-r px-3 py-1.5 tabular-nums last:border-0"
                  >
                    {text}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface UploadProps {
  readonly available: number;
  readonly setName: (name: string) => void;
  readonly show: (table: Snapshot | undefined) => void;
}

export function CsvFile({ available, setName, show }: UploadProps): ReactNode {
  const id = useId();
  const current = useRef<File>(undefined);
  const [problem, report] = useState<string>();
  async function select(file: File | undefined) {
    current.current = file;
    show(undefined);
    report(undefined);
    if (!file) {
      return;
    }
    setName(
      file.name
        .replace(/\.csv$/iu, "")
        .trim()
        .slice(0, 31),
    );
    try {
      const result = await readSnapshot(file, available);
      if (current.current === file) {
        show(result);
      }
    } catch (error) {
      if (current.current === file) {
        report(
          error instanceof Error ? error.message : "Couldn’t read this file. Choose another CSV.",
        );
      }
    }
  }
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>CSV file</Label>
      <Input
        id={id}
        type="file"
        accept=".csv,text/csv"
        onChange={(event) => {
          void select(event.target.files?.[0]);
        }}
      />
      {problem !== undefined ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
