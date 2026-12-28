// One conversation list for Recent and the sidebar
// (concept/chat.md): searchable, filterable by routines, grouped by day, with row actions.
import type { ConversationSummary } from "@dipper/agent/browser";
import { daysBetween, isRoutineKey, todayIn, type RoutineView } from "@dipper/core/browser";
import {
  ChevronDownIcon,
  HashIcon,
  HistoryIcon,
  LogOutIcon,
  Trash2Icon,
  UsersIcon,
  MoreHorizontalIcon,
  RepeatIcon,
} from "lucide-react";
import { memo, useMemo, useState, type ReactNode, type KeyboardEvent } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { MENU, MENU_ITEM } from "../components/more-menu.tsx";
import { SearchBox } from "../components/search-box.tsx";
import { StatusChip } from "../components/status-chip.tsx";
import { sinceText } from "../data/when.ts";
import { PLAIN_LOOK, useAnswerTools } from "./answer-tools.ts";
import type { ChatController } from "./chat-controller.ts";
import { isGuest } from "./sharing.ts";
import { UnreadDot } from "./unread.tsx";
import { WaitingMark } from "./waiting.tsx";

/** Arrow keys move directly between conversations. Tab still reaches each row's actions. */
function moveFocus(event: KeyboardEvent<HTMLElement>): void {
  if (event.defaultPrevented || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) {
    return;
  }
  const nav = event.currentTarget;
  const targets = Array.from(nav.querySelectorAll<HTMLElement>("input, [data-conversation]"));
  const index = targets.findIndex((target) => target === event.target);
  if (index < 0) {
    return;
  }
  event.preventDefault();
  targets.at(event.key === "ArrowDown" ? index + 1 : index - 1)?.focus();
}

export const Recent = memo(function Recent(props: ChatSidebarProps): ReactNode {
  const [open, setOpen] = useState(false);
  const hasUnread = props.conversations.some(({ id, unread }) => unread && id !== props.current);
  return (
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={hasUnread ? "Recent, unread reply" : "Recent"}
          title="Recent conversations"
          className="relative transition-colors @max-[21rem]/chat-header:w-8 @max-[21rem]/chat-header:px-0 @max-[21rem]/chat-header:has-[>svg]:px-0"
        >
          <HistoryIcon aria-hidden className="hidden @max-[21rem]/chat-header:block" />
          <span className="@max-[21rem]/chat-header:hidden">Recent</span>
          {hasUnread ? (
            <span
              aria-hidden
              className="@max-[21rem]/chat-header:absolute @max-[21rem]/chat-header:top-1 @max-[21rem]/chat-header:right-1"
            >
              <UnreadDot />
            </span>
          ) : null}
          <ChevronDownIcon aria-hidden className="@max-[21rem]/chat-header:hidden" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label="Recent conversations"
        align="end"
        sideOffset={6}
        collisionPadding={8}
        className="w-80 max-w-[calc(100vw-1rem)] overflow-hidden p-0"
      >
        <ChatSidebar
          {...props}
          popup
          select={(id) => {
            setOpen(false);
            props.select(id);
          }}
          onRemove={(id) => {
            setOpen(false);
            props.onRemove(id);
          }}
        />
      </PopoverContent>
    </Popover>
  );
});

type DateGroup = "Today" | "Yesterday" | "Earlier";
type FilterKind = "all" | "routines";

const DATE_GROUPS: readonly DateGroup[] = ["Today", "Yesterday", "Earlier"];

/** A conversation's name in the list: its first message, or "New chat" before one. */
const nameOf = (title: string): string => (title === "" ? "New chat" : title);

/** Which day bucket `updatedAt` falls into, in the client's time zone. */
function groupOf(updatedAt: string, today: string, timezone: string): DateGroup {
  const date = new Date(updatedAt);
  if (Number.isNaN(date.getTime())) {
    return "Earlier";
  }
  const days = daysBetween(todayIn(timezone, date), today);
  if (days <= 0) {
    return "Today";
  }
  return days === 1 ? "Yesterday" : "Earlier";
}

/** The mark beside a conversation others are in, with words for a screen reader. */
function SharedMark({
  conversation: { owner, shared },
}: {
  readonly conversation: ConversationSummary;
}): ReactNode {
  const by = owner !== undefined && isRoutineKey(owner) ? "the workspace" : (owner ?? "you");
  return owner === undefined && shared !== true ? null : (
    <span className="flex shrink-0 items-center" title={`Shared by ${by}`}>
      <UsersIcon aria-hidden className="size-3.5 text-fg-3" />
      <span className="sr-only">Shared chat</span>
    </span>
  );
}

