// About the company: every entry the person may read in one list, with search, a kind to pick, and
// the open entry beside it. Developers and admins also filter by subject, person and time.
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api, Session } from "../../api.ts";
import { CARD } from "../../components/card-style.ts";
import { markdownPreview } from "../../components/markdown-preview.ts";
import { SearchBox } from "../../components/search-box.tsx";
import { Segmented } from "../../components/segmented.tsx";
import { Tag } from "../../components/tag.tsx";
import type { Clock } from "../../data/clock.ts";
import { useLoad } from "../../data/load.ts";
import { dayOf } from "../../data/when.ts";
import { Choice, PillChoice } from "../../inputs/fields.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { Detail, type DetailApi } from "./detail.tsx";
import {
  isDraft,
  isMarkdown,
  KINDS,
  kindsFor,
  matching,
  NO_FILTERS,
  readKnown,
  type EntriesApi,
  type Entry,
  type Filters,
  type Known,
} from "./entries.ts";
import { useLevel } from "../../wording/level.tsx";
import { NoteForm } from "./note-form.tsx";

export type CompanyApi = EntriesApi & DetailApi & Pick<Api, "addNote" | "listApps">;

function EntryRow({
  entry,
  open,
  clock,
  onOpen,
}: {
  readonly entry: Entry;
  readonly open: boolean;
  readonly clock: Clock;
  readonly onOpen: () => void;
}): ReactNode {
  const Icon = KINDS[entry.kind].icon;
  const day = entry.at === undefined ? undefined : dayOf(entry.at, clock.now, clock.timezone);
  const from = [entry.by, day].filter((part) => part !== undefined).join(", ");
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={onOpen}
        className={cn(
          "flex w-full items-start gap-3 px-5 py-3.5 text-left hover:bg-hover",
          open && "bg-selected hover:bg-selected",
        )}
      >
        <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-3" />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="line-clamp-2 text-body wrap-anywhere text-foreground">
            {isMarkdown(entry) ? markdownPreview(entry.text) : entry.text}
          </span>
          <span className="text-caption text-fg-3">
            <span className="text-fg-2">{entry.about}</span>
            {from === "" ? "" : ` · ${from}`}
          </span>
        </span>
        {entry.kind === "instruction" ? <Tag tone="accent">Dipper follows this</Tag> : null}
        {isDraft(entry) ? <Tag>Only you</Tag> : null}
      </button>
    </li>
  );
}

const WHEN = [
  { value: "", label: "Any time" },
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
];

/** The choices for a filter: anything, then each value some entry has. */
function choicesOf(any: string, values: readonly (string | undefined)[]) {
  const found = [...new Set(values)].filter((value) => value !== undefined);
  return [
    { value: "", label: any },
    ...found.toSorted((a, b) => a.localeCompare(b)).map((value) => ({ value, label: value })),
  ];
}

interface FilterBarProps {
  readonly entries: readonly Entry[];
  readonly builder: boolean;
  readonly filters: Filters;
  readonly onChange: (filters: Filters) => void;
}

function BuilderFilters({ entries, filters, onChange }: Omit<FilterBarProps, "builder">) {
  const abouts = useMemo(
    () =>
      choicesOf(
        "Anything",
        entries.filter(({ kind }) => kind !== "event").map((e) => e.about),
      ),
    [entries],
  );
  const people = useMemo(
    () =>
      choicesOf(
        "Anyone",
        entries.map(({ by }) => by),
      ),
    [entries],
  );
  return (
    <>
      <PillChoice
        label="About"
        value={filters.about}
        options={abouts}
        onChange={(about) => {
          onChange({ ...filters, about });
        }}
      />
      <PillChoice
        label="By"
        value={filters.by}
        options={people}
        onChange={(by) => {
          onChange({ ...filters, by });
        }}
      />
      <PillChoice
        label="When"
        value={filters.days}
        options={WHEN}
        onChange={(days) => {
          onChange({ ...filters, days });
        }}
      />
    </>
  );
}

function FilterBar({ entries, builder, filters, onChange }: FilterBarProps): ReactNode {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SearchBox
        label="Search"
        words={filters.words}
        onWords={(words) => {
          onChange({ ...filters, words });
        }}
        className="w-48"
      />
      <Segmented
        look="range"
        label="Kind"
        value={filters.kind}
        onChange={(kind) => {
          onChange({ ...filters, kind });
        }}
        choices={[
          { value: "all", label: "All" },
          ...kindsFor(builder).map((value) => ({ value, label: KINDS[value].plural })),
        ]}
      />
      {builder ? <BuilderFilters {...{ entries, filters, onChange }} /> : null}
    </div>
  );
}

