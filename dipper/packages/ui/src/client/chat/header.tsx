// The chat panel's header: its name, the approval mode, recent conversations, a new
// chat, Expand, and Close.
import type { ApprovalMode } from "@dipper/agent/browser";
import type { RoutineView } from "@dipper/core/browser";
import {
  ChevronDownIcon,
  HashIcon,
  HistoryIcon,
  LogOutIcon,
  Maximize2Icon,
  Minimize2Icon,
  PanelLeftCloseIcon,
  PanelLeftIcon,
  RepeatIcon,
  ShieldCheckIcon,
  ShieldQuestionIcon,
  SquarePenIcon,
  Trash2Icon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { memo, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import type { ShowToast } from "../components/toast.tsx";
import { ActionDialog } from "../components/action-dialog.tsx";
import { MENU, MENU_ITEM } from "../components/more-menu.tsx";
import { StatusChip } from "../components/status-chip.tsx";
import { copy } from "../components/copy.ts";
import { Members } from "./members.tsx";
import { isGuest } from "./sharing.ts";
import { UnreadDot } from "./unread.tsx";
import { WaitingMark } from "./waiting.tsx";
import type { ApprovalControl, ChatController } from "./chat-controller.ts";

/** A conversation's name in the list: its first message, or "New chat" before one. */
const nameOf = (title: string): string => (title === "" ? "New chat" : title);

/** Copies a conversation's ID, to give to whoever looks into a problem with it, and says so. */
export function copyConversationId(id: string, notify: ShowToast): void {
  copy(id).then(
    () => {
      notify("Conversation ID copied", { success: true });
    },
    () => {
      notify("Couldn’t copy the conversation ID.");
    },
  );
}

interface RecentProps extends Pick<
  ChatController,
  "conversations" | "current" | "select" | "readAhead"
> {
  readonly routines: ReadonlyMap<string, RoutineView> | undefined;
  readonly onRemove: (id: string) => void;
  /** Copies the open conversation's ID. Left out for people the menu doesn't offer it to. */
  readonly onCopyId: ((id: string) => void) | undefined;
}

/** The menu item that takes a conversation off the person's list. */
export function RemoveWords({ guest }: { readonly guest: boolean }): ReactNode {
  return guest ? (
    <>
      <LogOutIcon /> Leave chat…
    </>
  ) : (
    <>
      <Trash2Icon /> Remove from history…
    </>
  );
}

/** The mark beside a conversation others are in, with words for a screen reader. */
export function SharedMark({
  conversation: { owner, shared },
}: {
  readonly conversation: ChatController["conversations"][number];
}): ReactNode {
  return owner === undefined && shared !== true ? null : (
    <span
      className="flex shrink-0 items-center"
      title={owner === undefined ? "Shared by you" : `Shared by ${owner}`}
    >
      <UsersIcon aria-hidden className="size-3.5 text-fg-3" />
      <span className="sr-only">Shared chat</span>
    </span>
  );
}

/** What the menu does with the open conversation. */
function OpenItems({
  id,
  guest,
  onRemove,
  onCopyId,
}: Pick<RecentProps, "onRemove" | "onCopyId"> & {
  readonly id: string;
  /** Whether someone else owns it. */
  readonly guest: boolean;
}) {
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
        <RemoveWords guest={guest} />
      </DropdownMenuItem>
    </div>
  );
}

function RecentItem({
  conversation,
  current,
  routine,
  select,
  readAhead,
}: {
  readonly conversation: ChatController["conversations"][number];
  readonly current: string | undefined;
  readonly routine: RoutineView | undefined;
  readonly select: (id: string) => void;
  readonly readAhead: (id: string) => void;
}): ReactNode {
  const { id, title, unread, waiting } = conversation;
  return (
    <DropdownMenuItem
      className={MENU_ITEM}
      aria-current={id === current ? "true" : undefined}
      // The menu focuses the item under the pointer, as the arrow keys do.
      onFocus={() => {
        readAhead(id);
      }}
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
      <SharedMark conversation={conversation} />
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
  readAhead,
}: Pick<
  RecentProps,
  "conversations" | "current" | "routines" | "select" | "readAhead"
>): ReactNode {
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
            readAhead={readAhead}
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
  readAhead,
  onRemove,
  onCopyId,
}: RecentProps): ReactNode {
  const hasUnread = conversations.some(({ id, unread }) => unread && id !== current);
  const guest = isGuest(conversations.find(({ id }) => id === current) ?? {});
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
        <DropdownMenuLabel className="shrink-0 text-caption text-fg-3">
          Your conversations
        </DropdownMenuLabel>
        <RecentList
          conversations={conversations}
          current={current}
          routines={routines}
          select={select}
          readAhead={readAhead}
        />
        {current === undefined ? null : (
          <OpenItems id={current} {...{ guest, onRemove, onCopyId }} />
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
});

/** How each approval mode reads in the menu, most careful first. */
const APPROVALS: Readonly<
  Record<
    ApprovalMode,
    { readonly name: string; readonly about: string; readonly Icon: typeof ShieldCheckIcon }
  >
> = {
  manual: {
    name: "Manual",
    about: "Dipper asks before each change it makes.",
    Icon: ShieldQuestionIcon,
  },
  auto: {
    name: "Auto",
    about: "Dipper makes a change without asking when your messages already asked for it.",
    Icon: ShieldCheckIcon,
  },
};

const isApprovalMode = (value: string): value is ApprovalMode => value in APPROVALS;

/** One mode in the menu: its icon, the one the header shows while it is on, then its words. */
function ApprovalItem({ mode }: { readonly mode: ApprovalMode }): ReactNode {
  const { name, about, Icon } = APPROVALS[mode];
  return (
    <DropdownMenuRadioItem value={mode} className="items-start gap-2.5 py-2">
      <Icon aria-hidden className="mt-0.5 text-fg-2" />
      <span className="flex flex-col gap-0.5">
        <span className="text-label font-medium">{name}</span>
        <span className="text-caption text-fg-3">{about}</span>
      </span>
    </DropdownMenuRadioItem>
  );
}

/** The conversation's approval mode, and a menu to change it. */
export function ApprovalMenu({ mode, modes, disabled, select }: ApprovalControl): ReactNode {
  const { name, Icon } = APPROVALS[mode];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Approvals for this conversation: ${name}`}
          title={`Approvals: ${name}`}
          disabled={disabled}
        >
          <Icon aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={cn(MENU, "w-88")}>
        <DropdownMenuLabel className="text-caption text-fg-3">
          Before Dipper makes a change
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={mode}
          onValueChange={(next) => {
            if (isApprovalMode(next)) {
              select(next);
            }
          }}
        >
          {modes.map((each) => (
            <ApprovalItem key={each} mode={each} />
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function RemoveDialog({
  id,
  chat,
  onClose,
}: {
  readonly id: string;
  readonly chat: ChatController;
  readonly onClose: () => void;
}): ReactNode {
  const conversation = chat.conversations.find((each) => each.id === id);
  if (conversation !== undefined && isGuest(conversation)) {
    return (
      <ActionDialog
        title="Leave this chat?"
        description="You can’t open it again unless its owner invites you. What you asked for that is still under way stops."
        submit={{ label: "Leave chat", busy: "Leaving…" }}
        destructive
        onSubmit={async () => chat.leave(id)}
        onClose={onClose}
      />
    );
  }
  const others = conversation?.shared === true ? "Everyone you invited loses it too. " : "";
  const pausesRoutine = chat.routines?.byConversation.get(id)?.state === "active";
  const description = pausesRoutine
    ? `${others}You won’t be able to reopen it, and its recurring routine will pause. Dipper keeps its messages and images until your brand leaves Dipper.`
    : `${others}You won’t be able to reopen it. Dipper keeps its messages and images until your brand leaves Dipper.`;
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

function SidebarToggle({
  open,
  hasUnread,
  onToggle,
}: {
  readonly open: boolean;
  readonly hasUnread: boolean;
  readonly onToggle: () => void;
}): ReactNode {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={open ? "Hide conversations sidebar" : "Show conversations sidebar"}
      title={open ? "Hide sidebar" : "Show sidebar"}
      onClick={onToggle}
      className="relative z-10"
    >
      {open ? <PanelLeftCloseIcon /> : <PanelLeftIcon />}
      {!open && hasUnread ? (
        <span aria-hidden="true" className="absolute top-1 right-1">
          <UnreadDot />
        </span>
      ) : null}
    </Button>
  );
}

interface ChatHeaderProps {
  readonly chat: ChatController;
  readonly expanded: boolean;
  /** Expands or docks the panel. Left out in a window too narrow to dock in. */
  readonly onExpand: (() => void) | undefined;
  readonly onClose: () => void;
  readonly onRemove: (id: string) => void;
  readonly onCopyId: ((id: string) => void) | undefined;
  /** Whether the panel currently has room for the conversation sidebar. */
  readonly sidebarAvailable?: boolean;
  readonly sidebarOpen?: boolean;
  readonly onToggleSidebar?: () => void;
}

function HeaderActions({
  chat,
  expanded,
  sidebarOpen,
  onExpand,
  onClose,
  onRemove,
  onCopyId,
}: Pick<ChatHeaderProps, "chat" | "expanded" | "onExpand" | "onClose" | "onRemove" | "onCopyId"> & {
  readonly sidebarOpen: boolean;
}): ReactNode {
  return (
    <div className="relative z-10 ml-auto flex items-center gap-0.5">
      <Members chat={chat} onLeave={onRemove} />
      {chat.approval === undefined ? null : <ApprovalMenu {...chat.approval} />}
      {sidebarOpen ? null : (
        <Recent
          conversations={chat.conversations}
          current={chat.current}
          routines={chat.routines?.byConversation}
          select={chat.select}
          readAhead={chat.readAhead}
          onRemove={onRemove}
          onCopyId={onCopyId}
        />
      )}
      <Button variant="ghost" size="icon-sm" aria-label="New chat" onClick={chat.startNew}>
        <SquarePenIcon />
      </Button>
      {onExpand === undefined ? null : (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={expanded ? "Restore chat popup" : "Expand chat"}
          onClick={onExpand}
        >
          {expanded ? <Minimize2Icon /> : <Maximize2Icon />}
        </Button>
      )}
      <Button variant="ghost" size="icon-sm" aria-label="Close chat" onClick={onClose}>
        <XIcon />
      </Button>
    </div>
  );
}

export function ChatHeader({
  chat,
  expanded,
  onExpand,
  onClose,
  onRemove,
  onCopyId,
  sidebarAvailable = false,
  sidebarOpen = false,
  onToggleSidebar,
}: ChatHeaderProps): ReactNode {
  const hasUnread = chat.conversations.some(({ id, unread }) => unread && id !== chat.current);
  return (
    <header className="@container/chat-header flex h-14 shrink-0 items-center gap-1 border-b border-border bg-card px-4">
      {sidebarAvailable && onToggleSidebar !== undefined ? (
        <SidebarToggle open={sidebarOpen} hasUnread={hasUnread} onToggle={onToggleSidebar} />
      ) : null}
      <h2 className="min-w-0 flex-1 truncate text-title font-bold tracking-tight">Ask Dipper</h2>
      <HeaderActions {...{ chat, expanded, sidebarOpen, onExpand, onClose, onRemove, onCopyId }} />
    </header>
  );
}