function RowMenu({
  id,
  title,
  onCopyId,
  guest,
  onRemove,
}: {
  readonly id: string;
  readonly title: string;
  readonly onCopyId: ((id: string) => void) | undefined;
  readonly guest: boolean;
  readonly onRemove: (id: string) => void;
}): ReactNode {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`More actions for ${title}`}
          className="absolute top-1.5 right-1 flex size-6 items-center justify-center rounded-md text-fg-3 transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100 hover:bg-hover hover:text-foreground focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:hover)]:opacity-0"
        >
          <MoreHorizontalIcon aria-hidden="true" className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={MENU}>
        {onCopyId === undefined ? null : (
          <DropdownMenuItem
            className={MENU_ITEM}
            onSelect={() => {
              onCopyId(id);
            }}
          >
            <HashIcon /> Copy conversation ID
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          className={MENU_ITEM}
          onSelect={() => {
            onRemove(id);
          }}
        >
          {guest ? (
            <>
              <LogOutIcon /> Leave chat…
            </>
          ) : (
            <>
              <Trash2Icon /> Remove from history…
            </>
          )}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface SidebarRowProps {
  readonly conversation: ConversationSummary;
  readonly active: boolean;
  readonly routine: RoutineView | undefined;
  readonly when: string;
  readonly onSelect: (id: string) => void;
  readonly onReadAhead: (id: string) => void;
  readonly onRemove: (id: string) => void;
  readonly onCopyId: ((id: string) => void) | undefined;
}

function RowTitle({
  title,
  routine,
  bold,
}: {
  readonly title: string;
  readonly routine: RoutineView | undefined;
  readonly bold: boolean;
}): ReactNode {
  return (
    <div className="flex items-center gap-1.5">
      {routine === undefined ? null : (
        <>
          <RepeatIcon aria-hidden="true" className="size-3 shrink-0 text-fg-2" />
          <span className="sr-only">Recurring routine</span>
        </>
      )}
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-label leading-snug text-foreground",
          bold ? "font-semibold" : "font-normal",
        )}
      >
        {title}
      </span>
    </div>
  );
}

const SidebarRow = memo(function SidebarRow({
  conversation,
  active,
  routine,
  when,
  onSelect,
  onReadAhead,
  onRemove,
  onCopyId,
}: SidebarRowProps): ReactNode {
  const { id, unread, waiting } = conversation;
  const title = nameOf(conversation.title);
  const showUnread = unread && !active;
  const prefetch = (): void => {
    onReadAhead(id);
  };
  return (
    <div
      className={cn(
        "group/row relative flex items-center rounded-md transition-colors",
        active
          ? "bg-selected text-foreground ring-1 ring-water/25"
          : "text-foreground hover:bg-hover",
      )}
    >
      <button
        type="button"
        data-conversation=""
        aria-current={active ? "true" : undefined}
        onFocus={prefetch}
        onMouseEnter={prefetch}
        onClick={() => {
          onSelect(id);
        }}
        className="flex min-w-0 flex-1 items-start gap-2 rounded-md px-2.5 py-2 pr-7 text-left"
      >
        <div className="min-w-0 flex-1">
          <RowTitle title={title} routine={routine} bold={active || showUnread} />
          <div className="mt-0.5 flex items-center gap-1.5 text-caption text-fg-2">
            <span className="tabular-nums">{when}</span>
            {routine?.state === "paused" ? (
              <StatusChip tone="bg-warning-bg text-warning">Paused</StatusChip>
            ) : null}
          </div>
        </div>
        <div className="mt-1 flex shrink-0 items-center gap-1.5">
          <SharedMark conversation={conversation} />
          {waiting === true ? <WaitingMark /> : null}
          {showUnread ? <UnreadDot /> : null}
        </div>
      </button>
      <RowMenu
        {...{ id, title }}
        guest={isGuest(conversation)}
        onCopyId={onCopyId}
        onRemove={onRemove}
      />
    </div>
  );
});