function AddNote({
  api,
  onDone,
}: {
  readonly api: CompanyApi;
  readonly onDone: (saved: boolean) => void;
}): ReactNode {
  const [app, setApp] = useState("");
  const apps = useLoad(api.listApps);
  const found = apps.state === "loaded" ? apps.value : [];
  return (
    <section aria-label="Add a note" className={cn(CARD, "p-5")}>
      <NoteForm
        label="The note"
        placeholder="What should Dipper know? For example, why a number moved or what you decided."
        save="Save for everyone"
        onCancel={() => {
          onDone(false);
        }}
        onSave={async (text) => {
          await api.addNote({ text, ...(app === "" ? {} : { app }) });
          onDone(true);
        }}
      >
        <div className="flex flex-wrap items-center gap-3">
          <Choice
            label="About"
            value={app}
            options={[
              { value: "", label: "The whole company" },
              ...found.map(({ id, title }) => ({ value: id, label: title })),
            ]}
            onChange={setApp}
          />
          <p className="text-caption text-fg-3">
            {app === ""
              ? "Everyone who uses Dipper here can read it."
              : "Anyone who can open the app can read it."}
          </p>
        </div>
      </NoteForm>
    </section>
  );
}

function emptyWords(entries: readonly Entry[]): string {
  return entries.length === 0
    ? "Nothing yet. Add a note here, or tell Dipper in chat why something happened."
    : "Nothing matches.";
}

interface CompanyProps {
  readonly api: CompanyApi;
  readonly session: Session;
  readonly clock: Clock;
  /** Whether the workspace can keep notes. While it can't, the page says so above the list. */
  readonly ready: boolean;
}

function Entries({
  known,
  onChanged,
  ...props
}: CompanyProps & { readonly known: Known; readonly onChanged: () => void }): ReactNode {
  const { session, clock, ready } = props;
  const builder = session.admin || session.role === "developer";
  const [filters, setFilters] = useState(NO_FILTERS);
  const [key, setKey] = useState<string>();
  const { entries, notesProblem } = known;
  const shown = matching(entries, filters, clock.now);
  const open = shown.find((entry) => entry.key === key);
  return (
    <>
      <FilterBar {...{ entries, builder, filters }} onChange={setFilters} />
      {notesProblem === undefined || !ready ? null : (
        <p className="text-label text-fg-2">Notes aren’t shown. {notesProblem}</p>
      )}
      <div
        className={cn(
          "grid items-start gap-5",
          open !== undefined && "lg:grid-cols-[minmax(0,1fr)_360px]",
        )}
      >
        {shown.length === 0 ? (
          <p className={cn(CARD, "px-5 py-8 text-center text-body text-fg-2")}>
            {emptyWords(entries)}
          </p>
        ) : (
          <ul aria-label="What Dipper knows" className={cn(CARD, "divide-y overflow-hidden")}>
            {shown.map((entry) => (
              <EntryRow
                key={entry.key}
                entry={entry}
                clock={clock}
                open={entry === open}
                onOpen={() => {
                  setKey(entry === open ? undefined : entry.key);
                }}
              />
            ))}
          </ul>
        )}
        {open === undefined ? null : (
          <Detail
            key={open.key}
            {...props}
            builder={builder}
            entry={open}
            onChanged={onChanged}
            onClose={() => {
              setKey(undefined);
            }}
          />
        )}
      </div>
    </>
  );
}

export function Company({
  adding,
  onAdded,
  ...props
}: CompanyProps & {
  readonly adding: boolean;
  /** The box for a new note is done with, saved or not. */
  readonly onAdded: () => void;
}): ReactNode {
  const { api, session, clock } = props;
  const [changes, setChanges] = useState(0);
  const { current: me, admin, role } = session;
  const builder = admin || role === "developer";
  const { now } = clock;
  const level = useLevel();
  const load = useLoad(
    useCallback(
      async () => readKnown(api, { me, builder, now, level }),
      [api, me, builder, now, level],
    ),
    { again: changes },
  );
  const changed = (): void => {
    setChanges((count) => count + 1);
  };
  return (
    <>
      {adding ? (
        <AddNote
          api={api}
          onDone={(saved) => {
            onAdded();
            if (saved) {
              changed();
            }
          }}
        />
      ) : null}
      <Loaded load={load}>
        {(known) => <Entries {...props} known={known} onChanged={changed} />}
      </Loaded>
    </>
  );
}
