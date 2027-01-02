import type { ReactNode } from "react";
import type { InboxItem, InboxList, InboxMark } from "@dipper/core/browser";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { api as live } from "../../api.ts";
import { Pond } from "../../brand/pond.tsx";
import { useLoadSaves, type Send } from "../../data/ahead.ts";
import { reportInboxChanged, useAnswers, useInboxChanges } from "../../data/change-signal.ts";
import { useClock } from "../../data/clock.ts";
import { errorMessage, useLoad } from "../../data/load.ts";
import { useRefreshes } from "../../data/refresh.ts";
import { navigate } from "../../navigation/router.tsx";
import { isTyping } from "../../navigation/typing.ts";
import { Loaded } from "../../states/loaded.tsx";
import { Problem } from "../../states/problem.tsx";
import { usePageTitle } from "../../states/title.ts";
import { MessageList } from "./list.tsx";
import {
  sections,
  type Mailbox,
  type Mark,
  type OpenThread,
  type Reader,
  type View,
} from "./model.ts";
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
  const rows = useLoadSaves(useLoad(api.inboxList, { again }));
  return (
    <main className="flex h-[calc(100dvh-var(--chrome,3.5rem))] min-h-0 min-w-0">
      <Loaded load={rows.load}>
        {(list) =>
          clock ? (
            <Panes
              key={me}
              reader={{ me, api, clock }}
              list={list}
              open={open}
              onOpen={onOpen}
              send={rows.send}
            />
          ) : null
        }
      </Loaded>
    </main>
  );
}

interface PanesProps {
  readonly reader: Reader;
  readonly list: InboxList;
  readonly open: string | undefined;
  readonly onOpen: OpenThread;
  readonly send: Send<InboxList>;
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
  // Pin the desktop's initial choice so a refresh cannot replace the selected item.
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

/** Shows the item as marked in the list at once, and saves it. */
function useMark({ reader: { api }, send }: PanesProps): Mark {
  return useCallback<Mark>(
    async (to) =>
      send(
        (list) => ({
          ...list,
          items: list.items.map((row) =>
            row.id === to.id
              ? { ...row, done: to.done ?? row.done, unread: to.unread ?? row.unread }
              : row,
          ),
        }),
        async () => {
          await api.inboxMark(to);
          reportInboxChanged();
        },
      ),
    [api, send],
  );
}

function useMove(props: PanesProps) {
  const { onOpen } = props;
  const [undo, setUndo] = useState<Undo>();
  const [problem, setProblem] = useState<string>();
  const mark = useMark(props);
  const put = useCallback(
    (to: InboxMark, before?: Undo) => {
      setProblem(undefined);
      mark(to).catch((error: unknown) => {
        // A later move, of this item or another, can still be undone.
        setUndo((now) => (now === before ? undefined : now));
        setProblem(errorMessage(error));
      });
    },
    [mark],
  );
  const restore = useCallback(() => {
    if (undo) {
      put(undo);
      setUndo(undefined);
      onOpen(undo.id);
    }
  }, [undo, onOpen, put]);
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
    const before = { id, version, done, unread };
    put({ id, version, done: !done, unread: false }, before);
    setUndo(before);
    next();
  };
  const dismiss = () => {
    setProblem(undefined);
  };
  return { undo, move, mark, restore, problem, dismiss };
}

function Notice({ undo, restore, problem, dismiss }: ReturnType<typeof useMove>) {
  if (!undo && problem === undefined) {
    return null;
  }
  return (
    <div
      role="status"
      className="fixed bottom-5 left-5 z-40 flex max-w-[90vw] items-center gap-4 rounded-control border bg-card py-2 pr-2 pl-4 text-body shadow-pop"
    >
      <Problem text={problem} />
      {undo ? (
        <>
          {undo.done ? "Moved to your inbox" : "Moved to Done"}
          <Button size="sm" variant="ghost" aria-keyshortcuts="Meta+Z Control+Z" onClick={restore}>
            Undo
          </Button>
        </>
      ) : null}
      <Button
        variant="ghost"
        size="xs"
        onClick={dismiss}
        className={cn(problem === undefined && "hidden")}
      >
        Dismiss
      </Button>
    </div>
  );
}

function Empty({ view }: { readonly view: View }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <Pond />
      <div>
        <h2 className="text-title font-semibold tracking-tight">
          {view === "done" ? "Nothing here yet" : "All caught up"}
        </h2>
        <p className="mt-1 max-w-xs text-body text-fg-2">
          {view === "done"
            ? "Items you mark done will appear here."
            : "Reports, alerts and news will appear here."}
        </p>
      </div>
    </div>
  );
}

function Panes(props: PanesProps) {
  const { open, onOpen, list } = props;
  const reader = props.reader;
  const { selected, view, groups, onView, next } = useSelection(props);
  const moves = useMove(props);
  const close = () => {
    onOpen(undefined);
  };
  const current = list.items.find((row) => row.id === selected);
  const message = () => {
    if (selected === undefined) {
      return <Empty view={view} />;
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
        mark={moves.mark}
      />
    );
  };
  return (
    <>
      <section
        aria-label="Inbox"
        className={cn(
          "min-h-0 w-full shrink-0 flex-col border-line-strong bg-background lg:flex lg:w-[360px] lg:border-r",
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
