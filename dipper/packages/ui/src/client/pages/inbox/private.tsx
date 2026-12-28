import { isRoutineKey, type Sharing } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { chatApi } from "../../chat/chat-api.ts";
import { InboxConversation } from "../../chat/panel.tsx";
import { peopleNow } from "../../chat/sharing.ts";
import { useChat, useChatSession } from "../../chat/use-chat.ts";
import { useConversations } from "../../chat/use-conversations.ts";
import { openAppStore } from "../../data/open-app.ts";
import { useLoad } from "../../data/load.ts";
import { usePageChat } from "../../page-chat.ts";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useTurnEnd } from "./turn-end.ts";

const ALONE = "Only you and Dipper";

/** Who reads the chat, beside Dipper. */
function readers(sharing: Sharing | undefined): string {
  const people = sharing === undefined ? [] : peopleNow(sharing);
  if (people.some(({ email }) => isRoutineKey(email))) {
    return "Everyone who looks after this routine";
  }
  return people.length > 1 ? `${String(people.length)} people and Dipper` : ALONE;
}

export function PrivateConversation({
  id,
  onClose,
}: {
  readonly id: string;
  readonly onClose: () => void;
}): ReactNode {
  const [store] = useState(openAppStore);
  const list = useConversations(chatApi);
  const session = useChatSession(chatApi, store, list.refresh);
  const chat = useChat(chatApi, session, list);
  const status = useLoad(chatApi.status);
  const dock = usePageChat();
  useEffect(() => {
    session.select(id);
  }, [session, id]);
  useTurnEnd(chat.view.running);
  if (chat.current !== id) {
    return null;
  }
  const { sharing } = chat.view;
  const read = readers(sharing);
  const disabled = status.state === "loaded" && !status.value.available;
  return (
    <section
      aria-label={read === ALONE ? "Private conversation" : "Shared chat"}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex items-center justify-between px-5 pb-2 text-caption text-fg-2">
        {read}
        {dock ? (
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              dock.open(id);
            }}
          >
            Open in chat
          </Button>
        ) : null}
      </div>
      <InboxConversation
        chat={chat}
        api={chatApi}
        off={disabled ? (status.value.reason ?? "not_set_up") : undefined}
        onEscape={onClose}
      />
    </section>
  );
}
