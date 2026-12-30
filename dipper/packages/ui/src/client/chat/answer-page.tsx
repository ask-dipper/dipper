// One answer from a conversation, alone on a page. The server opens it in a headless browser to
// draw the answer's PNG (packages/server/src/chat.ts), and waits for [data-ready].
import { ANSWER, FILE_ROWS } from "@dipper/core/browser";
import { Dipping } from "../states/dipping.tsx";
import { useCallback, useMemo, type ReactNode } from "react";
import { Loaded } from "../states/loaded.tsx";
import { orNone, useLoad } from "../data/load.ts";
import { ReadyProvider, useReady } from "../data/ready.tsx";
import { NotFoundPage } from "../states/not-found.tsx";
import { AnswerCard } from "./answer-card.tsx";
import { AnswerToolsProvider, type AnswerTools, type Look } from "./answer-tools.ts";
import type { ChatApi } from "./chat-api.ts";
import type { ShownAnswer } from "@dipper/agent/browser";

interface AnswerPageProps {
  readonly api: Pick<ChatApi, "bundleShared" | "getAnswer" | "look">;
  readonly conversation: string;
  readonly callId: string;
}

const IDS = [ANSWER];

export function AnswerPage({ api, conversation, callId }: AnswerPageProps): ReactNode {
  const load = useLoad(
    useCallback(
      async (signal: AbortSignal) => {
        const [answer, look] = await Promise.all([
          orNone(api.getAnswer(conversation, callId, signal)),
          api.look(),
        ]);
        return { answer, look };
      },
      [api, conversation, callId],
    ),
  );
  return (
    <Loaded load={load} skeleton={<Dipping label="Opening answer…" />}>
      {({ answer, look }) =>
        answer === undefined ? (
          <NotFoundPage />
        ) : (
          <Alone
            conversation={conversation}
            answer={answer}
            callId={callId}
            look={look}
            bundleShared={api.bundleShared}
          />
        )
      }
    </Loaded>
  );
}

interface AloneProps extends Pick<ChatApi, "bundleShared"> {
  readonly conversation: string;
  readonly answer: ShownAnswer;
  readonly callId: string;
  readonly look: Look;
}

function Alone({ conversation, answer, callId, look, bundleShared }: AloneProps): ReactNode {
  const [ready, report] = useReady(IDS);
  const tools = useMemo<AnswerTools>(
    () => ({ conversation, look: { state: "loaded", value: look }, bundleShared }),
    [conversation, look, bundleShared],
  );
  return (
    <ReadyProvider value={report}>
      <AnswerToolsProvider value={tools}>
        <main data-ready={ready ? "" : undefined} className="mx-auto w-full max-w-3xl p-6">
          <AnswerCard answer={answer} callId={callId} fileRows={FILE_ROWS} />
        </main>
      </AnswerToolsProvider>
    </ReadyProvider>
  );
}
