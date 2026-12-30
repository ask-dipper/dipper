// A metric's History (concept/metrics.md#adding-a-metric): its published versions, and restoring
// one into its draft, which opens on the page to review and publish.
import type { Metric } from "@dipper/core/browser";
import { useCallback, type ReactNode } from "react";
import type { Api } from "../../api.ts";
import { VersionsDialog } from "../../versions/versions-dialog.tsx";

/** The commands the dialog runs. Tests and stories pass their own. */
export type HistoryApi = Pick<
  Api,
  "calendar" | "metricHistory" | "restoreMetricVersion" | "listKeptDrafts"
>;

interface HistoryDialogProps {
  readonly metric: Pick<Metric, "name" | "title">;
  readonly api: HistoryApi;
  /** Told the metric has a restored draft, and what to say of it, before the dialog closes. */
  readonly onRestored: (name: string, says: string) => void;
  readonly onClose: () => void;
}

export function MetricHistoryDialog({
  metric: { name, title },
  api,
  onRestored,
  onClose,
}: HistoryDialogProps): ReactNode {
  return (
    <VersionsDialog
      api={api}
      title={`History of ${title}`}
      description="Each time this metric was changed. Restoring a version puts it into the metric’s draft, and nothing changes for viewers until it’s published. Who can see the metric stays as it is now."
      none="This metric has no published versions in the client repo yet."
      read={useCallback(async () => api.metricHistory(name), [api, name])}
      restore={async (commit, over) => {
        const { notes } = await api.restoreMetricVersion(name, commit, over);
        const says = "Restored into the draft. Review it, then publish it to make it live.";
        onRestored(name, [says, ...notes].join(" "));
      }}
      openDraft={async () => {
        const draft = (await api.listKeptDrafts("metric")).find((each) => each.name === name);
        return (
          draft && {
            version: draft.version,
            says: `This metric already has a draft, last changed by ${draft.by}. Restoring this version discards its changes.`,
          }
        );
      }}
      onClose={onClose}
    />
  );
}
