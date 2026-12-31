// About the company: what the person may read, found by the same commands chat uses, with the open
// entry beside it. The address names the open entry, so a chat answer can link to what it read.
import type { AppSummary, ContextItem, NoteView } from "@dipper/core/browser";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api, Session } from "../../api.ts";
import { CARD } from "../../components/card-style.ts";
import type { Clock } from "../../data/clock.ts";
import { knowledgeLink, linkedEntry, type KnowledgeEntry } from "../../data/knowledge-link.ts";
import { listOf, useLoad } from "../../data/load.ts";
import { navigate, useSearch } from "../../navigation/router.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { AddNote } from "./add-note.tsx";
import { AlwaysRead, type AlwaysApi } from "./always.tsx";
import { ChangeList } from "./change-list.tsx";
import { Detail, DraftDetail, type DetailApi } from "./detail.tsx";
import { draftsWith, isNarrowed, NO_FILTERS, queryOf, type Filters } from "./entries.ts";
import { FilterBar, NOTHING_FOUND, withFound } from "./filters.tsx";
import { DraftList, EntryList } from "./list.tsx";
import { useListing, useSettled, type Listing } from "./listing.ts";
import { ShowMore } from "./show-more.tsx";

export type CompanyApi = DetailApi &
  AlwaysApi &
  Pick<Api, "searchContext" | "contextChanges" | "listDrafts" | "addNote" | "listApps">;

const showEntry = (entry: KnowledgeEntry): void => {
  navigate(knowledgeLink(entry));
};
const closeEntry = (): void => {
  navigate("/knowledge", { replace: true });
};

interface Asked {
  readonly words: string;
  readonly filters: Filters;
}

function emptyWords({ words, filters }: Asked, partial: boolean): string {
  if (partial) {
    return "Nothing found in what Dipper could read.";
  }
  if (words !== "" || isNarrowed(filters)) {
    return "Nothing matches. Try another name for it, or fewer filters.";
  }
  return filters.kind === "changes"
    ? "Nothing has changed yet."
    : "Nothing yet. Add a note here, or tell Dipper in chat why something happened.";
}

interface ResultsProps<T> extends Asked {
  readonly listing: Listing<T>;
  /** Whether the workspace can keep notes. While it can't, the page says so above the list. */
  readonly ready: boolean;
  readonly children: (items: readonly T[]) => ReactNode;
}

/** A list's pages, and what to say when there is nothing or some of it couldn't be read. */
function Results<T>({ listing, ready, children, ...asked }: ResultsProps<T>): ReactNode {
  const { load, stale, more } = listing;
  return (
    <Loaded load={load}>
      {({ items, next, unavailable }) => {
        const partial = ready && unavailable.length > 0;
        return (
          <div
            aria-busy={stale}
            className={cn("flex min-w-0 flex-col gap-3", stale && "opacity-60")}
          >
            {partial ? (
              <p role="status" className="text-label text-fg-2">
                Dipper couldn’t read everything, so something may be missing:{" "}
                {unavailable.join(", ")}
              </p>
            ) : null}
            {items.length === 0 ? (
              <p className={cn(CARD, "px-5 py-8 text-center text-body text-fg-2")}>
                {emptyWords(asked, partial)}
              </p>
            ) : (
              <div className={cn(CARD, "divide-y overflow-hidden")}>{children(items)}</div>
            )}
            {next === undefined ? null : <ShowMore {...more} />}
          </div>
        );
      }}
    </Loaded>
  );
}

interface CompanyProps {
  readonly api: CompanyApi;
  readonly session: Session;
  readonly clock: Clock;
  /** Whether the workspace can keep notes. While it can't, the page says so above the list. */
  readonly ready: boolean;
  readonly adding: boolean;
  /** The form for a new note is done with, saved or not. */
  readonly onAdded: () => void;
}

interface FoundProps extends Asked, Pick<CompanyProps, "api" | "session" | "clock" | "ready"> {
  readonly apps: readonly AppSummary[];
  /** Counts the changes made on the page, each of which reads the list again. */
  readonly again: number;
  /** What came back, for the filters to offer. */
  readonly onFound: (items: readonly ContextItem[]) => void;
}

function useQuery({ words, filters, clock }: FoundProps) {
  const { now } = clock;
  return useMemo(() => queryOf(words, filters, now), [words, filters, now]);
}

function FoundEntries({
  open,
  ...props
}: FoundProps & { readonly open: KnowledgeEntry | undefined }): ReactNode {
  const { api, session, clock, apps, again, filters, onFound } = props;
  const query = useQuery(props);
  const listing = useListing(
    useCallback(
      async (after?: string) => {
        const page = await api.searchContext(query, after);
        onFound(page.items);
        return page;
      },
      [api, query, onFound],
    ),
    again,
  );
  return (
    <Results {...props} listing={listing}>
      {(items) => (
        <EntryList
          {...{ items, open, clock, apps }}
          topic={filters.topic}
          me={session.current}
          onToggle={(id) => {
            if (id === open?.id) {
              closeEntry();
            } else {
              showEntry({ id });
            }
          }}
        />
      )}
    </Results>
  );
}

