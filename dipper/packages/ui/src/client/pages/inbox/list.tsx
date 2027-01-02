import { useRef, type KeyboardEvent, type ReactNode } from "react";
import type { InboxRow } from "@dipper/core/browser";
import {
  BellIcon,
  Clock3Icon,
  MailIcon,
  MessageSquareIcon,
  SearchXIcon,
  SparklesIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { When } from "../../components/as-of-time.tsx";
import { Segmented } from "../../components/segmented.tsx";
import { STATUS_CHIP } from "../../components/status-chip.tsx";
import type { Clock } from "../../data/clock.ts";
import { type OpenThread, type View, who, type sections } from "./model.ts";

interface ListProps {
  readonly me: string;
  readonly view: View;
  readonly groups: ReturnType<typeof sections>;
  readonly clock: Clock;
  readonly selected: string | undefined;
  readonly onOpen: OpenThread;
  readonly onView: (view: View) => void;
}

function source(row: InboxRow, me: string) {
  if (row.source === "alert") {
    return "Alert";
  }
  if (row.source === "routine") {
    return "Routine";
  }
  if (row.source === "news") {
    return "New in Dipper";
  }
  if (row.source === "comment") {
    return "Comment";
  }
  if (row.source === "gap") {
    return "Missing data";
  }
  if (row.source === "work") {
    return "Dipper";
  }
  return row.starter === me ? "Requested by you" : `Requested by ${who(row.starter, me)}`;
}

const ICONS: Readonly<Partial<Record<InboxRow["source"], LucideIcon>>> = {
  routine: Clock3Icon,
  alert: BellIcon,
  chat: UsersIcon,
  news: SparklesIcon,
  gap: SearchXIcon,
  comment: MessageSquareIcon,
};

function Source({ row }: { readonly row: InboxRow }) {
  const Icon = ICONS[row.source] ?? MailIcon;
  return (
    <span
      aria-hidden
      className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-control bg-sunken text-fg-2"
    >
      <Icon className="size-4" />
    </span>
  );
}

function openAlong(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
    return;
  }
  const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-row]")];
  const index = rows.findIndex((row) => row === event.target);
  const next = rows[index + (event.key === "ArrowDown" ? 1 : -1)];
  if (next && index >= 0) {
    event.preventDefault();
    next.focus();
    next.click();
  }
}

/**
 * Open on primary mouse press so a live reorder before mouseup can't drop the click. Then no click
 * comes, so a later one from the keyboard, which has no press and a detail of 0, still opens.
 */
function useRowOpen(id: string, onOpen: OpenThread) {
  const openedOnPress = useRef(false);
  return {
    onPointerDown: (event: { readonly pointerType: string; readonly button: number }) => {
      openedOnPress.current = event.pointerType === "mouse" && event.button === 0;
      if (openedOnPress.current) {
        onOpen(id);
      }
    },
    onClick: ({ detail }: { readonly detail: number }) => {
      if (detail === 0 || !openedOnPress.current) {
        onOpen(id);
      }
    },
  };
}

function Row({
  row,
  me,
  clock,
  selected,
  onOpen,
}: Pick<ListProps, "me" | "clock" | "selected" | "onOpen"> & { readonly row: InboxRow }) {
  const active = selected === row.id;
  const loud = row.unread || row.needsAnswer;
  const press = useRowOpen(row.id, onOpen);
  return (
    <li>
      <button
        type="button"
        data-row
        aria-current={active || undefined}
        {...press}
        className={cn(
          "flex w-full min-w-0 items-start gap-3 rounded-control px-2.5 py-3 text-left transition-colors hover:bg-hover -outline-offset-3",
          active && "bg-selected hover:bg-selected",
        )}
      >
        <Source row={row} />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-start gap-2">
            <span
              className={cn(
                "line-clamp-2 min-w-0 flex-1 text-body leading-5 wrap-anywhere",
                loud || active ? "font-semibold" : "font-medium text-fg-2",
              )}
            >
              {row.subject}
            </span>
            {row.unread ? (
              <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand">
                <span className="sr-only">Unread</span>
              </span>
            ) : null}
          </span>
          <span className="truncate text-label text-fg-2">{row.preview}</span>
          <span className="flex gap-1 text-caption text-fg-3">
            <span className="truncate">{source(row, me)}</span>
            <span aria-hidden>·</span>
            <span className="shrink-0 tabular-nums">
              <When clock={clock} at={row.updatedAt} />
            </span>
          </span>
        </span>
      </button>
    </li>
  );
}

const VIEWS = [
  { value: "inbox", label: "Inbox" },
  { value: "done", label: "Done" },
] as const;

function Toolbar({ view, onView }: ListProps) {
  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-2 px-4">
      <h1 className="sr-only">Inbox</h1>
      <Segmented<View> look="range" label="Show" choices={VIEWS} value={view} onChange={onView} />
    </header>
  );
}

export function MessageList(props: ListProps): ReactNode {
  const { groups } = props;
  return (
    <>
      <Toolbar {...props} />
      <div
        role="group"
        aria-label="Inbox items"
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-4"
        onKeyDown={openAlong}
      >
        {!groups.length ? <p className="px-2.5 py-4 text-body text-fg-2">No items.</p> : null}
        {groups.map(({ title, rows }) => (
          <section aria-label={title} className="not-first:mt-5" key={title}>
            <h2 className="sticky top-0 z-1 flex items-center gap-2 bg-background px-2.5 py-2 text-label font-semibold">
              {title}
              {title === "Needs you" ? (
                <span className={cn(STATUS_CHIP, "bg-warning-bg text-warning tabular-nums")}>
                  {rows.length}
                </span>
              ) : null}
            </h2>
            <ul className="flex flex-col gap-0.5">
              {rows.map((row) => (
                <Row key={row.id} {...props} row={row} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
