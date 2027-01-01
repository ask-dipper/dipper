// A dbt model's draft on the Models layer (concept/interface.md#drafts-in-the-app): who last changed
// it and when, Discard, and Publish, which waits for a passed check of this version; its columns
// marked against the published model below the check's result; and its SQL and YAML as they would
// change. Publish sends the version the preview showed, so a draft changed since shows again first.
import {
  isDbtEditDraft,
  type DbtModelPreview,
  type KeptModelDraft,
  type ListedDraft,
  type ModelColumn,
} from "@dipper/core/browser";
import { useCallback, type ReactNode } from "react";
import type { Api } from "../../api.ts";
import { useClock, type Clock } from "../../data/clock.ts";
import { useLoad, type Load } from "../../data/load.ts";
import { useRefreshes } from "../../data/refresh.ts";
import { inFlight } from "../../data/run-status.ts";
import {
  KeptDraftActions,
  KeptDraftMeta,
  type KeptDraftActionsApi,
} from "../../drafts/kept-draft-controls.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { TableSkeleton } from "../../states/skeleton.tsx";
import { ColumnsTable } from "./columns-table.tsx";
import { CheckLine, checkPassed, FileChanges } from "./draft-changes.tsx";
import { markedColumns, markedModelColumns, type MarkedColumn } from "./draft-columns.ts";
import type { DraftParts } from "./model-browse.tsx";
import { useWording } from "../../wording/level.tsx";
import { DATA } from "../../wording/data.ts";

export type ModelDraftApi = Pick<Api, "getModelDraft" | "previewModelDraft" | "calendar"> &
  KeptDraftActionsApi;

interface DraftPartsProps {
  readonly draft: ListedDraft;
  readonly api: ModelDraftApi;
  /** The published model's columns, which the draft's are marked against. */
  readonly published: Load<readonly ModelColumn[]>;
  /** Says a short line at the foot of the page. */
  readonly notify: (text: string) => void;
}

/** How often a draft whose check is queued or running is read again. */
const CHECK_EVERY_MS = 5000;

const checking = ({ check }: DbtModelPreview): boolean => inFlight(check?.run.status);

/**
 * The draft's parts of the model's card, read again after any write, such as a change in the chat,
 * and while its check runs, so Publish comes on when the check passes.
 */
export function useDraftParts(props: DraftPartsProps): DraftParts {
  const { draft, api, published } = props;
  const { name } = draft;
  const ticks = useRefreshes(CHECK_EVERY_MS);
  const preview = useLoad(
    useCallback(async () => api.previewModelDraft(name), [api, name]),
    { poll: { ticks, busy: checking } },
  );
  // Read with the preview, so the columns on screen stay those of the version a publish names.
  const kept = useLoad(
    useCallback(async () => api.getModelDraft(name), [api, name]),
    { poll: { ticks, alsoBusy: preview.state === "loaded" && checking(preview.value) } },
  );
  const clock = useClock(api);
  return {
    bar: (
      <Bar
        {...props}
        clock={clock}
        shown={preview.state === "loaded" ? preview.value : undefined}
      />
    ),
    columns: <DraftColumns kept={kept} preview={preview} published={published} clock={clock} />,
    changes: (
      <Loaded skeleton={<TableSkeleton />} load={preview} heading="Couldn’t preview the draft.">
        {(value) => <FileChanges files={value.files} />}
      </Loaded>
    ),
  };
}

interface DraftColumnsProps {
  readonly kept: Load<KeptModelDraft>;
  readonly preview: Load<DbtModelPreview>;
  readonly published: Load<readonly ModelColumn[]>;
  readonly clock: Clock | undefined;
}

function renderMarked(marked: readonly MarkedColumn[]): ReactNode {
  return (
    <ColumnsTable
      columns={marked.map(({ column }) => column)}
      marks={Object.fromEntries(marked.map(({ column, mark }) => [column.name, mark]))}
    />
  );
}

/** The check's result, then the draft's columns, each marked against the published model's. */
function DraftColumns({ kept, preview, published, clock }: DraftColumnsProps): ReactNode {
  return (
    <>
      <Loaded
        skeleton={<TableSkeleton />}
        load={preview}
        heading="Couldn’t read the draft’s check."
      >
        {(value) => <CheckLine preview={value} clock={clock} />}
      </Loaded>
      <Loaded skeleton={<TableSkeleton />} load={kept} heading="Couldn’t read the draft.">
        {(value) => (
          <Loaded
            skeleton={<TableSkeleton />}
            load={published}
            heading="Couldn’t read the published columns."
          >
            {(columns): ReactNode => {
              const { definition } = value;
              if (!isDbtEditDraft(definition)) {
                return renderMarked(markedColumns(definition.columns, columns));
              }
              return (
                <Loaded
                  skeleton={<TableSkeleton />}
                  load={preview}
                  heading="Couldn’t read the draft’s columns."
                >
                  {(shown): ReactNode =>
                    renderMarked(markedModelColumns(shown.columns ?? [], columns))
                  }
                </Loaded>
              );
            }}
          </Loaded>
        )}
      </Loaded>
    </>
  );
}

interface BarProps extends DraftPartsProps {
  readonly clock: Clock | undefined;
  /** The preview on screen, whose version a publish names. */
  readonly shown: DbtModelPreview | undefined;
}

/** Who last changed the draft and when, Discard, and Publish once a check of it passed. */
function Bar({ draft, api, notify, clock, shown }: BarProps): ReactNode {
  const say = useWording(DATA);
  const canPublish = shown !== undefined && checkPassed(shown.check);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <KeptDraftMeta by={draft.by} at={draft.at} clock={clock} lead="Draft last changed by" />
      <KeptDraftActions
        kind="dbt"
        name={draft.name}
        api={api}
        notify={notify}
        className="ml-auto"
        discard={{
          version: shown?.version ?? draft.version,
          title: draft.name,
          onDiscarded: () => {
            notify(`Discarded the draft of ${draft.name}.`);
          },
        }}
        publish={
          canPublish
            ? {
                version: shown.version,
                title: draft.name,
                effect: say("rebuilds"),
                onPublished: () => {
                  notify(`Published ${draft.name}. Dipper is rebuilding it now.`);
                },
              }
            : undefined
        }
      />
    </div>
  );
}
