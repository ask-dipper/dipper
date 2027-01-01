import { capabilitiesOf, type DraftView } from "@dipper/core/browser";
import type { ReactNode } from "react";

/** Says that what a person saves in a draft's preview isn't live data. */
export function DraftDataNote(): ReactNode {
  return (
    <p role="note" className="border-b bg-warning-bg px-6 py-1.5 text-caption text-foreground">
      Preview data. It’s deleted when you publish or discard the draft.
    </p>
  );
}

/** Marks what the page shows as preview data, for a draft whose code has tables to save it in. */
export function DraftNote({ view }: { readonly view: DraftView | undefined }): ReactNode {
  const app = view?.app ?? undefined;
  const tables = app === undefined ? [] : (capabilitiesOf(app).tables ?? []);
  return tables.length === 0 ? null : <DraftDataNote />;
}
