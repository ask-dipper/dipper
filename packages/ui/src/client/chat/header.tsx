// The chat panel's header: its name, Fast mode, recent conversations, a new chat, Expand, and Close.
import type { RoutineView } from "@dipper/core/browser";
import {
  ChevronDownIcon,
  HashIcon,
  HistoryIcon,
  Maximize2Icon,
  Minimize2Icon,
  RepeatIcon,
  SquarePenIcon,
  Trash2Icon,
  XIcon,
  ZapIcon,
} from "lucide-react";
import { memo, useCallback, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { useToast, type ShowToast } from "../components/toast.tsx";
import { ActionDialog } from "../components/action-dialog.tsx";
import { MENU, MENU_ITEM } from "../components/more-menu.tsx";
import { StatusChip } from "../components/status-chip.tsx";
import { copy } from "../components/copy.ts";
import { UnreadDot } from "./unread.tsx";
import { WaitingMark } from "./waiting.tsx";
import type { ChatController, FastControl } from "./chat-controller.ts";

/** A conversation's name in the list: its first message, or "New chat" before one. */
const nameOf = (title: string): string => (title === "" ? "New chat" : title);

/** Copies a conversation's ID, to give to whoever looks into a problem with it, and says so. */
function copyConversationId(id: string, notify: ShowToast): void {
  copy(id).then(
    () => {
      notify("Conversation ID copied");
    },
    () => {
      notify("Couldn’t copy the conversation ID.");
    },
  );
}

interface RecentProps extends Pick<ChatController, "conversations" | "current" | "select"> {
  readonly routines: ReadonlyMap<string, RoutineView> | undefined;
  readonly onRemove: (id: string) => void;
  /** Copies the open conversation's ID. Left out for people the menu doesn't offer it to. */
  readonly onCopyId: ((id: string) => void) | undefined;
}

/** What the menu does with the open conversation. */
function OpenItems({
  id,
  onRemove,
  onCopyId,
}: Pick<RecentProps, "onRemove" | "onCopyId"> & { id: string }) {
  return (
    <div className="shrink-0">
      <DropdownMenuSeparator />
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
        <Trash2Icon /> Remove from history…
      </DropdownMenuItem>
    </div>
  );
}

function RecentItem({
  conversation,
  current,
  routine,
  select,
}: {
  readonly conversation: ChatController["conversations"][number];
  readonly current: string | undefined;
  readonly routine: RoutineView | undefined;
  readonly select: (id: string) => void;
}): ReactNode {
  const { id, title, unread, waiting } = conversation;
  return (
    <DropdownMenuItem
      className={MENU_ITEM}
      aria-current={id === current ? "true" : undefined}
      onSelect={() => {
        select(id);
      }}
    >
      {routine === undefined ? null : (
        <>
          <RepeatIcon aria-hidden className="size-3.5 shrink-0 text-fg-3" />
          <span className="sr-only">Recurring routine</span>
        </>
      )}
      <span className="min-w-0 flex-1 truncate">{nameOf(title)}</span>
      {routine?.state === "paused" ? (
        <StatusChip tone="bg-warning-bg text-warning">Paused</StatusChip>
      ) : null}
      {waiting === true ? <WaitingMark /> : null}
      {unread && id !== current ? <UnreadDot /> : null}
    </DropdownMenuItem>
  );
}

function RecentList({
  conversations,
  current,
  routines,
  select,
}: Pick<RecentProps, "conversations" | "current" | "routines" | "select">): ReactNode {
  return (
    <DropdownMenuGroup
      aria-label="Your conversations"
      className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain"
    >
      {conversations.length === 0 ? (
        <DropdownMenuItem disabled className={MENU_ITEM}>
          None yet
        </DropdownMenuItem>
      ) : (
        conversations.map((conversation) => (
          <RecentItem
            key={conversation.id}
            conversation={conversation}
            current={current}
            routine={routines?.get(conversation.id)}
            select={select}
          />
        ))
      )}
    </DropdownMenuGroup>
  );
}

const Recent = memo(function RecentMenu({
  conversations,
  current,
  routines,
  select,
  onRemove,
  onCopyId,
}: RecentProps): ReactNode {
  const hasUnread = conversations.some(({ id, unread }) => unread && id !== current);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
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
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={6}
        collisionPadding={8}
        className={cn(
          MENU,
          "flex max-h-[min(24rem,var(--radix-dropdown-menu-content-available-height))] flex-col overflow-hidden",
        )}
      >
        <DropdownMenuLabel className="shrink-0 text-[12px] text-fg-3">
          Your conversations
        </DropdownMenuLabel>
        <RecentList
          conversations={conversations}
          current={current}
          routines={routines}
          select={select}
        />
        {current === undefined ? null : (
          <OpenItems id={current} onRemove={onRemove} onCopyId={onCopyId} />
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
});

function FastButton({ on, disabled, toggle }: FastControl): ReactNode {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="Fast mode for this conversation"
      aria-pressed={on}
      title="Request faster replies for this conversation. Fast mode may use more of your Codex allowance."
      disabled={disabled}
      onClick={toggle}
      className={cn(
        on
          ? "bg-selected text-foreground hover:bg-selected"
          : "text-fg-2 hover:bg-hover hover:text-foreground",
      )}
    >
      <ZapIcon aria-hidden className={on ? "fill-current" : undefined} />
    </Button>
  );
}

function RemoveDialog({
  id,
  chat,
  onClose,
}: {
  readonly id: string;
  readonly chat: ChatController;
  readonly onClose: () => void;
}): ReactNode {
  const pausesRoutine = chat.routines?.byConversation.get(id)?.state === "active";
  const description = pausesRoutine
    ? "You won’t be able to reopen it, and its recurring routine will pause. Dipper keeps its messages and images until your brand leaves Dipper."
    : "You won’t be able to reopen it. Dipper keeps its messages and images until your brand leaves Dipper.";
  return (
    <ActionDialog
      title="Remove this conversation from history?"
      description={description}
      submit={{ label: "Remove from history", busy: "Removing…" }}
      destructive
      onSubmit={async () => chat.remove(id)}
      onClose={onClose}
    />
  );
}

interface ChatHeaderProps {
  readonly copyId: boolean;
  readonly chat: ChatController;
  readonly expanded: boolean;
  /** Expands or docks the panel. Left out in a window too narrow to dock in. */
  readonly onExpand: (() => void) | undefined;
  readonly onClose: () => void;
}

export function ChatHeader({
  copyId,
  chat,
  expanded,
  onExpand,
  onClose,
}: ChatHeaderProps): ReactNode {
  const [removing, setRemoving] = useState<string>();
  const [toast, notify] = useToast();
  const copyIdToClipboard = useCallback(
    (id: string) => {
      copyConversationId(id, notify);
    },
    [notify],
  );
  return (
    <header className="@container/chat-header flex h-14 shrink-0 items-center gap-1 px-4">
      <h2 className="min-w-0 flex-1 truncate text-[18px] font-bold tracking-tight">Ask Dipper</h2>
      {copyId ? toast : null}
      {removing === undefined ? null : (
        <RemoveDialog
          id={removing}
          chat={chat}
          onClose={() => {
            setRemoving(undefined);
          }}
        />
      )}
      <div className="ml-auto flex items-center gap-0.5">
        {chat.fast === undefined ? null : <FastButton {...chat.fast} />}
        <Recent
          conversations={chat.conversations}
          current={chat.current}
          routines={chat.routines?.byConversation}
          select={chat.select}
          onRemove={setRemoving}
          onCopyId={copyId ? copyIdToClipboard : undefined}
        />
        <Button variant="ghost" size="icon-sm" aria-label="New chat" onClick={chat.startNew}>
          <SquarePenIcon />
        </Button>
        {onExpand === undefined ? null : (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={expanded ? "Dock chat" : "Expand chat"}
            onClick={onExpand}
          >
            {expanded ? <Minimize2Icon /> : <Maximize2Icon />}
          </Button>
        )}
        <Button variant="ghost" size="icon-sm" aria-label="Close chat" onClick={onClose}>
          <XIcon />
        </Button>
      </div>
    </header>
  );
}
