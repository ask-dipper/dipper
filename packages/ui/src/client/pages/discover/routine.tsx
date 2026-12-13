import { useCallback, type ReactNode } from "react";
import type { RoutineView } from "@dipper/core/browser";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { api } from "../../api.ts";
import { useAction } from "../../data/action.ts";
import { reportRoutinesChanged, reportWrote } from "../../data/change-signal.ts";
import { usePageChat } from "../../page-chat.ts";
import { Problem } from "../../states/problem.tsx";
import { useCurrent } from "../../data/current.ts";
import { exampleApi } from "./example-api.ts";

// A future one-off can be armed without a conversation. It still uses the routine store.
function NoConversation({ item }: { item: RoutineView }) {
  const action = useAction({ again: true });
  const active = item.state === "active";
  if (item.state === "completed") {
    return <p>Completed</p>;
  }
  return (
    <>
      <Button
        disabled={action.busy}
        onClick={() => {
          action.run(async () => {
            await (active ? api.pauseRoutine(item.id) : api.resumeRoutine(item.id));
            reportRoutinesChanged();
            reportWrote();
          });
        }}
      >
        {active ? "Pause routine" : "Resume routine"}
      </Button>
      <Problem text={action.problem} />
    </>
  );
}
export function OpenRoutine({ id }: { id: string }): ReactNode {
  const chat = usePageChat();
  const load = useCurrent(
    useCallback(async (signal: AbortSignal) => exampleApi.routine(id, signal), [id]),
  );
  if (load.state === "loading") {
    return <p role="status">Finding your routine…</p>;
  }
  if (load.state === "failed") {
    return <Problem text={load.message} />;
  }
  const item = load.value;
  const conversation = item.conversation;
  return (
    <div className="grid justify-items-start gap-2">
      <p>
        {item.scheduleInWords} · {item.state}
      </p>
      {chat && typeof conversation === "string" ? (
        <Button
          onClick={() => {
            reportRoutinesChanged();
            chat.open(conversation);
          }}
        >
          Open routine
        </Button>
      ) : (
        <NoConversation item={item} />
      )}
    </div>
  );
}
