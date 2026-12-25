import type { ReactNode } from "react";
import type { InboxRow } from "@dipper/core/browser";
import {
  BellIcon,
  Clock3Icon,
  MailIcon,
  Settings2Icon,
  SquarePenIcon,
  UsersIcon,
  PackageIcon,
  WorkflowIcon,
} from "lucide-react";
import type { KeyboardEvent } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { When } from "../../components/as-of-time.tsx";
import { Segmented } from "../../components/segmented.tsx";
import { STATUS_CHIP } from "../../components/status-chip.tsx";
import type { Clock } from "../../data/clock.ts";
import { shortList } from "./audience.tsx";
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

/** What sent a message that no person did. */
const SENDERS = {
  alert: { word: "Alert", icon: BellIcon },
  routine: { word: "Routine", icon: Clock3Icon },
  workflow: { word: "Workflow", icon: WorkflowIcon },
  order: { word: "Order", icon: PackageIcon },
} as const;

function source(row: InboxRow, me: string) {
  if (row.source !== "message") {
    return SENDERS[row.source].word;
  }
  if (row.participants.length > 3) {
    return `${who(row.starter, me)} · ${String(row.participants.length)} people`;
  }
  const others = row.participants.filter((person) => person !== me);
  return others.length ? shortList(others.map((person) => who(person, me))) : "Note to yourself";
}

function Source({ row, me }: { readonly row: InboxRow; readonly me: string }) {
  const person = row.participants.find((p) => p !== me);
  const people = row.participants.length > 2 ? UsersIcon : MailIcon;
  const Icon = row.source === "message" ? people : SENDERS[row.source].icon;
  const direct = person !== undefined && row.participants.length === 2;
  return (
    <span
      aria-hidden
      className={cn(
        "mt-0.5 flex size-8 shrink-0 items-center justify-center bg-sunken text-[13px] font-semibold text-fg-2",
        direct ? "rounded-full bg-brand-tint text-brand-strong" : "rounded-lg",
      )}
    >
      {direct ? person.charAt(0).toUpperCase() : <Icon className="size-4" />}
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

function Row({
  row,
  me,
  clock,
  selected,
  onOpen,
}: Pick<ListProps, "me" | "clock" | "selected" | "onOpen"> & { readonly row: InboxRow }) {
  const active = selected === row.id;
  const loud = row.unread || row.needsAnswer;
  return (
    <li>
      <button
        type="button"
        data-row
        aria-current={active || undefined}
        onClick={() => {
          onOpen(row.id);
        }}
        className={cn(
          "flex w-full min-w-0 items-start gap-3 rounded-control px-2.5 py-3 text-left outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          active && "bg-selected hover:bg-selected",
        )}
      >
        <Source row={row} me={me} />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-start gap-2">
            <span
              className={cn(
                "line-clamp-2 min-w-0 flex-1 text-[14px] leading-5 wrap-anywhere",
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
          <span className="truncate text-[13px] text-fg-2">{row.preview}</span>
          <span className="flex gap-1 text-[12.5px] text-fg-3">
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

function Toolbar({ view, onView, onOpen }: ListProps) {
  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-2 px-4">
      <h1 className="sr-only">Inbox</h1>
      <Segmented<View> look="range" label="Show" choices={VIEWS} value={view} onChange={onView} />
      <div className="flex gap-1">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Inbox settings"
          title="Inbox settings"
          onClick={() => {
            onOpen("settings");
          }}
        >
          <Settings2Icon />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="New message"
          title="New message"
          onClick={() => {
            onOpen("new");
          }}
        >
          <SquarePenIcon />
        </Button>
      </div>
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
        aria-label="Messages"
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-4"
        onKeyDown={openAlong}
      >
        {!groups.length ? (
          <p className="px-2.5 py-4 text-[13.5px] text-fg-2">No messages.</p>
        ) : null}
        {groups.map(({ title, rows }) => (
          <section aria-label={title} className="not-first:mt-5" key={title}>
            <h2 className="sticky top-0 z-1 flex items-center gap-2 bg-background px-2.5 py-2 text-[13px] font-semibold">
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
