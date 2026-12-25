// The chat panel's header: its name, the approval mode, the speed, recent conversations, a new
// chat, Expand, and Close.
import type { ApprovalMode, Speed } from "@dipper/agent/browser";
import type { RoutineView } from "@dipper/core/browser";
import {
  ChevronDownIcon,
  HashIcon,
  HistoryIcon,
  Maximize2Icon,
  Minimize2Icon,
  RepeatIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  ShieldQuestionIcon,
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
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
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
import type { ApprovalControl, ChatController, SpeedControl } from "./chat-controller.ts";

/** A conversation's name in the list: its first message, or "New chat" before one. */
const nameOf = (title: string): string => (title === "" ? "New chat" : title);

/** Copies a conversation's ID, to give to whoever looks into a problem with it, and says so. */
function copyConversationId(id: string, notify: ShowToast): void {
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
          <OpenItems id={current} onRemove={onRemove} onCopyId={onCopyId} />
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
});

/** How the bolt looks and reads at each speed: grey, then orange, then orange filled in. */
const SPEEDS: Readonly<
  Record<Speed, { readonly name: string; readonly about: string; readonly look: string }>
> = {
  standard: {
    name: "Standard",
    about: "Replies come at the usual speed.",
    look: "text-fg-2 hover:bg-hover hover:text-foreground",
  },
  fast: {
    name: "Fast",
    about: "Replies come sooner. Fast may use more of your Codex allowance.",
    look: "text-(--theme-accent-tangerine) hover:bg-hover hover:text-(--theme-accent-tangerine)",
  },
  ultrafast: {
    name: "Ultrafast",
    about:
      "Replies come soonest. Ultrafast uses much more of your Codex allowance, and a plan without it answers at Standard.",
    look: "bg-(--theme-accent-tangerine-tint) text-(--theme-accent-tangerine) hover:bg-(--theme-accent-tangerine-tint) hover:text-(--theme-accent-tangerine)",
  },
};

function SpeedButton({ speed, speeds, disabled, cycle }: SpeedControl): ReactNode {
  const { name, about, look } = SPEEDS[speed];
  const next = speeds[(speeds.indexOf(speed) + 1) % speeds.length] ?? speed;
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={`Speed for this conversation: ${name}`}
      aria-pressed={speed !== "standard"}
      title={`${name}. ${about} Click for ${SPEEDS[next].name}.`}
      disabled={disabled}
      onClick={cycle}
      className={look}
    >
      <ZapIcon aria-hidden className={speed === "ultrafast" ? "fill-current" : undefined} />
    </Button>
  );
}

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
  all: {
    name: "Approve all",
    about:
      "Dipper makes changes without asking. It still asks before deleting data, changing who gets in, or sending anything outside Dipper.",
    Icon: ShieldAlertIcon,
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
          className={
            mode === "all"
              ? "text-(--theme-accent-tangerine) hover:text-(--theme-accent-tangerine)"
              : undefined
          }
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
      <h2 className="min-w-0 flex-1 truncate text-title font-bold tracking-tight">Ask Dipper</h2>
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
        {chat.approval === undefined ? null : <ApprovalMenu {...chat.approval} />}
        {chat.speed === undefined ? null : <SpeedButton {...chat.speed} />}
        <Recent
          conversations={chat.conversations}
          current={chat.current}
          routines={chat.routines?.byConversation}
          select={chat.select}
          readAhead={chat.readAhead}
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
    </header>
  );
}
