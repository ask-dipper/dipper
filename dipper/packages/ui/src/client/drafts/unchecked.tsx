import type { ReactNode } from "react";

/** What a publish would refuse isn't known yet, so an empty list of problems isn't taken for a pass. */
export function Unchecked({ text }: { readonly text: string | undefined }): ReactNode {
  return text === undefined ? null : (
    <p role="status" className="rounded-card bg-info-bg p-3 text-label text-foreground">
      {text}
    </p>
  );
}
