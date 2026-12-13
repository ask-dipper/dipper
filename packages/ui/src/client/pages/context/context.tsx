import { matchesNote, type NoteFilter, type NoteView, type NoteInput } from "@dipper/core/browser";
import { ArrowLeft, Plus } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { api } from "../../api.ts";
import { useClock } from "../../data/clock.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { useLoad } from "../../data/load.ts";
import { usePageTitle } from "../../states/title.ts";
import { CardError } from "../../states/tile-states.tsx";
import { Link, navigate, useSearch } from "../../navigation/router.tsx";
import { discoverPath } from "../discover/catalogue-api.ts";
import { noteApi, contextPath } from "./notes-api.ts";
import { NoteEditor } from "./editor.tsx";
import { Reader, DownloadNote } from "./reader.tsx";
import { Filters, NoteRows } from "./filters.tsx";

interface PaneProps {
  canShare: boolean;
  done: (id?: string) => void;
}
export function OpenNote({ id, canShare, done }: PaneProps & { id: string }): ReactNode {
  const [editing, edit] = useState(false);
  const clock = useClock(api);
  const detail = useLoad(useCallback(async (signal: AbortSignal) => noteApi.get(id, signal), [id]));
  if (detail.state === "failed") {
    return <CardError heading="Can’t open note" message={detail.message} onRetry={detail.retry} />;
  }
  if (!clock || detail.state === "loading") {
    return <p role="status">Opening note…</p>;
  }
  const note = detail.value;
  if (editing) {
    return (
      <NoteEditor
        note={note}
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
export function CreateNote({
  canShare,
  done,
  cancel,
  initial,
}: PaneProps & { cancel: () => void; initial?: NoteInput }): ReactNode {
  return (
    <NoteEditor
      canShare={canShare}
      {...(initial === undefined ? {} : { initial })}
      cancel={cancel}
      onSave={async (input) => {
        const saved = await noteApi.save(input);
        done(saved.id);
      }}
    />
  );
}

function Library({ notes, canShare }: { notes: NoteView[]; canShare: boolean }) {
  const [filter, change] = useState<NoteFilter>({});
  const requested = new URLSearchParams(useSearch()).get("note");
  const matches = notes.filter((note) => matchesNote(note, filter));
  const active = requested ?? matches[0]?.id;
  const open = (id?: string) => {
    navigate(contextPath(id));
  };
  const done = (id?: string) => {
    reportWrote();
    change({});
    open(id);
  };
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-[28px] font-bold tracking-tight">Context</h1>
        <DownloadNote />
        <Button
          onClick={() => {
            open("new");
          }}
        >
          <Plus /> New note
        </Button>
      </div>
      <Filters
        filter={filter}
        notes={notes}
        change={(next) => {
          change(next);
          if (requested !== null) {
            navigate(contextPath(), { replace: true });
          }
        }}
      />
      <div className="grid min-w-0 items-start gap-5 md:grid-cols-[minmax(260px,30%)_minmax(0,1fr)]">
        <NoteRows notes={matches} active={active} open={open} />
        <section className="min-w-0 rounded-card bg-card p-5 shadow-card sm:p-6">
          {active === "new" ? (
            <CreateNote
              canShare={canShare}
              done={done}
              cancel={() => {
                open();
              }}
            />
          ) : active === undefined ? (
            <p className="text-sm text-fg-2">
              Start a new note or import Markdown to keep useful context here.
            </p>
          ) : (
            <OpenNote key={active} id={active} canShare={canShare} done={done} />
          )}
        </section>
      </div>
    </>
  );
}

export function ContextPage(): ReactNode {
  usePageTitle("Context");
  const load = useLoad(noteApi.list);
  return (
    <main className="mx-auto flex w-full min-w-0 max-w-[1500px] flex-col gap-5 px-4 pt-6 pb-16 sm:px-8">
      <div className="flex items-center justify-between">
        <Button variant="ghost" asChild>
          <Link href={discoverPath()}>
            <ArrowLeft /> Back to Discover
          </Link>
        </Button>
      </div>
      {load.state === "loading" && <p role="status">Opening Context…</p>}
      {load.state === "failed" && (
        <CardError message={load.message} heading="Can’t open Context" onRetry={load.retry} />
      )}
      {load.state === "loaded" && <Library {...load.value} />}
    </main>
  );
}
