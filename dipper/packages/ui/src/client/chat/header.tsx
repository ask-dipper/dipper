// The chat panel's header: its name, the approval mode, recent conversations, a new
// chat, Expand, and Close.
import type { ApprovalMode } from "@dipper/agent/browser";
import {
  Maximize2Icon,
  Minimize2Icon,
  PanelLeftCloseIcon,
  PanelLeftIcon,
  ShieldCheckIcon,
  ShieldQuestionIcon,
  SquarePenIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import type { ShowToast } from "../components/toast.tsx";
import { ActionDialog } from "../components/action-dialog.tsx";
import { MENU } from "../components/more-menu.tsx";
import { copy } from "../components/copy.ts";
import { Members } from "./members.tsx";
import { isGuest } from "./sharing.ts";
import { UnreadDot } from "./unread.tsx";
import type { ApprovalControl, ChatController } from "./chat-controller.ts";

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
  const routine = chat.routines?.byConversation.get(id);
  const pausesRoutine = routine?.state === "active";
  const others =
    routine?.workspace === undefined
      ? conversation?.shared === true
        ? "Everyone you invited loses it too. "
        : ""
      : "Everyone who looks after the routine loses it too. ";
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
  readonly onClose?: (() => void) | undefined;
  readonly onRemove: (id: string) => void;
  readonly recent: ReactNode;
  /** Whether the panel currently has room for the conversation sidebar. */
  readonly sidebarAvailable?: boolean;
  readonly sidebarOpen?: boolean;
  readonly onToggleSidebar?: () => void;
}

function HeaderActions({
  chat,
  expanded,
  onExpand,
  onClose,
  onRemove,
  recent,
}: ChatHeaderProps): ReactNode {
  return (
    <div className="relative z-10 ml-auto flex items-center gap-0.5">
      <Members chat={chat} onLeave={onRemove} />
      {chat.approval === undefined ? null : <ApprovalMenu {...chat.approval} />}
      {recent}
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
      {onClose === undefined ? null : (
        <Button variant="ghost" size="icon-sm" aria-label="Close chat" onClick={onClose}>
          <XIcon />
        </Button>
      )}
    </div>
  );
}

export function ChatHeader(props: ChatHeaderProps): ReactNode {
  const { chat, sidebarAvailable = false, sidebarOpen = false, onToggleSidebar } = props;
  const hasUnread = chat.conversations.some(({ id, unread }) => unread && id !== chat.current);
  return (
    <header className="@container/chat-header flex h-14 shrink-0 items-center gap-1 border-b border-border bg-card px-4">
      {sidebarAvailable && onToggleSidebar !== undefined ? (
        <SidebarToggle open={sidebarOpen} hasUnread={hasUnread} onToggle={onToggleSidebar} />
      ) : null}
      <h2 className="min-w-0 flex-1 truncate text-title font-bold tracking-tight">Ask Dipper</h2>
      <HeaderActions {...props} />
    </header>
  );
}
