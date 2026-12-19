import {
  pathOf,
  matchesNote,
  type NoteFilter,
  type NoteView,
  type NoteObject,
} from "@dipper/core/browser";
import { ClipboardCheck, Plus } from "lucide-react";
import { Dipping } from "../../states/dipping.tsx";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { api } from "../../api.ts";
import { useClock } from "../../data/clock.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { AddField } from "./field-check.tsx";
import { useCurrent } from "../../data/current.ts";
import { ObjectPage, PickObject } from "./object.tsx";
import { usePageTitle } from "../../states/title.ts";
import { CardError } from "../../states/tile-states.tsx";
import { Link, navigate, useSearch } from "../../navigation/router.tsx";
import { noteApi, contextPath } from "../../context/notes-api.ts";
import { NoteEditor, blankNote } from "../../context/editor.tsx";
import { Reader, DownloadNote } from "./reader.tsx";
import { PendingReviews } from "../../context/suggestions.tsx";
import { useWorking, WorkingReader } from "./working.tsx";
import { Filters, NoteRows } from "./filters.tsx";

interface PaneProps {
  canShare: boolean;
  homes: NoteObject[];
  done: (id?: string) => void;
}
export function OpenNote({ id, canShare, done, homes }: PaneProps & { id: string }): ReactNode {
  const query = useSearch();
  const [editing, edit] = useState(() => new URLSearchParams(query).get("edit") === "true");
  const clock = useClock(api);
  const detail = useCurrent(
    useCallback(async (signal: AbortSignal) => noteApi.get(id, signal), [id]),
  );
  if (detail.state === "failed") {
    return <CardError heading="Can’t open note" message={detail.message} onRetry={detail.retry} />;
  }
  if (!clock || detail.state === "loading") {
    return <p role="status">Opening note…</p>;
  }
  const note = detail.value;
  if (editing && note.canEdit) {
    return (
      <NoteEditor
        note={note}
        homes={homes}
        canShare={canShare}
        cancel={() => {
          edit(false);
        }}
        onSave={async (input) => {
          const saved = await noteApi.save(input);
          edit(false);
          done(saved.id);
        }}
      />
    );
  }
  return (
    <Reader
      note={note}
      timezone={clock.timezone}
      edit={() => {
        edit(true);
      }}
      removed={() => {
        done();
      }}
    />
  );
}
interface LibraryProps {
  notes: NoteView[];
  canShare: boolean;
  homes: NoteObject[];
  object?: NoteObject;
}
function HomeReviews({
  object,
  done,
}: {
  object: NoteObject | undefined;
  done: (id: string) => void;
}) {
  return (
    <>
      {object?.kind === "Connector" && object.canEdit && <AddField home={object.id} done={done} />}
      <PendingReviews home={object?.id} />
    </>
  );
}
function Library({ notes, canShare, homes, object }: LibraryProps) {
  const [filter, change] = useState<NoteFilter>({});
  const query = new URLSearchParams(useSearch());
  const requested = query.get("note");
  const matches = notes.filter((note) => matchesNote(note, filter));
  const working = useWorking(filter, object === undefined);
  const active = requested ?? matches[0]?.id ?? working.items[0]?.id;
  const open = (id?: string) => {
    navigate(contextPath(id, object?.id));
  };
  const done = (id?: string) => {
    reportWrote();
    change({});
    open(id);
  };
  return (
    <>
      <LibraryHeader {...{ object, homes, notes, open }} />
      <HomeReviews object={object} done={done} />
      <Filters
        filter={filter}
        notes={notes}
        change={(next) => {
          change(next);
          if (requested !== null) {
            navigate(contextPath(undefined, object?.id), { replace: true });
          }
        }}
      />
      <div className="grid min-w-0 items-start gap-5 md:grid-cols-[minmax(260px,30%)_minmax(0,1fr)]">
        <NoteRows notes={matches} active={active} open={open} working={working} />
        <ActiveReader {...{ active, working, open, object, homes, canShare, done }} />
      </div>
    </>
  );
}

export function ContextPage(): ReactNode {
  usePageTitle("Context");
  const id = new URLSearchParams(useSearch()).get("object");
  const load = useCurrent(noteApi.list);
  const homes = useCurrent(noteApi.homes);
  if (
    load.state !== "failed" &&
    homes.state !== "failed" &&
    (load.state === "loading" || homes.state === "loading")
  ) {
    return <Dipping label="Opening Context…" />;
  }
  return (
    <main className="mx-auto flex w-full min-w-0 max-w-[1500px] flex-1 flex-col gap-5 px-8 pt-6 pb-16">
      {load.state === "failed" && (
        <CardError message={load.message} heading="Can’t open Context" onRetry={load.retry} />
      )}
      {homes.state === "failed" && (
        <CardError heading="Can’t open items" message={homes.message} onRetry={homes.retry} />
      )}
      {load.state === "loaded" &&
        homes.state === "loaded" &&
        (id === null ? (
          <Library {...load.value} homes={homes.value} />
        ) : (
          <ObjectPage id={id} key={id}>
            {({ object, owned }) => (
              <Library
                notes={owned}
                canShare={load.value.canShare}
                homes={homes.value}
                object={object}
              />
            )}
          </ObjectPage>
        ))}
    </main>
  );
}

function LibraryHeader({
  object,
  homes,
  notes,
  open,
}: {
  object: NoteObject | undefined;
  homes: NoteObject[];
  notes: NoteView[];
  open: (id: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      {object === undefined ? (
        <>
          <h1 className="mr-auto text-[28px] font-bold tracking-tight">Context</h1>
          <Button variant="ghost" asChild>
            <Link href={pathOf({ page: "context-health" })}>
              <ClipboardCheck /> Context health
            </Link>
          </Button>
          <PickObject homes={homes} />
          <DownloadNote />
        </>
      ) : (
        <h2 className="mr-auto text-lg font-semibold">Owned notes · {notes.length}</h2>
      )}
      {(object === undefined || object.canEdit) && (
        <Button
          onClick={() => {
            open("new");
          }}
        >
          <Plus /> New note
        </Button>
      )}
    </div>
  );
}

interface ActiveProps extends PaneProps {
  active: string | undefined;
  working: ReturnType<typeof useWorking>;
  open: (id?: string) => void;
  object: NoteObject | undefined;
}
function ActiveReader({ active, working, open, object, homes, canShare, done }: ActiveProps) {
  const lead = working.items.find((row) => row.id === active);
  return (
    <section className="min-w-0 rounded-card bg-card p-6 shadow-card">
      {lead ? (
        <WorkingReader key={lead.id} note={lead} timezone={working.timezone} done={done} />
      ) : active?.startsWith("working:") === true ? (
        <p role="status">
          {working.busy ? "Checking access…" : "This working note is no longer available."}
        </p>
      ) : active === "new" ? (
        <NoteEditor
          homes={homes}
          initial={{ ...blankNote(), home: object?.id ?? "personal" }}
          canShare={canShare}
          onSave={async (input) => {
            const saved = await noteApi.save(input);
            done(saved.id);
          }}
          cancel={() => {
            open();
          }}
        />
      ) : active === undefined ? (
        <p className="text-sm text-fg-2">
          Start a new note or import Markdown to keep useful context here.
        </p>
      ) : (
        <OpenNote homes={homes} key={active} id={active} canShare={canShare} done={done} />
      )}
    </section>
  );
}
