import type { ReactNode } from "react";
import type { InboxItem, InboxList, InboxPeople } from "@dipper/core/browser";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { api as live } from "../../api.ts";
import { Pond } from "../../brand/pond.tsx";
import { useAction } from "../../data/action.ts";
import { reportInboxChanged, useAnswers, useInboxChanges } from "../../data/change-signal.ts";
import { useClock } from "../../data/clock.ts";
import { useLoad, type Change } from "../../data/load.ts";
import { useRefreshes } from "../../data/refresh.ts";
import { navigate } from "../../navigation/router.tsx";
import { isTyping } from "../../navigation/typing.ts";
import { Loaded } from "../../states/loaded.tsx";
import { Problem } from "../../states/problem.tsx";
import { usePageTitle } from "../../states/title.ts";
import { inboxDrafts } from "./drafts.ts";
import { MessageList } from "./list.tsx";
import { sections, type Mailbox, type OpenThread, type Reader, type View } from "./model.ts";
import { NewMessage } from "./new.tsx";
import { InboxSettings } from "./settings.tsx";
import { Thread } from "./thread.tsx";

interface Props {
  readonly me: string;
  readonly open?: string | undefined;
  readonly onOpen?: OpenThread;
  readonly api?: Mailbox;
}

const go: OpenThread = (id) => {
  navigate(id !== undefined ? `/inbox/${encodeURIComponent(id)}` : "/inbox");
};

export function InboxPage({ me, open, onOpen = go, api = live }: Props): ReactNode {
  usePageTitle("Inbox");
  const clock = useClock(api);
  const again = useRefreshes(15000) + useInboxChanges() + useAnswers();
  const rows = useLoad(api.inboxList, { again });
  const people = useLoad(api.inboxPeople);
  return (
    <main className="flex h-[calc(100dvh-var(--chrome,3.5rem))] min-h-0 min-w-0">
      <Loaded load={rows}>
        {(list) => (
          <Loaded load={people}>
            {(directory: InboxPeople) =>
              clock ? (
                <Panes
                  key={me}
                  reader={{ me, api, directory, clock }}
                  list={list}
                  open={open}
                  onOpen={onOpen}
                  change={rows.change}
                />
              ) : null
            }
          </Loaded>
        )}
      </Loaded>
    </main>
  );
}

interface PanesProps {
  readonly reader: Omit<Reader, "drafts">;
  readonly list: InboxList;
  readonly open: string | undefined;
  readonly onOpen: OpenThread;
  readonly change: Change<InboxList>;
}

function watch(resize: () => void) {
  window.addEventListener("resize", resize);
  return () => {
    window.removeEventListener("resize", resize);
  };
}
const wide = () => window.innerWidth >= 1024;

/** Which list shows, and a way to choose the other. Opening a thread shows the list it is in. */
function useView({ items }: InboxList, open: string | undefined) {
  const [view, setView] = useState<View>("inbox");
  const [placed, setPlaced] = useState<string>();
  const active = items.find((row) => row.id === open);
  // The list stays if the thread moves to Done while it is open, as an answered question does.
  if (placed !== open && (active !== undefined || open === undefined)) {
    setPlaced(open);
    if (active !== undefined) {
      setView(active.done ? "done" : "inbox");
    }
  }
  return [view, setView] as const;
}

function useSelection({ reader, list, open, onOpen }: PanesProps) {
  const desktop = useSyncExternalStore(watch, wide);
  const [view, setView] = useView(list, open);
  const groups = sections(list.items, view, reader.clock);
  const order = groups.flatMap((group) => group.rows.map(({ id }) => id));
  // Pin the desktop's initial choice so a refresh cannot replace a half-written reply.
  const [reading, setReading] = useState<string>();
  const automatic = reading !== undefined && order.includes(reading) ? reading : order[0];
  const selected = open ?? (desktop ? automatic : undefined);
  if (reading !== selected) {
    setReading(selected);
  }
  const onView = (next: View) => {
    setView(next);
    onOpen(undefined);
  };
  const next = () => {
    const index = order.indexOf(selected ?? "");
    onOpen(desktop ? (order[index + 1] ?? order[index - 1]) : undefined);
  };
  return { selected, groups, view, onView, next };
}

type Undo = Pick<InboxItem, "id" | "version" | "unread" | "done">;
function useUndoKey(undo: Undo | undefined, restore: () => void) {
  useEffect(() => {
    if (!undo) {
      return undefined;
    }
    function key(event: KeyboardEvent) {
      if (
        event.key === "z" &&
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !isTyping(event.target)
      ) {
        event.preventDefault();
        restore();
      }
    }
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
    };
  }, [restore, undo]);
}

