// One answer from a conversation, alone on a page. The server opens it in a headless browser to
// draw the answer's PNG (packages/ui/src/server/chat.ts), and waits for [data-ready].
import { ANSWER } from "@dipper/core/browser";
import { useCallback, useMemo, type ReactNode } from "react";
import { Loaded } from "../states/loaded.tsx";
import { useLoad } from "../data/load.ts";
import { ReadyProvider, useReady } from "../data/ready.tsx";
import { NotFoundPage } from "../states/not-found.tsx";
import { AnswerCard } from "./answer-card.tsx";
import { AnswerToolsProvider, type AnswerTools, type Look } from "./answer-tools.ts";
import type { ChatApi } from "./chat-api.ts";
import type { ShownAnswer } from "@dipper/agent/browser";

interface AnswerPageProps {
  readonly api: Pick<ChatApi, "get" | "look">;
  readonly conversation: string;
  readonly callId: string;
}

const IDS = [ANSWER];

export function AnswerPage({ api, conversation, callId }: AnswerPageProps): ReactNode {
  const load = useLoad(
    useCallback(
      async (signal: AbortSignal) => {
        const [detail, look] = await Promise.all([api.get(conversation, signal), api.look()]);
        const answer = detail.history.flatMap((item) =>
          item.type === "tool_result" && item.callId === callId && item.answer !== undefined
            ? [item.answer]
            : [],
        )[0];
        return { answer, look };
      },
      [api, conversation, callId],
    ),
  );
  return (
    <Loaded load={load}>
      {({ answer, look }) =>
        answer === undefined ? (
          <NotFoundPage />
        ) : (
          <Alone answer={answer} callId={callId} look={look} />
        )
      }
    </Loaded>
  );
}

function Alone(props: { answer: ShownAnswer; callId: string; look: Look }): ReactNode {
  const { answer, callId, look } = props;
  const [ready, report] = useReady(IDS);
  const tools = useMemo<AnswerTools>(() => ({ look: { state: "loaded", value: look } }), [look]);
  return (
    <ReadyProvider value={report}>
      <AnswerToolsProvider value={tools}>
        <main data-ready={ready ? "" : undefined} className="mx-auto w-full max-w-3xl p-6">
          <AnswerCard answer={answer} callId={callId} />
        </main>
      </AnswerToolsProvider>
    </ReadyProvider>
  );
}
