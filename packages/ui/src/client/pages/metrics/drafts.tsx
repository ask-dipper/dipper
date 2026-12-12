// The metrics' drafts on the Metrics page (concept/interface.md#drafts-in-the-app): for the people
// who may publish them, each draft shows in its cube's group, narrowed by the search and the area
// like the metrics beside it.
import type { ListedDraft, Metric, MetricList } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import type { Api } from "../../api.ts";
import { useLoad, type Load } from "../../data/load.ts";
import type { Browse } from "./browse.ts";
import { DraftDetail, type DraftDetailApi, type MetricDraftRow } from "./draft-detail.tsx";
import { areaOf } from "../../data/metric-area.ts";
import { matching } from "./shown.ts";

const NONE: readonly ListedDraft[] = [];

/**
 * The metrics' drafts, read only for the people who may publish them. Anyone else, and a list
 * that fails, gets none: the page is a reference first, and drafts are extra.
 */
function useMetricDrafts(
  api: Pick<Api, "listKeptDrafts">,
  allowed: boolean,
): readonly ListedDraft[] {
  const drafts = useLoad(
    useCallback(
      async () => (allowed ? api.listKeptDrafts("metric") : Promise.resolve(NONE)),
      [api, allowed],
    ),
  );
  return drafts.state === "loaded" ? drafts.value : NONE;
}

/** The drafts in the area picked and matching what the person typed, beside the metrics they change. */
function draftRows(
  drafts: readonly ListedDraft[],
  metrics: readonly Metric[],
  { area, query }: { readonly area: string | undefined; readonly query: string },
): MetricDraftRow[] {
  const rows = drafts.map((draft) => ({
    draft,
    title: draft.title ?? draft.name,
    changes: metrics.find((metric) => metric.name === draft.name),
  }));
  const inArea = area === undefined ? rows : rows.filter((row) => areaOf(row.draft) === area);
  return query.trim() === "" ? inArea : matching(inArea, query);
}

/** The drafts in the list, the one open, and its details, which show in place of a metric's. */
export interface Drafting {
  readonly rows: readonly MetricDraftRow[];
  readonly open: string | undefined;
  readonly onOpen: (name: string) => void;
  /** Picks a metric, which closes the draft. */
  readonly onPick: (name: string) => void;
  readonly detail: ReactNode;
}

interface DraftingProps {
  readonly api: Pick<Api, "listKeptDrafts"> & DraftDetailApi;
  readonly load: Load<MetricList>;
  readonly browse: Browse;
  readonly notify: (text: string) => void;
}

/** The page's drafts: which are listed, which is open, and what publishing or discarding one does. */
export function useDrafting({ api, load, browse, notify }: DraftingProps): Drafting {
  const loaded = load.state === "loaded" ? load.value : undefined;
  const drafts = useMetricDrafts(api, loaded?.can.addMetric === true);
  const [open, setOpen] = useState<string>();
  const rows = draftRows(drafts, loaded?.metrics ?? [], browse);
  const opened = rows.find((row) => row.draft.name === open);
  const { pick } = browse;
  const onPick = useCallback(
    (name: string) => {
      setOpen(undefined);
      pick(name);
    },
    [pick],
  );
  return {
    rows,
    open: opened?.draft.name,
    onOpen: setOpen,
    onPick,
    detail:
      opened === undefined ? undefined : (
        <DraftDetail
          // A draft changed in the chat lists a new version, which opens and previews again.
          key={`${opened.draft.name}@${String(opened.draft.version)}`}
          row={opened}
          api={api}
          notify={notify}
          onPublished={(name, title) => {
            pick(name);
            notify(`Published ${title}.`);
          }}
          onDiscarded={(title) => {
            setOpen(undefined);
            notify(`Discarded the draft of ${title}.`);
          }}
        />
      ),
  };
}