function useMove({ reader: { api }, change, onOpen }: PanesProps) {
  const [undo, setUndo] = useState<Undo>();
  const action = useAction({ again: true });
  const mark = useCallback(
    async (patch: Undo) => {
      const fresh = await api.inboxMark(patch);
      change((old) => ({
        ...old,
        items: old.items.map((row) =>
          row.id === patch.id ? { ...row, done: fresh.done, unread: fresh.unread } : row,
        ),
      }));
      reportInboxChanged();
    },
    [api, change],
  );
  const restore = useCallback(() => {
    if (!undo) {
      return;
    }
    action.run(async () => {
      await mark(undo);
      setUndo(undefined);
      onOpen(undo.id);
    });
  }, [action, undo, onOpen, mark]);
  useEffect(() => {
    if (!undo) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setUndo(undefined);
    }, 8000);
    return () => {
      clearTimeout(timer);
    };
  }, [undo]);
  useUndoKey(undo, restore);
  const move = (item: InboxItem, next: () => void) => {
    const { id, version, done, unread } = item;
    action.run(async () => {
      await mark({ id, version, done: !done, unread: false });
      setUndo({ id, version, done, unread });
      next();
    });
  };
  return { undo, move, restore, action };
}

function Notice({ undo, restore, action }: ReturnType<typeof useMove>) {
  if (!undo && action.problem === undefined) {
    return null;
  }
  return (
    <div
      role="status"
      className="fixed bottom-5 left-5 z-40 flex max-w-[90vw] items-center gap-4 rounded-control border bg-card py-2 pr-2 pl-4 text-sm shadow-pop"
    >
      <Problem text={action.problem} />
      {undo ? (
        <>
          {undo.done ? "Moved to your inbox" : "Moved to Done"}
          <Button
            size="sm"
            variant="ghost"
            aria-keyshortcuts="Meta+Z Control+Z"
            disabled={action.busy}
            onClick={restore}
          >
            Undo
          </Button>
        </>
      ) : null}
      <Button
        variant="ghost"
        size="xs"
        onClick={action.clear}
        className={cn(action.problem === undefined && "hidden")}
      >
        Dismiss
      </Button>
    </div>
  );
}

function Empty({ view, onOpen }: { readonly view: View; readonly onOpen: OpenThread }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <Pond />
      <div>
        <h2 className="text-[18px] font-semibold tracking-tight">
          {view === "done" ? "Nothing here yet" : "All caught up"}
        </h2>
        <p className="mt-1 max-w-xs text-[13.5px] text-fg-2">
          {view === "done"
            ? "Messages you mark done will appear here."
            : "Messages, routine reports and alerts will appear here."}
        </p>
      </div>
      {view === "inbox" ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            onOpen("new");
          }}
        >
          Write a message
        </Button>
      ) : null}
    </div>
  );
}

function Panes(props: PanesProps) {
  const { open, onOpen, list } = props;
  const [drafts] = useState(inboxDrafts);
  const reader = { ...props.reader, drafts };
  const { selected, view, groups, onView, next } = useSelection(props);
  const moves = useMove(props);
  const close = () => {
    onOpen(undefined);
  };
  const current = list.items.find((row) => row.id === selected);
  const message = () => {
    if (selected === "new") {
      return <NewMessage reader={reader} onOpen={onOpen} />;
    }
    if (selected === "settings") {
      return <InboxSettings reader={reader} onClose={close} />;
    }
    if (selected === undefined) {
      return <Empty view={view} onOpen={onOpen} />;
    }
    return (
      <Thread
        key={selected}
        id={selected}
        reader={reader}
        version={current?.version}
        onClose={close}
        onMove={(item) => {
          moves.move(item, next);
        }}
        onRemoved={next}
        moving={moves.action.busy}
      />
    );
  };
  return (
    <>
      <section
        aria-label="Inbox"
        className={cn(
          "min-h-0 w-full shrink-0 flex-col border-r border-line-strong bg-background lg:flex lg:w-[360px]",
          open !== undefined ? "hidden" : "flex",
        )}
      >
        <MessageList {...{ ...reader, groups, selected, view, onOpen, onView }} />
      </section>
      <div
        className={cn(
          "min-h-0 min-w-0 flex-1 flex-col bg-card lg:flex",
          open !== undefined ? "flex" : "hidden",
        )}
      >
        {message()}
      </div>
      <Notice {...moves} />
    </>
  );
}
