// The records people entered in a custom app's draft, in Review: how many, what publishing does with
// them, and on a first publish, whether they go live (concept/custom-apps.md).
import type { CustomDraftRecords } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Checkbox } from "../../vendor/shadcn/checkbox.tsx";

interface DraftRecordsProps {
  readonly records: CustomDraftRecords;
  readonly copy: boolean;
  /** Missing for someone who can't publish the app. */
  readonly onCopy: ((copy: boolean) => void) | undefined;
}

export function DraftRecordsSection({ records, copy, onCopy }: DraftRecordsProps): ReactNode {
  return (
    <section aria-label="Draft records" className="flex flex-col gap-2">
      <h3 className="text-caption font-semibold tracking-tight text-fg-2">Draft records</h3>
      <div className="flex flex-col gap-2 rounded-card border p-3 text-label">
        <p className="text-fg-2">{records.says}</p>
        {records.firstPublish && onCopy !== undefined ? (
          <label className="flex items-center gap-2 text-foreground">
            <Checkbox
              checked={copy}
              onCheckedChange={(checked) => {
                onCopy(checked === true);
              }}
            />
            Copy these records to the live app
          </label>
        ) : null}
      </div>
    </section>
  );
}
