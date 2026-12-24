// A cube's draft opened beside its rows on the Data page (concept/interface.md#drafts-in-the-app):
// its Draft mark, who last changed it and when, Discard and Publish, and what it would do. Publish
// sends the version the page showed, so a draft that changed since is shown again before anyone
// publishes it.
import { XIcon } from "lucide-react";
import { useCallback, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import type { Api } from "../../api.ts";
import { SegmentPreviewCard } from "../../chat/segment-preview.tsx";
import { DraftMark } from "../../components/draft-mark.tsx";
import { useClock } from "../../data/clock.ts";
import { useLoad } from "../../data/load.ts";
import type { CubeDraftKind } from "../../drafts/cube-kinds.ts";
import {
  KeptDraftActions,
  KeptDraftMeta,
  type KeptDraftActionsApi,
} from "../../drafts/kept-draft-controls.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { TableSkeleton } from "../../states/skeleton.tsx";
import {
  AccessDraftView,
  DimensionDraftView,
  EditDraftView,
  ReviewDraftView,
} from "./cube-draft-previews.tsx";
import type { CubeDraftRow } from "./cube-drafts.ts";

export type CubeDraftApi = Pick<
  Api,
  | "previewSegmentDraft"
  | "getDimensionDraft"
  | "previewCubeAccessDraft"
  | "previewCubeEditDraft"
  | "previewCubeReviewDraft"
  | "calendar"
> &
  KeptDraftActionsApi;

interface PanelProps {
  readonly row: CubeDraftRow;
  readonly api: CubeDraftApi;
  /** Says a short line at the foot of the page. */
  readonly notify: (text: string) => void;
  /** Once the draft is published or discarded, or the person closes it. */
  readonly onClose: () => void;
}

/** What the page shows of a draft: its kind's preview, with the version it is of. */
interface Shown {
  readonly version: number;
  readonly body: ReactNode;
}

/** The kind's preview, or a dimension's draft as drafted, since a dimension has no preview. */
async function readShown(
  api: CubeDraftApi,
  { kind, name }: { readonly kind: CubeDraftKind; readonly name: string },
): Promise<Shown> {
  if (kind === "segment") {
    const preview = await api.previewSegmentDraft(name);
    return { version: preview.version, body: <SegmentPreviewCard preview={preview} /> };
  }
  if (kind === "dimension") {
    const kept = await api.getDimensionDraft(name);
    return { version: kept.version, body: <DimensionDraftView kept={kept} /> };
  }
  if (kind === "cube.review") {
    const preview = await api.previewCubeReviewDraft(name);
    return { version: preview.version, body: <ReviewDraftView preview={preview} /> };
  }
  if (kind === "cube.edit") {
    const preview = await api.previewCubeEditDraft(name);
    return { version: preview.version, body: <EditDraftView preview={preview} /> };
  }
  const preview = await api.previewCubeAccessDraft(name);
  return { version: preview.version, body: <AccessDraftView preview={preview} /> };
}

/** How a draft of the whole cube is named where one of a member goes by the member's title. */
const TITLED: Partial<Record<CubeDraftKind, (title: string) => string>> = {
  "cube.access": (title) => `who sees ${title}`,
  "cube.review": (title) => `the column review of ${title}`,
  "cube.edit": (title) => `the edit of ${title}`,
};

export function CubeDraftPanel(props: PanelProps): ReactNode {
  const { row, api, notify, onClose } = props;
  const { kind } = row;
  const { name } = row.draft;
  const shown = useLoad(useCallback(async () => readShown(api, { kind, name }), [api, kind, name]));
  const loaded = shown.state === "loaded" ? shown.value : undefined;
  const title = TITLED[row.kind]?.(row.title) ?? row.title;
  return (
    <section
      aria-label={`Draft: ${row.title}`}
      className="flex min-h-0 w-[400px] shrink-0 flex-col gap-4 overflow-auto border-l px-5 py-4"
    >
      <Heading {...props} />
      <KeptDraftActions
        kind={row.kind}
        name={name}
        api={api}
        notify={notify}
        discard={{
          version: loaded?.version ?? row.draft.version,
          title,
          onDiscarded: () => {
            onClose();
            notify(`Discarded the draft of ${title}.`);
          },
        }}
        publish={
          loaded === undefined
            ? undefined
            : {
                version: loaded.version,
                title,
                onPublished: () => {
                  onClose();
                  notify(`Published ${title}.`);
                },
              }
        }
      />
      <Loaded load={shown} skeleton={<TableSkeleton />} heading="Couldn’t preview the draft.">
        {({ body }) => <>{body}</>}
      </Loaded>
    </section>
  );
}

/** The Draft mark and what the draft does, who last changed it and when, and Close. */
function Heading({ row, api, onClose }: PanelProps): ReactNode {
  const clock = useClock(api);
  const { by, at } = row.draft;
  return (
    <header className="flex items-start gap-2">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="flex flex-wrap items-center gap-2 text-[13px] text-fg-2">
          <DraftMark />
          {row.what}
          {row.kind === "cube.access" ? null : (
            <span className="font-medium text-foreground">{row.title}</span>
          )}
        </p>
        <KeptDraftMeta by={by} at={at} clock={clock} />
      </div>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label="Close the draft"
        className="text-fg-3 hover:text-foreground"
        onClick={onClose}
      >
        <XIcon />
      </Button>
    </header>
  );
}
