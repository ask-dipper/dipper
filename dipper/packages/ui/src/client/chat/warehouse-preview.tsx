import type { Question } from "@dipper/agent/browser";
import { addressOf, type WarehousePreview } from "@dipper/core/browser";
import { useMemo, type ReactNode } from "react";
import { api, ApiError } from "../api.ts";
import { counted } from "../data/format.ts";
import { useLoad } from "../data/load.ts";

function Sample({ preview }: { readonly preview: WarehousePreview }) {
  return (
    <section aria-label="Proposed warehouse data" className="flex min-w-0 flex-col gap-2 text-xs">
      <p className="wrap-anywhere whitespace-pre-line text-fg-2">{preview.summary}</p>
      <div className="max-h-44 overflow-auto rounded-control border">
        <table className="w-full whitespace-nowrap tabular-nums" aria-label="Warehouse preview">
          <thead className="sticky top-0 bg-muted">
            <tr>
              {preview.columns.map((name, c) => (
                <th key={addressOf(0, c)} className="px-2 py-1.5 text-left font-medium" scope="col">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.sample.map((row, r) => (
              <tr key={addressOf(r + 1, 0)} className="border-t">
                {row.map((value, c) => (
                  <td key={addressOf(r + 1, c)} className="max-w-48 truncate px-2 py-1.5">
                    {value === null ? "—" : String(value)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-fg-2">
        {counted(preview.columns.length, "column")}
        {preview.rowCount > preview.sample.length
          ? ` · First ${String(preview.sample.length)} rows shown`
          : ""}
      </p>
    </section>
  );
}

export function useWarehousePreview(requests: Question["warehouse"]): {
  blocked: boolean;
  card: ReactNode;
} {
  const fetch = useMemo(
    () =>
      requests
        ? async (signal: AbortSignal) =>
            Promise.all(
              requests.map(async (request) => {
                const result = await api.previewWorkbook(
                  request.app,
                  request.revision,
                  request.source,
                  signal,
                );
                if (result.preview !== request.preview) {
                  throw new ApiError("The data changed. Ask Dipper for a new preview.");
                }
                return result;
              }),
            )
        : undefined,
    [requests],
  );
  const load = useLoad(fetch);
  if (!requests) {
    return { blocked: false, card: null };
  }
  if (load.state === "loading") {
    return {
      blocked: true,
      card: (
        <p role="status" className="text-sm text-fg-2">
          Checking warehouse data…
        </p>
      ),
    };
  }
  if (load.state === "failed") {
    return {
      blocked: true,
      card: (
        <p role="alert" className="text-sm text-destructive">
          {load.message}
        </p>
      ),
    };
  }
  return {
    blocked: false,
    card: load.value.map((preview, i) => <Sample key={addressOf(i, 0)} preview={preview} />),
  };
}
