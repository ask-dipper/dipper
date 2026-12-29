// A pipe's draft as a row of its own in Loads (concept/interface.md#drafts-in-the-app): what it
// loads, who last changed it and when, the check's result, each table with the rows the check
// loaded, the hosts, and how often it would run. A developer marks the columns that hold personal
// data (pipe-pii-tables.tsx), which a publish needs (concept/connectors.md#preview-and-publish),
// then publishes or discards it at the version the check read. While its check runs, the row reads it again as the
// page ticks.
import type { SayOf } from "@dipper/wording";
import type { KeptPipeDraft, ListedDraft, PipeCheckNow } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api } from "../../api.ts";
import { DraftMark } from "../../components/draft-mark.tsx";
import type { Clock } from "../../data/clock.ts";
import { useLoad, type Load } from "../../data/load.ts";
import { inFlight } from "../../data/run-status.ts";
import {
  KeptDraftActions,
  KeptDraftMeta,
  type KeptDraftActionsApi,
  type PublishAction,
} from "../../drafts/kept-draft-controls.tsx";
import {
  aboutWords,
  checkWords,
  loadedCheck,
  publishWords,
  type Marks,
} from "./pipe-draft-words.ts";
import { piiOf, Tables } from "./pipe-pii-tables.tsx";
import { useWording } from "../../wording/level.tsx";
import { DATA_HEALTH } from "../../wording/data-health.ts";

export type PipeDraftApi = Pick<Api, "listKeptDrafts" | "getPipeDraft" | "getPipeCheck"> &
  KeptDraftActionsApi;

/** The pipes' drafts nobody has published yet, for a developer, and none read for anyone else. */
export function usePipeDrafts(api: PipeDraftApi | undefined): Load<ListedDraft[]> {
  return useLoad(
    useCallback(async () => (api === undefined ? [] : api.listKeptDrafts("source.pipe")), [api]),
  );
}

interface PipeDraftRowProps {
  readonly draft: ListedDraft;
  readonly api: PipeDraftApi;
  readonly clock: Clock;
  /** How many of the table's columns the row spans beside the pipe's name. */
  readonly span: number;
  /** The page's refresh count, which reads a running check again. */
  readonly ticks: number;
  /** Says a short line in the Loads card. */
  readonly notify: (text: string) => void;
}

/** The draft and its latest check, read again each tick while the check is queued or running. */
function usePipeDraft(api: PipeDraftApi, name: string, ticks: number) {
  const kept = useLoad(useCallback(async () => api.getPipeDraft(name), [api, name]));
  const readCheck = useCallback(async () => api.getPipeCheck(name), [api, name]);
  const check = useLoad(readCheck, {
    poll: {
      ticks,
      busy: ({ check: latest }) => inFlight(latest?.run.status),
    },
  });
  return { kept, check };
}

function DraftHeading({
  draft,
  clock,
}: {
  readonly draft: ListedDraft;
  readonly clock: Clock;
}): ReactNode {
  const say = useWording(DATA_HEALTH);
  return (
    <th scope="row" className="py-2.5 pr-7 pl-3 text-left align-top leading-7 font-normal">
      <span className="flex flex-wrap items-center gap-x-2">
        <span className="font-medium text-foreground">{draft.name}</span>
        <DraftMark>{say("draftPipe")}</DraftMark>
      </span>
      {draft.title === undefined ? null : (
        <span className="block text-caption leading-[18px] text-fg-3">{draft.title}</span>
      )}
      <KeptDraftMeta
        by={draft.by}
        at={draft.at}
        clock={clock}
        lead="Changed by"
        as="span"
        className="mt-1 block text-caption leading-[18px]"
      />
    </th>
  );
}

function publishAction(
  {
    name,
    kept,
    checked,
    marks,
  }: {
    readonly name: string;
    readonly kept: Load<KeptPipeDraft>;
    readonly checked: ReturnType<typeof loadedCheck>;
    readonly marks: Marks;
  },
  say: SayOf<typeof DATA_HEALTH>,
): Omit<PublishAction, "onPublished"> | undefined {
  if (checked === undefined || kept.state !== "loaded") {
    return undefined;
  }
  return {
    version: checked.version,
    title: name,
    effect: publishWords(kept.value, { check: checked, marks }, say),
    pii: piiOf(checked, marks),
  };
}

function PipeDraftRow(props: PipeDraftRowProps): ReactNode {
  const say = useWording(DATA_HEALTH);
  const { draft, api, clock, span, ticks, notify } = props;
  const { kept, check } = usePipeDraft(api, draft.name, ticks);
  const [marks, setMarks] = useState<Marks>({});
  const loaded = check.state === "loaded" ? check.value : undefined;
  const checked = loadedCheck(loaded);
  const ready = publishAction({ name: draft.name, kept, checked, marks }, say);
  return (
    <tr aria-label={`${say("draftPipe")} ${draft.name}`} className="border-t bg-sunken">
      <DraftHeading draft={draft} clock={clock} />
      <td colSpan={span} className="py-2.5 pr-3 align-top">
        <div className="flex flex-wrap items-center gap-3 leading-7">
          <p className={cn("text-label", checked !== undefined ? "text-good" : "text-fg-2")}>
            {checkText(check, clock)}
          </p>
          <KeptDraftActions
            kind="source.pipe"
            name={draft.name}
            api={api}
            notify={notify}
            className="ml-auto"
            discard={{
              version: loaded?.version ?? draft.version,
              title: draft.name,
              variant: "ghost",
              onDiscarded: () => {
                notify(`Discarded the draft of ${draft.name}.`);
              },
            }}
            publish={
              ready === undefined
                ? undefined
                : {
                    ...ready,
                    onPublished: () => {
                      notify(`Published ${draft.name}. Its load is added with its schedule off.`);
                    },
                  }
            }
          />
        </div>
        {loaded?.check === undefined || loaded.check.tables.length === 0 ? null : (
          <Tables check={loaded.check} marks={marks} setMarks={setMarks} />
        )}
        {kept.state === "loaded" ? (
          <p className="mt-2 text-caption text-fg-3">{aboutWords(kept.value, say)}</p>
        ) : null}
      </td>
    </tr>
  );
}

type DraftRowsProps = Pick<PipeDraftRowProps, "clock" | "ticks" | "notify"> & {
  readonly api: PipeDraftApi | undefined;
};

/** The drafts' rows, given how many columns follow the pipe's name, or unset where there are none. */
export function draftRows(
  drafts: readonly ListedDraft[],
  { api, ...rest }: DraftRowsProps,
): ((span: number) => ReactNode) | undefined {
  if (api === undefined || drafts.length === 0) {
    return undefined;
  }
  return (span) =>
    drafts.map((draft) => (
      <PipeDraftRow key={draft.name} draft={draft} api={api} span={span} {...rest} />
    ));
}

function checkText(check: Load<PipeCheckNow>, clock: Clock): string {
  if (check.state === "loading") {
    return "Reading the check…";
  }
  return check.state === "failed"
    ? `Couldn’t read the check: ${check.message}`
    : checkWords(check.value, clock);
}
