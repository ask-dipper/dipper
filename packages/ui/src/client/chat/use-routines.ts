// Loads the signed-in person's routines and runs Pause, Resume, Run now, Revoke, and Cancel
// actions for the active routine header strip, Recent menu, and pending one-off follow-up bar.
import type { RoutineView } from "@dipper/core/browser";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { useRoutinesChanges } from "../data/change-signal.ts";
import { errorMessage, settle } from "../data/load.ts";
import type { ChatApi } from "./chat-api.ts";

export interface RoutineBusy {
  readonly id: string;
  readonly action: "pause" | "resume" | "run" | "remove" | "revoke";
  readonly grantId?: string | undefined;
}

export interface RoutineController {
  /** Active and paused recurring routines keyed by their dedicated conversation ID. */
  readonly byConversation: ReadonlyMap<string, RoutineView>;
  /** The recurring routine owning the open conversation, if any. */
  readonly current: RoutineView | undefined;
  /** Active one-off follow-up routines targeting the open conversation, soonest first. */
  readonly pendingFollowUps: readonly RoutineView[];
  readonly busy: RoutineBusy | undefined;
  readonly error: string | undefined;
  readonly refresh: () => void;
  readonly pause: (id: string) => void;
  readonly resume: (id: string) => void;
  readonly runNow: (id: string) => void;
  readonly remove: (id: string) => void;
  readonly revokeGrant: (id: string, grantId: string) => void;
}

interface FailureNote {
  readonly conversation: string | undefined;
  readonly message: string;
}

const NO_ROUTINES: readonly RoutineView[] = [];

interface MutationDeps {
  readonly api: ChatApi;
  readonly refresh: () => void;
  readonly mountedRef: RefObject<boolean>;
  readonly requestRef: RefObject<number>;
  readonly busyRef: RefObject<RoutineBusy | undefined>;
  readonly currentIdRef: RefObject<string | undefined>;
  readonly onRanRef: RefObject<() => void>;
  readonly setRoutines: Dispatch<SetStateAction<readonly RoutineView[]>>;
  readonly setBusy: Dispatch<SetStateAction<RoutineBusy | undefined>>;
  readonly setFailure: Dispatch<SetStateAction<FailureNote | undefined>>;
}

async function performAction(
  deps: MutationDeps,
  nextBusy: RoutineBusy,
  work: () => Promise<void>,
): Promise<void> {
  if (deps.busyRef.current !== undefined) {
    return;
  }
  deps.busyRef.current = nextBusy;
  deps.setBusy(nextBusy);
  deps.setFailure(undefined);
  try {
    await work();
  } catch (caught: unknown) {
    if (deps.mountedRef.current) {
      deps.setFailure({ conversation: deps.currentIdRef.current, message: errorMessage(caught) });
    }
  } finally {
    deps.busyRef.current = undefined;
    if (deps.mountedRef.current) {
      deps.setBusy(undefined);
    }
  }
}

function replaceRoutine(deps: MutationDeps, updated: RoutineView): void {
  if (!deps.mountedRef.current) {
    return;
  }
  deps.requestRef.current += 1;
  deps.setRoutines((prev) => prev.map((each) => (each.id === updated.id ? updated : each)));
}

function useRoutineActions(
  deps: Omit<MutationDeps, "api"> & { readonly apiRef: RefObject<ChatApi> },
) {
  const runWith = useCallback(
    (nextBusy: RoutineBusy, work: (api: ChatApi) => Promise<void>) => {
      const api = deps.apiRef.current;
      void performAction({ ...deps, api }, nextBusy, async () => work(api));
    },
    [deps],
  );
  return useMemo(
    () => ({
      pause: (id: string) => {
        runWith({ id, action: "pause" }, async (api) => {
          replaceRoutine({ ...deps, api }, await api.pauseRoutine(id));
        });
      },
      resume: (id: string) => {
        runWith({ id, action: "resume" }, async (api) => {
          replaceRoutine({ ...deps, api }, await api.resumeRoutine(id));
        });
      },
      runNow: (id: string) => {
        runWith({ id, action: "run" }, async (api) => {
          await api.runRoutine(id);
          if (deps.mountedRef.current) {
            deps.refresh();
            deps.onRanRef.current();
          }
        });
      },
      remove: (id: string) => {
        runWith({ id, action: "remove" }, async (api) => {
          await api.removeRoutine(id);
          if (deps.mountedRef.current) {
            deps.requestRef.current += 1;
            deps.setRoutines((prev) => prev.filter((each) => each.id !== id));
          }
        });
      },
      revokeGrant: (id: string, grantId: string) => {
        runWith({ id, action: "revoke", grantId }, async (api) => {
          replaceRoutine({ ...deps, api }, await api.revokeRoutineGrant(id, grantId));
        });
      },
    }),
    [deps, runWith],
  );
}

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

function useRoutineList(api: ChatApi, version: number, requestRef: RefObject<number>) {
  const [routines, setRoutines] = useState<readonly RoutineView[]>(NO_ROUTINES);
  const changes = useRoutinesChanges();
  useEffect(() => {
    let live = true;
    const req = ++requestRef.current;
    void settle(api.listRoutines()).then((read) => {
      if (live && req === requestRef.current && read.state === "loaded") {
        setRoutines(read.value);
      }
    });
    return () => {
      live = false;
    };
  }, [api, changes, version, requestRef]);
  return [routines, setRoutines] as const;
}

function useRoutineSync(api: ChatApi, currentId: string | undefined, onRan: () => void) {
  const [version, setVersion] = useState(0);
  const mountedRef = useRef(true);
  const requestRef = useRef(0);
  const busyRef = useRef<RoutineBusy | undefined>(undefined);
  const apiRef = useRef(api);
  const currentIdRef = useRef(currentId);
  const onRanRef = useRef(onRan);
  const refresh = useCallback(() => {
    setVersion((count) => count + 1);
  }, []);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    apiRef.current = api;
    currentIdRef.current = currentId;
    onRanRef.current = onRan;
  }, [api, currentId, onRan]);
  return { mountedRef, requestRef, busyRef, apiRef, currentIdRef, onRanRef, version, refresh };
}

export function useRoutines(
  api: ChatApi,
  currentId: string | undefined,
  onRan: () => void,
): RoutineController {
  const [busy, setBusy] = useState<RoutineBusy>();
  const [failure, setFailure] = useState<FailureNote>();
  const sync = useRoutineSync(api, currentId, onRan);
  const [routines, setRoutines] = useRoutineList(api, sync.version, sync.requestRef);
  const actionDeps = useMemo(
    () => ({ ...sync, setRoutines, setBusy, setFailure }),
    [sync, setRoutines],
  );
  const actions = useRoutineActions(actionDeps);
  const derived = useMemo(() => deriveRoutineViews(routines, currentId), [routines, currentId]);
  const error =
    failure !== undefined && failure.conversation === currentId ? failure.message : undefined;
  return useMemo(
    () => ({ ...derived, busy, error, refresh: sync.refresh, ...actions }),
    [derived, busy, error, sync.refresh, actions],
  );
}
