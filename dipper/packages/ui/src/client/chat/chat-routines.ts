// The routines shown alongside chat: the person's list, and the actions on one, which run one at a
// time.
import type { RoutineView } from "@dipper/core/browser";
import { useMemo, useState } from "react";
import { useAction } from "../data/action.ts";
import type { Change } from "../data/load.ts";
import { reportWrote, useRoutinesChanges } from "../data/change-signal.ts";
import { ApiError } from "../api.ts";
import type { ChatApi } from "./chat-api.ts";
import type { RoutineBusy, RoutineController } from "./chat-controller.ts";
import { useListed } from "./use-listed.ts";

const NO_ROUTINES: readonly RoutineView[] = [];

function deriveRoutineViews(
  routines: readonly RoutineView[],
  currentId: string | undefined,
): {
  readonly byConversation: ReadonlyMap<string, RoutineView>;
  readonly current: RoutineView | undefined;
  readonly pendingFollowUps: readonly RoutineView[];
} {
  const byConversation = new Map<string, RoutineView>();
  for (const routine of routines) {
    if (
      routine.kind === "recurring" &&
      typeof routine.conversation === "string" &&
      routine.state !== "completed"
    ) {
      byConversation.set(routine.conversation, routine);
    }
  }
  const current = currentId === undefined ? undefined : byConversation.get(currentId);
  const pendingFollowUps =
    currentId === undefined
      ? NO_ROUTINES
      : routines
          .filter(
            (r) => r.kind === "one_off" && r.state === "active" && r.conversation === currentId,
          )
          .toSorted((a, b) => (a.runAt ?? "").localeCompare(b.runAt ?? ""));
  return { byConversation, current, pendingFollowUps };
}

/** Shows a routine as the server just gave it. */
const replacing =
  (change: Change<readonly RoutineView[]>) =>
  (updated: RoutineView): void => {
    change((routines) => routines.map((each) => (each.id === updated.id ? updated : each)));
  };

interface Following {
  /** Reads the open conversation again, once a run starts. */
  readonly afterRun: () => void;
}

/** Runs it now, or says why it did nothing. */
async function startRun(api: ChatApi, id: string): Promise<void> {
  const { checked, problem } = await api.runRoutine(id);
  if (problem !== undefined || checked?.check?.triggered === false) {
    throw new ApiError(problem ?? "Its check isn’t true now, so it had nothing to do.");
  }
}

/** The routines around the open conversation. */
export function useRoutines(
  api: ChatApi,
  current: string | undefined,
  { afterRun }: Following,
): RoutineController {
  const { list = NO_ROUTINES, change } = useListed(api.listRoutines, useRoutinesChanges());
  const { busy, problem, run } = useAction({ again: true });
  /** The last action, and the conversation it began in, the one place its error shows. */
  const [last, setLast] = useState<{ action: RoutineBusy; conversation: string | undefined }>();
  const actions = useMemo(() => {
    const act = (action: RoutineBusy, work: () => Promise<void>): void => {
      run(async () => {
        setLast({ action, conversation: current });
        await work();
        reportWrote();
      });
    };
    const replace = replacing(change);
    return {
      pause: (id: string) => {
        act({ id, action: "pause" }, async () => {
          replace(await api.pauseRoutine(id));
        });
      },
      resume: (id: string) => {
        act({ id, action: "resume" }, async () => {
          replace(await api.resumeRoutine(id));
        });
      },
      runNow: (id: string) => {
        act({ id, action: "run" }, async () => {
          await startRun(api, id);
          afterRun();
        });
      },
      remove: (id: string) => {
        act({ id, action: "remove" }, async () => {
          await api.removeRoutine(id);
          change((routines) => routines.filter((each) => each.id !== id));
        });
      },
    };
  }, [api, current, afterRun, run, change]);
  return useMemo(
    () => ({
      ...deriveRoutineViews(list, current),
      busy: busy ? last?.action : undefined,
      error: last?.conversation === current ? problem : undefined,
      ...actions,
    }),
    [list, current, busy, last, problem, actions],
  );
}
