import { useState, type ReactNode } from "react";
import { PageChatProvider } from "../src/client/page-chat.ts";
import { ChatPanel } from "../src/client/chat/panel.tsx";
import type { About } from "../src/client/chat/ask-box.tsx";
import { fakeChatApi } from "../test/client/chat/fake-chat-api.ts";
import { sampleChatController } from "../test/client/chat/sample-chat.ts";

/** A page can open the real composer with an unsent draft, without a live agent. */
export function DraftChat({ children }: { readonly children: ReactNode }): ReactNode {
  const [about, setAbout] = useState<About>();
  const [open, setOpen] = useState(false);
  return (
    <PageChatProvider
      value={{
        conversations: [],
        ask: () => undefined,
        open: () => undefined,
        askAbout: (selection) => {
          setAbout({
            ...selection,
            taken: () => {
              setAbout(undefined);
            },
          });
          setOpen(true);
        },
      }}
    >
      {children}
      {open ? (
        <ChatPanel
          api={fakeChatApi()}
          chat={sampleChatController()}
          about={about}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </PageChatProvider>
  );
}