function FoundChanges(props: FoundProps): ReactNode {
  const { api, session, clock, again, onFound } = props;
  const query = useQuery(props);
  const listing = useListing(
    useCallback(
      async (after?: string) => {
        const page = await api.contextChanges(query, after);
        onFound(page.items);
        return page;
      },
      [api, query, onFound],
    ),
    again,
  );
  return (
    <Results {...props} listing={listing}>
      {(items) => (
        <ChangeList
          {...{ api, again }}
          items={items}
          session={session}
          clock={clock}
          onOpen={showEntry}
        />
      )}
    </Results>
  );
}

const Found = (props: FoundProps & { readonly open: KnowledgeEntry | undefined }): ReactNode =>
  props.filters.kind === "changes" ? <FoundChanges {...props} /> : <FoundEntries {...props} />;

/** The person's own unshared notes, apart from what the company's Dipper goes by. */
function Drafts({
  drafts,
  open,
  apps,
  onToggle,
}: {
  readonly drafts: readonly NoteView[];
  readonly open: NoteView | undefined;
  readonly apps: readonly AppSummary[];
  readonly onToggle: (draft: NoteView) => void;
}): ReactNode {
  return drafts.length === 0 ? null : (
    <section aria-label="Your drafts" className="flex flex-col gap-2">
      <h2 className="text-label font-semibold text-foreground">
        Your drafts{" "}
        <span className="font-normal text-fg-2">
          Dipper doesn’t use these until you share them.
        </span>
      </h2>
      <div className={cn(CARD, "overflow-hidden")}>
        <DraftList {...{ drafts, open, apps, onToggle }} />
      </div>
    </section>
  );
}

/** The person's drafts and the one that is open, which no address can link to. */
function useDrafts(api: CompanyApi, again: number, linked: KnowledgeEntry | undefined) {
  const drafts = listOf(useLoad(api.listDrafts, { again }));
  const [id, setId] = useState<string>();
  const open = linked === undefined ? drafts.find((draft) => draft.id === id) : undefined;
  return {
    drafts,
    open,
    close: () => {
      setId(undefined);
    },
    onToggle: (draft: NoteView) => {
      closeEntry();
      setId(draft.id === open?.id ? undefined : draft.id);
    },
  };
}

function useFilters() {
  const [typed, setTyped] = useState("");
  const [filters, setFilters] = useState(NO_FILTERS);
  const [found, setFound] = useState(NOTHING_FOUND);
  const onFound = useCallback((items: readonly ContextItem[]) => {
    setFound((held) => withFound(held, items));
  }, []);
  return {
    bar: {
      typed,
      filters,
      found,
      onType: setTyped,
      onChange: (part: Partial<Filters>) => {
        setFilters((held) => ({ ...held, ...part }));
      },
    },
    asked: { words: useSettled(typed).trim(), filters, onFound },
  };
}

export function Company({ adding, onAdded, ...props }: CompanyProps): ReactNode {
  const { api, session, clock } = props;
  const builder = session.admin || session.role === "developer";
  const [again, setAgain] = useState(0);
  const { bar, asked } = useFilters();
  const search = useSearch();
  const open = useMemo(() => linkedEntry(search), [search]);
  const drafts = useDrafts(api, again, open);
  const apps = listOf(useLoad(api.listApps));
  const { topics } = bar.found;
  const onChanged = (): void => {
    setAgain((count) => count + 1);
  };
  const added = (saved: boolean): void => {
    onAdded();
    if (saved) {
      onChanged();
    }
  };
  const shared = { api, session, clock, apps, again };
  const panel = {
    ...shared,
    ...{ builder, topics, onChanged },
    onOpen: showEntry,
    onTopic: (topic: string) => {
      bar.onChange({ ...NO_FILTERS, topic });
    },
  };
  return (
    <>
      {adding ? <AddNote {...{ api, session, apps, topics }} onDone={added} /> : null}
      <AlwaysRead {...{ api, session, again }} ready={props.ready} onOpen={showEntry} />
      <FilterBar {...bar} {...{ apps, builder }} me={session.current} />
      <div
        className={cn(
          "grid items-start gap-5",
          (open ?? drafts.open) !== undefined && "lg:grid-cols-[minmax(0,1fr)_360px]",
        )}
      >
        <div className="flex min-w-0 flex-col gap-5">
          {bar.filters.kind === "note" ? (
            <Drafts {...drafts} drafts={draftsWith(drafts.drafts, asked.words)} apps={apps} />
          ) : null}
          <Found {...props} {...shared} {...asked} open={open} />
        </div>
        {open === undefined ? null : (
          <Detail key={open.id} {...panel} open={open} onClose={closeEntry} />
        )}
        {drafts.open === undefined ? null : (
          <DraftDetail
            key={drafts.open.revision}
            {...panel}
            draft={drafts.open}
            onClose={drafts.close}
          />
        )}
      </div>
    </>
  );
}
