// The top bar's Ask button while chat is off (concept/interface.md#top-bar): it says why, and leads
// an admin to the setup and everyone else to an admin.
import type { ChatOffReason } from "@dipper/core/browser";
import { MessageCircleIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import type { Session } from "../api.ts";
import { CHAT_OFF } from "../data/chat-off.ts";
import { adminsCan } from "../data/person.ts";
import { Link } from "../navigation/router.tsx";

interface AskOffProps {
  readonly reason: ChatOffReason;
  readonly session: Pick<Session, "admin" | "admins">;
}

export function AskOff({ reason, session }: AskOffProps): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title="Why you can’t ask Dipper yet"
          className="flex h-8 items-center gap-1.5 rounded-control px-2.5 text-[13px] font-medium text-fg-3 transition-colors duration-150 hover:bg-hover hover:text-foreground [&_svg]:size-4"
        >
          <MessageCircleIcon />
          Ask
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-72 flex-col gap-2 text-[13px]">
        <p className="font-medium text-foreground">{CHAT_OFF[reason]}</p>
        {session.admin ? (
          <Link
            href="/settings/ai-chat"
            className="font-medium text-brand-strong hover:underline"
            onClick={() => {
              setOpen(false);
            }}
          >
            {reason === "not_set_up" ? "Set up AI chat" : "Open AI chat settings"}
          </Link>
        ) : (
          <p className="wrap-anywhere text-fg-2">
            {adminsCan(reason === "off" ? "turn it on" : "set it up", session.admins)}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
