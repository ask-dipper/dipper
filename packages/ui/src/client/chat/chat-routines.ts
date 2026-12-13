// The routine list and actions shown alongside chat. The session provides the selected
// conversation and reacts when a routine run needs fresh conversation history.
import type { RoutineView } from "@dipper/core/browser";
import { reportWrote } from "../data/change-signal.ts";
import { errorMessage, settle } from "../data/load.ts";
import type { ChatApi } from "./chat-api.ts";
import type { RoutineBusy, RoutineController } from "./chat-controller.ts";

const NO_ROUTINES: readonly RoutineView[] = [];

type RoutineActions = Pick<
  RoutineController,
  "refresh" | "pause" | "resume" | "runNow" | "remove" | "revokeGrant"
>;

interface RoutineOptions {
  readonly api: Pick<
    ChatApi,
    | "listRoutines"
    | "pauseRoutine"
    | "resumeRoutine"
    | "runRoutine"
    | "removeRoutine"
    | "revokeRoutineGrant"
  >;
  readonly current: () => string | undefined;
  readonly changed: () => void;
  readonly afterRun: () => void;
  readonly subscribe: ((listener: () => void) => () => void) | undefined;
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

export class ChatRoutines {
  private readonly options: RoutineOptions;
  private active = false;
  private routinesList: readonly RoutineView[] = NO_ROUTINES;
  private routineRequest = 0;
  private routineBusy: RoutineBusy | undefined;
  private routineFailure:
    { readonly conversation: string | undefined; readonly message: string } | undefined;
  private unsubscribe: (() => void) | undefined;
  private readonly routineActions = this.buildRoutineActions();

  constructor(options: RoutineOptions) {
    this.options = options;
  }

  connect(): void {
    this.active = true;
    this.unsubscribe = this.options.subscribe?.(this.routineActions.refresh);
    this.refresh();
  }

  dispose(): void {
    this.active = false;
    this.routineRequest += 1;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  snapshot(current: string | undefined): RoutineController {
    const derived = deriveRoutineViews(this.routinesList, current);
    const routineError =
      this.routineFailure !== undefined && this.routineFailure.conversation === current
        ? this.routineFailure.message
        : undefined;
    return {
      ...derived,
      busy: this.routineBusy,
      error: routineError,
      ...this.routineActions,
    };
  }

  private buildRoutineActions(): RoutineActions {
    return {
      refresh: () => {
        this.refresh();
      },
      pause: (id) => {
        this.runRoutineAction({ id, action: "pause" }, async () => {
          this.replaceRoutine(await this.options.api.pauseRoutine(id));
        });
      },
      resume: (id) => {
        this.runRoutineAction({ id, action: "resume" }, async () => {
          this.replaceRoutine(await this.options.api.resumeRoutine(id));
        });
      },
      runNow: (id) => {
        this.runRoutineAction({ id, action: "run" }, async () => {
          await this.options.api.runRoutine(id);
          if (this.active) {
            this.options.afterRun();
          }
        });
      },
      remove: (id) => {
        this.runRoutineAction({ id, action: "remove" }, async () => {
          await this.options.api.removeRoutine(id);
          if (this.active) {
            this.routineRequest += 1;
            this.routinesList = this.routinesList.filter((each) => each.id !== id);
            this.options.changed();
          }
        });
      },
      revokeGrant: (id, grantId) => {
        this.runRoutineAction({ id, action: "revoke", grantId }, async () => {
          this.replaceRoutine(await this.options.api.revokeRoutineGrant(id, grantId));
        });
      },
    };
  }

  refresh(): void {
    if (!this.active) {
      return;
    }
    const req = ++this.routineRequest;
    void settle(this.options.api.listRoutines()).then((read) => {
      if (this.active && req === this.routineRequest && read.state === "loaded") {
        this.routinesList = read.value;
        this.options.changed();
      }
    });
  }

  private replaceRoutine(updated: RoutineView): void {
    if (!this.active) {
      return;
    }
    this.routineRequest += 1;
    this.routinesList = this.routinesList.map((each) => (each.id === updated.id ? updated : each));
    this.options.changed();
  }

  private runRoutineAction(nextBusy: RoutineBusy, work: () => Promise<void>): void {
    if (!this.active || this.routineBusy !== undefined) {
      return;
    }
    const conversation = this.options.current();
    this.routineBusy = nextBusy;
    this.routineFailure = undefined;
    this.options.changed();
    void work()
      .then(reportWrote)
      .catch((caught: unknown) => {
        if (this.active) {
          this.routineFailure = {
            conversation,
            message: errorMessage(caught),
          };
        }
      })
      .finally(() => {
        this.routineBusy = undefined;
        if (this.active) {
          this.options.changed();
        }
      });
  }
}