function FilterTabs({
  filter,
  onFilter,
}: {
  readonly filter: FilterKind;
  readonly onFilter: (next: FilterKind) => void;
}): ReactNode {
  return (
    <div
      role="group"
      aria-label="Conversation filter"
      className="flex rounded-md border border-border bg-sunken p-0.5 text-caption"
    >
      {(
        [
          ["all", "All"],
          ["routines", "Routines"],
        ] as const
      ).map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={filter === value}
          onClick={() => {
            onFilter(value);
          }}
          className={cn(
            "flex-1 rounded-md py-1 font-medium transition-colors",
            filter === value
              ? "bg-card text-foreground shadow-card ring-1 ring-border/70"
              : "text-fg-2 hover:text-foreground",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function groupByDay(
  conversations: readonly ConversationSummary[],
  today: string,
  timezone: string,
): Record<DateGroup, ConversationSummary[]> {
  const grouped: Record<DateGroup, ConversationSummary[]> = {
    Today: [],
    Yesterday: [],
    Earlier: [],
  };
  for (const conversation of conversations) {
    grouped[groupOf(conversation.updatedAt, today, timezone)].push(conversation);
  }
  return grouped;
}

function GroupedList({
  conversations,
  current,
  routines,
  now,
  timezone,
  onSelect,
  onReadAhead,
  onRemove,
  onCopyId,
}: {
  readonly conversations: readonly ConversationSummary[];
  readonly current: string | undefined;
  readonly routines: ReadonlyMap<string, RoutineView> | undefined;
  readonly now: Date;
  readonly timezone: string;
  readonly onSelect: (id: string) => void;
  readonly onReadAhead: (id: string) => void;
  readonly onRemove: (id: string) => void;
  readonly onCopyId: ((id: string) => void) | undefined;
}): ReactNode {
  const today = todayIn(timezone, now);
  const buckets = useMemo(
    () => groupByDay(conversations, today, timezone),
    [conversations, today, timezone],
  );
  return (
    <div className="flex flex-col gap-3">
      {DATE_GROUPS.map((group) => {
        const items = buckets[group];
        if (items.length === 0) {
          return null;
        }
        return (
          <div key={group} className="flex flex-col gap-0.5">
            <div className="px-2.5 pt-1 pb-0.5 text-badge font-semibold tracking-wide text-fg-2 uppercase">
              {group}
            </div>
            {items.map((conversation) => (
              <SidebarRow
                key={conversation.id}
                conversation={conversation}
                active={conversation.id === current}
                routine={routines?.get(conversation.id)}
                when={sinceText(conversation.updatedAt, now, timezone)}
                onSelect={onSelect}
                onReadAhead={onReadAhead}
                onRemove={onRemove}
                onCopyId={onCopyId}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}

interface ChatSidebarProps extends Pick<
  ChatController,
  "conversations" | "current" | "select" | "readAhead"
> {
  readonly routines: ReadonlyMap<string, RoutineView> | undefined;
  readonly onRemove: (id: string) => void;
  readonly onCopyId: ((id: string) => void) | undefined;
  readonly now?: Date | undefined;
  readonly popup?: boolean;
}

function filterConversations(
  conversations: readonly ConversationSummary[],
  filter: FilterKind,
  query: string,
  routines: ReadonlyMap<string, RoutineView> | undefined,
): readonly ConversationSummary[] {
  const trimmed = query.trim().toLowerCase();
  return conversations.filter((conversation) => {
    if (filter === "routines" && routines?.has(conversation.id) !== true) {
      return false;
    }
    return trimmed === "" || nameOf(conversation.title).toLowerCase().includes(trimmed);
  });
}

export const ChatSidebar = memo(function ChatSidebar({
  conversations,
  current,
  routines,
  select,
  readAhead,
  onRemove,
  onCopyId,
  now,
  popup = false,
}: ChatSidebarProps): ReactNode {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterKind>("all");
  const { look } = useAnswerTools();
  const timezone = look.state === "loaded" ? look.value.timezone : PLAIN_LOOK.timezone;
  const clockNow = now ?? new Date();
  const hasRoutines = routines !== undefined && routines.size > 0;
  const activeFilter: FilterKind = hasRoutines ? filter : "all";
  const visible = useMemo(
    () => filterConversations(conversations, activeFilter, query, routines),
    [conversations, activeFilter, query, routines],
  );

  return (
    <nav
      aria-label="Your conversations"
      onKeyDown={moveFocus}
      className={cn(
        "flex min-h-0 flex-col",
        popup
          ? "max-h-[min(26rem,var(--radix-popover-content-available-height))]"
          : "w-[248px] shrink-0 border-r border-border bg-card",
      )}
    >
      <div className="flex shrink-0 flex-col gap-2 px-2.5 py-2.5">
        <SearchBox label="Filter chats" words={query} onWords={setQuery} size="small" />
        {hasRoutines ? <FilterTabs filter={activeFilter} onFilter={setFilter} /> : null}
      </div>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain px-2 pb-3">
        {visible.length === 0 ? (
          <p className="px-2.5 py-6 text-center text-caption text-fg-2">
            {conversations.length === 0 ? "No conversations yet." : "No matching conversations."}
          </p>
        ) : (
          <GroupedList
            conversations={visible}
            current={current}
            routines={routines}
            now={clockNow}
            timezone={timezone}
            onSelect={select}
            onReadAhead={readAhead}
            onRemove={onRemove}
            onCopyId={onCopyId}
          />
        )}
      </div>
    </nav>
  );
});
