import type { ReactNode } from "react";

/** Says that what a person saves in a draft's preview isn't live data. */
export function DraftDataNote({ published }: { readonly published: boolean }): ReactNode {
  return (
    <p role="note" className="border-b bg-warning-bg px-6 py-1.5 text-caption text-foreground">
      {published
        ? "Draft data. It won’t be published."
        : "Draft data. You choose whether to copy its records when you publish."}
    </p>
  );
}
