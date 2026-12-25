import type { ReactNode } from "react";

/** Why a chart isn't drawn as it was asked to be, under it. */
export function ChartNote({ note }: { readonly note: string | undefined }): ReactNode {
  return note === undefined ? null : (
    <p role="status" className="text-caption text-fg-2">
      {note}
    </p>
  );
}
