// Phone Chat tab (concept/phone.md#chat-on-phones): embeds Dipper's full-screen ChatPanel inside
// the phone shell, or shows the standard chat-unavailable notice when chat is off.
import { listed, type ChatOffReason } from "@dipper/core/browser";
import { useEffect, useMemo, type ReactNode } from "react";
import type { Session } from "../api.ts";
import { Pond } from "../brand/pond.tsx";
import { AnswerToolsProvider, type AnswerTools } from "../chat/answer-tools.ts";
import type { Dock } from "../chat/dock.tsx";
import { FeedbackProvider, useConversationFeedback } from "../chat/feedback-tools.ts";
import { MentionablesProvider } from "../chat/mentions.ts";
import { ChatPanel } from "../chat/panel.tsx";
import { useChat } from "../chat/use-chat.ts";
import { WHY_NO_CHAT } from "../data/chat-off.ts";
import { useLoad } from "../data/load.ts";
import { download, fromBase64 } from "../download.ts";
import { navigate } from "../navigation/router.tsx";
import { PHONE_TAB_PATH } from "./phone-routes.ts";

export interface PhoneChatTabProps {
  readonly session: Session;
  readonly dock: Dock | undefined;
  readonly conversationId?: string | undefined;
}

function ChatUnavailable({
  reason,
  admins,
  isAdmin,
}: {
  readonly reason: ChatOffReason;
  readonly admins: readonly string[];
  readonly isAdmin: boolean;
}): ReactNode {
  const help = isAdmin
    ? "Open Dipper on a computer to configure AI chat in Settings."
    : admins.length > 0
      ? `Ask ${listed(admins)} to turn AI chat on.`
      : "Ask a workspace admin to turn AI chat on.";

  return (
    <div className="safe-top flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
      <Pond />
      <div className="flex max-w-xs flex-col gap-1.5">
        <p className="text-title font-semibold text-foreground">Chat isn’t available</p>
        <p className="text-body text-fg-2">{WHY_NO_CHAT[reason]}</p>
        <p className="pt-1 text-caption text-fg-3">{help}</p>
      </div>
    </div>
  );
}

function EmbeddedPhoneChat({
  panel,
  conversationId,
}: {
  readonly panel: NonNullable<Dock["panel"]>;
  readonly conversationId?: string | undefined;
}): ReactNode {
  const chat = useChat(panel.api, panel.session, panel.list);
  const current = chat.current;
  const feedback = useConversationFeedback(panel.api, current);
  const look = useLoad(panel.api.look);
  const { answerPng, bundleShared } = panel.api;
  const tools = useMemo<AnswerTools>(() => {
    if (current === undefined) {
      return { look, bundleShared };
    }
    const png = async (callId: string): Promise<void> => {
      const file = await answerPng(current, callId);
      download(file.filename, file.type, fromBase64(file.base64));
    };
    return { conversation: current, look, bundleShared, png };
  }, [look, answerPng, bundleShared, current]);

  useEffect(() => {
    if (conversationId !== undefined && conversationId !== panel.session.getSnapshot().current) {
      panel.session.select(conversationId);
    }
  }, [conversationId, panel.session]);

  return (
    <AnswerToolsProvider value={tools}>
      <FeedbackProvider value={feedback}>
        <MentionablesProvider value={[]}>
          <ChatPanel
            embedded
            api={panel.api}
            chat={chat}
            off={panel.off}
            copyId={panel.copyId}
            fresh={panel.fresh}
            about={panel.about}
            onClose={() => {
              navigate(PHONE_TAB_PATH.pulse);
            }}
          />
        </MentionablesProvider>
      </FeedbackProvider>
    </AnswerToolsProvider>
  );
}

export function PhoneChatTab({ session, dock, conversationId }: PhoneChatTabProps): ReactNode {
  if (dock?.panel === undefined) {
    return (
      <ChatUnavailable
        reason={dock?.off ?? "not_set_up"}
        admins={session.admins}
        isAdmin={session.admin}
      />
    );
  }
  return <EmbeddedPhoneChat panel={dock.panel} conversationId={conversationId} />;
}
