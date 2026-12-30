// What to load from a tool whose key is saved: the sources that share the key, from which day, and
// how each is doing once it is turned on (concept/connectors.md#the-standard-library). In Settings
// under the key, and at the end of a guided setup.
import { loadTitle } from "@dipper/core/browser";
import { CheckIcon, LoaderCircleIcon } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Checkbox } from "../../vendor/shadcn/checkbox.tsx";
import { useLoad } from "../data/load.ts";
import {
  simple,
  takesHistory,
  useTurnOn,
  type Progress,
  type SourceEntry,
  type TurnOnApi,
} from "../data/turn-on.ts";
import { dayOf, localDateOf } from "../inputs/date-range.ts";
import { DayPopover } from "../inputs/day-picker.tsx";
import { usePageChat } from "../page-chat.ts";
import { Loaded } from "../states/loaded.tsx";
import { Problem } from "../states/problem.tsx";
import { Block, Shape } from "../states/skeleton.tsx";
import type { ShowToast } from "./toast.tsx";

interface TurnOnDataProps {
  readonly api: TurnOnApi;
  /** The settings file whose sources to offer, such as shopify.json. */
  readonly file: string;
  /** What people call the tool, such as Shopify. */
  readonly name: string;
  /** The sources ticked at first. Without any, the person picks. */
  readonly picked?: readonly string[];
  /** Some sources are on now. */
  readonly onTurnedOn: () => Promise<unknown>;
  readonly onClose: () => void;
  readonly toast: ShowToast;
}

export function TurnOnData(props: TurnOnDataProps): ReactNode {
  const { api, file } = props;
  // Reading again while sources turn on would move what the person is looking at.
  const load = useLoad(
    useCallback(
      async () => (await api.listSources()).sources.filter((each) => each.file === file),
      [api, file],
    ),
    { followWrites: false },
  );
  return (
    <div className="max-w-xl animate-row-in motion-reduce:animate-none">
      <Loaded
        load={load}
        skeleton={
          <Shape className="flex flex-col gap-3">
            <Block className="h-4 w-40" />
            <Block className="h-9 w-full" />
            <Block className="h-9 w-full" />
          </Shape>
        }
      >
        {(sources) => <Choose {...props} sources={sources} />}
      </Loaded>
    </div>
  );
}

/** A year ago, so a first look has a season to compare with and doesn't load for days. */
function yearAgo(): string {
  const day = new Date();
  day.setFullYear(day.getFullYear() - 1);
  return dayOf(day);
}

const FIRST_DAY = "2000-01-01";

interface ChooseProps extends TurnOnDataProps {
  readonly sources: readonly SourceEntry[];
}

/** What is picked, and what turning it on is doing. */
function useChoice({ api, sources, picked, onTurnedOn, toast }: ChooseProps) {
  const { progress, busy, start } = useTurnOn(api);
  const offered = sources.filter((each) => !each.added && simple(each));
  const [wanted, setWanted] = useState<ReadonlySet<string>>(
    () => new Set(picked ?? (offered.length === 1 ? offered.map(({ source }) => source) : [])),
  );
  const [historyStart, setHistoryStart] = useState(yearAgo);
  const [keep, setKeep] = useState(false);
  // A source that is on now, or on its way, can't be picked again. One that failed can.
  const open = (source: string): boolean => {
    const now = progress[source];
    return now === undefined || (now.state === "failed" && !now.on);
  };
  const left = offered.filter(({ source }) => open(source));
  const asked = left.filter(({ source }) => wanted.has(source));
  return {
    ...{ progress, busy, wanted, historyStart, setHistoryStart, keep, setKeep, open, left, asked },
    pick: (source: string, on: boolean): void => {
      setWanted((now) => new Set(on ? [...now, source] : [...now].filter((is) => is !== source)));
    },
    turnOn: async (): Promise<void> => {
      const problems = await start({ sources: asked, historyStart, keep });
      await onTurnedOn();
      if (problems.length > 0) {
        toast(problems.join(" "), { ms: 8000 });
      }
    },
  };
}

type Choice = ReturnType<typeof useChoice>;

function Choose(props: ChooseProps): ReactNode {
  const { name, sources, onClose } = props;
  const id = useId();
  const choice = useChoice(props);
  const { progress, busy, wanted, open, left, asked } = choice;
  const group = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    group.current?.focus();
  }, []);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void choice.turnOn();
      }}
    >
      <fieldset ref={group} tabIndex={-1} className="flex flex-col gap-2.5 outline-none">
        <legend className="mb-2.5 text-label font-medium">
          What should Dipper load from {name}?
        </legend>
        {sources.map((entry) => (
          <SourceChoice
            key={entry.source}
            id={`${id}-${entry.source}`}
            entry={entry}
            progress={progress[entry.source]}
            checked={wanted.has(entry.source)}
            locked={busy || !open(entry.source)}
            onChange={(on) => {
              choice.pick(entry.source, on);
            }}
          />
        ))}
      </fieldset>
      {asked.some(takesHistory) ? <Since choice={choice} /> : null}
      {left.length === 0 ? null : <Keep choice={choice} />}
      <Buttons
        busy={busy}
        started={Object.keys(progress).length > 0}
        ready={asked.length > 0}
        done={left.length === 0}
        onClose={onClose}
      />
    </form>
  );
}

