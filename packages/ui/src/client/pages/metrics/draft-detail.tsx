// A metric's draft opened on the Metrics page (concept/interface.md#drafts-in-the-app): its Draft
// mark, who last changed it and when, Discard and Publish, and its preview from draft.preview, the
// same card the chat draws. Publish sends the version the preview showed, so a draft that changed
// since is shown again before anyone publishes it.
import type { ListedDraft, Metric, MetricPreviewResult } from "@dipper/core/browser";
import { useCallback, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api } from "../../api.ts";
import { MetricPreviewCard } from "../../chat/metric-preview.tsx";
import { CARD } from "../../components/card-style.ts";
import { DraftMark } from "../../components/draft-mark.tsx";
import { useClock } from "../../data/clock.ts";
import { useLoad, type Load } from "../../data/load.ts";
import { areaOf, areaTitle } from "../../data/metric-area.ts";
import {
  KeptDraftActions,
  KeptDraftMeta,
  type KeptDraftActionsApi,
} from "../../drafts/kept-draft-controls.tsx";
import { TileError } from "../../states/tile-states.tsx";
import { DetailSkeleton } from "./skeletons.tsx";

/** A metric's draft as the page shows it. */
export interface MetricDraftRow {
  readonly draft: ListedDraft;
  /** The title it would have. */
  readonly title: string;
  /** The published metric the draft changes, or undefined for a new one. */
  readonly changes: Metric | undefined;
}

export type DraftDetailApi = Pick<Api, "previewMetricDraft" | "calendar"> & KeptDraftActionsApi;

interface DraftDetailProps {
  readonly row: MetricDraftRow;
  readonly api: DraftDetailApi;
  /** Once the draft is published, with the metric's name, or discarded. */
  readonly onPublished: (name: string, title: string) => void;
  readonly onDiscarded: (title: string) => void;
  /** Says a short line at the foot of the page. */
  readonly notify: (text: string) => void;
}

export function DraftDetail(props: DraftDetailProps): ReactNode {
  const { row, api, notify, onPublished, onDiscarded } = props;
  const { name } = row.draft;
  const preview = useLoad(useCallback(async () => api.previewMetricDraft(name), [api, name]));
  const shown = preview.state === "loaded" ? preview.value : undefined;
  return (
    <section
      aria-label={`Draft: ${row.title}`}
      className={cn(CARD, "flex flex-col gap-4 p-5 lg:sticky lg:top-20")}
    >
      <Heading row={row} api={api} />
      <KeptDraftActions
        kind="metric"
        name={name}
        api={api}
        notify={notify}
        size="default"
        discard={{
          version: shown?.version ?? row.draft.version,
          title: row.title,
          onDiscarded: () => {
            onDiscarded(row.title);
          },
        }}
        publish={
          shown === undefined
            ? undefined
            : {
                version: shown.version,
                title: shown.title,
                onPublished: () => {
                  onPublished(name, shown.title);
                },
              }
        }
      />
      <Preview load={preview} />
    </section>
  );
}

/** The Draft mark, what the draft does to which cube, and who last changed it and when. */
function Heading({ row, api }: { row: MetricDraftRow; api: Pick<Api, "calendar"> }): ReactNode {
  const clock = useClock(api);
  const cube = areaTitle(areaOf(row.draft));
  const { by, at } = row.draft;
  return (
    <header className="flex flex-col gap-1.5">
      <p className="flex flex-wrap items-center gap-2 text-[13px] text-fg-2">
        <DraftMark />
        {row.changes === undefined
          ? `New metric in ${cube}`
          : `Changes a published metric in ${cube}`}
      </p>
      <KeptDraftMeta by={by} at={at} clock={clock} />
    </header>
  );
}

function Preview({ load }: { load: Load<MetricPreviewResult> }): ReactNode {
  switch (load.state) {
    case "loading":
      return <DetailSkeleton framed={false} />;
    case "failed":
      return (
        <TileError
          heading="Couldn’t preview the draft."
          message={load.message}
          onRetry={load.retry}
        />
      );
    case "loaded":
      return <MetricPreviewCard preview={load.value} />;
  }
}
