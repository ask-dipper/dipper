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
  const together = sharing === undefined ? 1 : peopleNow(sharing).length;
  const disabled = status.state === "loaded" && !status.value.available;
  return (
    <section
      aria-label={together > 1 ? "Shared chat" : "Private conversation"}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex items-center justify-between px-5 pb-2 text-caption text-fg-2">
        {together > 1 ? `${String(together)} people and Dipper` : "Only you and Dipper"}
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