function Since({ choice }: { readonly choice: Choice }): ReactNode {
  const id = useId();
  return (
    <div className="flex flex-col items-start gap-1.5">
      <label htmlFor={id} className="text-label font-medium">
        Load data since
      </label>
      <DayPopover
        id={id}
        day={choice.historyStart}
        first={localDateOf(FIRST_DAY)}
        last={new Date()}
        locked={choice.busy}
        onChange={choice.setHistoryStart}
      />
      <p className="text-caption text-pretty text-fg-2">
        A longer history takes longer, sometimes hours. You can load earlier days later.
      </p>
    </div>
  );
}

function Keep({ choice }: { readonly choice: Choice }): ReactNode {
  const id = useId();
  return (
    <div className="flex items-start gap-2.5">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={choice.keep}
        disabled={choice.busy}
        onCheckedChange={(on) => {
          choice.setKeep(on === true);
        }}
      />
      <label htmlFor={id} className="min-w-0">
        <span className="block text-label font-medium">Keep it up to date every day</span>
        <span className="block text-caption text-pretty text-fg-2">
          Leave this off to load once and check the result first.
        </span>
      </label>
    </div>
  );
}

interface ButtonsProps {
  readonly busy: boolean;
  /** Whether anything was turned on here. */
  readonly started: boolean;
  /** Whether something is picked. */
  readonly ready: boolean;
  /** Whether nothing is left to turn on. */
  readonly done: boolean;
  readonly onClose: () => void;
}

function Buttons({ busy, started, ready, done, onClose }: ButtonsProps): ReactNode {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {done ? null : (
        <Button type="submit" size="sm" disabled={busy || !ready}>
          {busy ? "Turning on…" : "Turn on and load"}
        </Button>
      )}
      <Button type="button" size="sm" variant="ghost" onClick={onClose}>
        {started || done ? "Close" : "Not now"}
      </Button>
      {started ? (
        <a href="/data-health" className="text-label text-fg-2 underline underline-offset-2">
          Follow along in Data health
        </a>
      ) : null}
    </div>
  );
}

interface SourceChoiceProps {
  readonly id: string;
  readonly entry: SourceEntry;
  readonly progress: Progress | undefined;
  readonly checked: boolean;
  readonly locked: boolean;
  readonly onChange: (on: boolean) => void;
}

function SourceChoice(props: SourceChoiceProps): ReactNode {
  const { id, entry, progress, checked, locked, onChange } = props;
  const title = loadTitle(entry.source);
  if (!entry.added && !simple(entry)) {
    return <InChat title={title} />;
  }
  const on = entry.added || (progress !== undefined && progress.state !== "failed");
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-2.5">
        <Checkbox
          id={id}
          className="mt-0.5"
          checked={on || checked}
          disabled={entry.added || locked}
          onCheckedChange={(next) => {
            onChange(next === true);
          }}
        />
        <label htmlFor={id} className="min-w-0 flex-1 text-body">
          {title}
        </label>
        <Status progress={progress} added={entry.added} />
      </div>
      {progress?.state === "failed" ? (
        <div className="pl-6.5">
          <Problem text={progress.message} />
          {progress.on ? (
            <p className="text-caption text-fg-2">It’s on. Try the load again in Data health.</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** A source that needs more than a first day, such as which tables. The chat asks for it. */
function InChat({ title }: { readonly title: string }): ReactNode {
  const ask = usePageChat()?.ask;
  return (
    <div className="flex items-start gap-2.5">
      <span className="min-w-0 flex-1 pl-6.5 text-body">{title}</span>
      {ask === undefined ? (
        <span className="text-label text-fg-2">Needs a few more details</span>
      ) : (
        <Button
          type="button"
          size="xs"
          variant="outline"
          aria-label={`Set up ${title} in chat`}
          onClick={() => {
            ask({ text: `Turn on ${title}. Its key is saved. Ask me for anything else it needs.` });
          }}
        >
          Set up in chat
        </Button>
      )}
    </div>
  );
}

const WORDS = {
  waiting: "Waiting",
  turningOn: "Turning on…",
  loading: "Loading…",
  loaded: "Loaded",
  on: "On",
  failed: "Didn’t start",
} as const;

function Status({
  progress,
  added,
}: {
  readonly progress: Progress | undefined;
  readonly added: boolean;
}): ReactNode {
  if (progress === undefined) {
    return added ? <span className="text-label text-fg-2">On</span> : null;
  }
  const { state } = progress;
  const failed = state === "failed";
  const words =
    progress.state === "loading" && progress.words !== undefined
      ? `Loading, ${progress.words}`
      : failed && progress.on
        ? "Didn’t load"
        : WORDS[state];
  return (
    <span
      role="status"
      className="flex shrink-0 items-center gap-1.5 text-label text-fg-2 tabular-nums"
    >
      {state === "loading" || state === "turningOn" ? (
        <LoaderCircleIcon aria-hidden className="size-3.5 motion-safe:animate-spin" />
      ) : state === "loaded" ? (
        <CheckIcon aria-hidden className="size-3.5 text-good" />
      ) : null}
      {words}
    </span>
  );
}
