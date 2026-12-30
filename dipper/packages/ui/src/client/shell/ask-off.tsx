// The top bar's Ask button while there is no chat (concept/interface.md#top-bar): it says why, and
// leads an admin to the settings and everyone else to an admin.
import type { ChatOffReason } from "@dipper/core/browser";
import { MessageCircleIcon } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import type { Session } from "../api.ts";
import { ChatOn } from "../components/chat-off.tsx";
import { WHY_NO_CHAT } from "../data/chat-off.ts";

export interface AskOffState {
  readonly reason: ChatOffReason;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

/**
 * Whether the reason shows, which the button and the chat's shortcuts share. None with a chat. A
 * page `covered` by search or the shortcuts list doesn't open it, since it would show over them.
 */
export function useAskOff(
  reason: ChatOffReason | undefined,
  covered: boolean,
): {
  readonly state: AskOffState | undefined;
  readonly toggle: (() => void) | undefined;
} {
  const [open, setOpen] = useState(false);
  if (reason === undefined && open) {
    // Chat came back, so the reason must not show by itself the next time it goes.
    setOpen(false);
  }
  const toggle = useCallback(() => {
    setOpen((now) => !now && !covered);
  }, [covered]);
  return reason === undefined
    ? { state: undefined, toggle: undefined }
    : { state: { reason, open, onOpenChange: setOpen }, toggle };
}

interface AskOffProps extends AskOffState {
  readonly session: Pick<Session, "admin" | "admins">;
}

export function AskOff({ reason, open, onOpenChange, session }: AskOffProps): ReactNode {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title="Why you can’t ask Dipper now"
          aria-keyshortcuts="Meta+J Control+J"
          className="flex h-8 items-center gap-1.5 rounded-control px-2.5 text-label font-medium text-fg-3 transition-colors hover:bg-hover hover:text-foreground [&_svg]:size-4"
        >
          <MessageCircleIcon />
          Ask
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="Why there is no chat"
        className="flex w-72 flex-col gap-2 text-label"
      >
        <p className="font-medium text-foreground">{WHY_NO_CHAT[reason]}</p>
        <ChatOn
          reason={reason}
          admin={session.admin}
          admins={session.admins}
          onLeave={() => {
            onOpenChange(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
