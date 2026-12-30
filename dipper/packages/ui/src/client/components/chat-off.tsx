// Why there is no chat, and who can change that: an admin gets a link to the settings, and everyone
// else the admins' names. Ask says it, and so does each page that offers less without a chat.
import type { ChatOffReason } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { useAdminHelp, type AdminHelp } from "../data/admin-help.ts";
import { CHAT_ON, WHY_NO_CHAT } from "../data/chat-off.ts";
import { adminsCan } from "../data/person.ts";
import { Link } from "../navigation/router.tsx";

interface ChatOnProps extends Pick<AdminHelp, "admin" | "admins"> {
  readonly reason: ChatOffReason;
  readonly onLeave?: () => void;
}

/** Who can turn chat on, or the way there for an admin. */
export function ChatOn({ reason, admin, admins, onLeave }: ChatOnProps): ReactNode {
  const { link, can } = CHAT_ON[reason];
  return admin ? (
    <Link
      href="/settings/api"
      className="self-start font-medium text-brand-strong hover:underline"
      onClick={onLeave}
    >
      {link}
    </Link>
  ) : (
    <p className="wrap-anywhere text-fg-2">{adminsCan(can, admins)}</p>
  );
}

/** Says on the page what `needs` a chat while there is none. Nothing until the server says why. */
export function NeedsChat({ needs }: { readonly needs: string }): ReactNode {
  const { chatOff, ...help } = useAdminHelp();
  return chatOff === undefined ? null : (
    <div role="note" className="flex flex-col gap-1 rounded-card bg-info-bg px-4 py-3 text-label">
      <p className="font-medium text-foreground">
        {needs} {WHY_NO_CHAT[chatOff]}
      </p>
      <ChatOn reason={chatOff} {...help} />
    </div>
  );
}
