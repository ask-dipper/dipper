// The app's draft on its page (concept/edit-lifecycle.md#app-drafts): the view Review
// shows, kept fresh as the agent or another editor changes it, and what the banner and Review do
// with it. Publishing or discarding ends the draft, and the page hears how.
import type { DraftView, ErrorCode } from "@dipper/core/browser";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ApiError, type Api } from "../api.ts";
import { useDraftChanges } from "../data/change-signal.ts";
import { useEvery } from "../data/refresh.ts";
import { errorMessage, hasCode } from "../data/load.ts";
import type { SendBatch, SendOp } from "../data/app-edit.ts";
import { isShortcut } from "../navigation/keys.ts";
import { isTyping } from "../navigation/typing.ts";

export type DraftCalls = Pick<
  Api,
  "getDraft" | "undoChange" | "editApp" | "publishDraft" | "discardDraft"
> &
  Partial<Pick<Api, "editAppBatch" | "testDraft">>;

/** How a draft ended: published (maybe with a warning), discarded, or gone by someone else's hand. */
export type DraftEnd =
  | { readonly how: "published"; readonly warning?: string | undefined }
  | { readonly how: "discarded" }
  | { readonly how: "gone" };

export interface DraftActions {
  /** True while a change runs or an edit waits to be sent, which keeps every button off. */
  readonly busy: boolean;
  /** Why the last change failed. */
  readonly problem: string | undefined;
  readonly undo: (change: string) => void;
  /** Undoes the person's own most recent change, as ⌘Z (Ctrl+Z off a Mac) does. */
  readonly undoLast: () => void;
  /** A gesture on the page: the same op the agent calls. Settles once the page shows the result. */
  readonly edit: SendOp;
  /** Sends several ops in one atomic app.edit call when supported. */
  readonly editBatch?: SendBatch | undefined;
  /** Publishes, naming any saved checks the person accepted though they didn't pass. */
  readonly publish: (acknowledge?: readonly string[]) => void;
  /** Runs a custom app's saved checks on the draft shown. */
  readonly runChecks?: (() => void) | undefined;
  readonly discard: () => void;
}

export interface DraftOnPage {
  /** The draft, or undefined while the app has none. */
  readonly view: DraftView | undefined;
  /** Shows a draft another command returned, such as a restored version. */
  readonly show: (view: DraftView) => void;
  readonly actions: DraftActions;
}

interface DraftOptions {
  readonly api: DraftCalls;
  readonly app: string;
  /** The draft the page loaded with. */
  readonly start: DraftView | undefined;
  /** False for someone who can't edit the app, who never has a draft to read. */
  readonly editor: boolean;
  readonly onEnd: (end: DraftEnd) => void;
}

const CONFLICT: ErrorCode = "conflict";

/** How often an open page reads the draft again, so another editor's change shows within it. */
const READ_EVERY_MS = 5000;

/**
 * Reads the draft again when a change is reported, when the window gets the focus back, and every
 * few seconds while the page shows, which catches changes from another editor, Slack, the CLI, or
 * external MCP (concept/edit-lifecycle.md#app-drafts).
 */
function useRefresh(refresh: () => void, on: boolean): void {
  const changes = useDraftChanges();
  const seen = useRef(changes);
  useEffect(() => {
    if (on && seen.current !== changes) {
      seen.current = changes;
      refresh();
    }
  }, [on, changes, refresh]);
  useEffect(() => {
    if (!on) {
      return undefined;
    }
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
    };
  }, [on, refresh]);
  useEvery(refresh, on ? READ_EVERY_MS : undefined);
}

/**
 * Whether a draft read again replaces the one shown: not when it is older, which a read that
 * started before a change of this person's own can be, nor when nothing in it changed.
 */
const newer = (next: DraftView, shown: DraftView | undefined): boolean =>
  shown === undefined ||
  next.version > shown.version ||
  (next.version === shown.version && JSON.stringify(next) !== JSON.stringify(shown));

/** The draft the person looked at, and how the page shows a newer one. */
interface Seen {
  readonly api: DraftCalls;
  readonly app: string;
  readonly version: number | undefined;
  readonly show: (next: DraftView) => void;
}

/**
 * Publishes or discards the draft at the version the person looked at. When core refuses it as a
 * conflict, shows the draft as it is now and says so if it changed since they looked.
 */
async function atSeen<T>(
  { api, app, version, show }: Seen,
  verb: "publish" | "discard",
  act: (version: number) => Promise<T>,
): Promise<T> {
  if (version === undefined) {
    throw new ApiError(`There is no draft to ${verb}.`);
  }
  try {
    return await act(version);
  } catch (error) {
    if (!hasCode(error, CONFLICT)) {
      throw error;
    }
    const now = await api.getDraft(app);
    show(now);
    if (now.version === version) {
      throw error;
    }
    throw new ApiError(`The draft changed since you looked. Check it, then ${verb} again.`, {
      cause: error,
      code: CONFLICT,
    });
  }
}

/**
 * Undoes on ⌘Z (Ctrl+Z off a Mac) while the draft has changes, except while typing in a field.
 * `can` checks at the key press itself, so a press right after another sends no second undo.
 * A layout effect listens in the same commit that shows the draft: a passive effect runs a task
 * later, so a press the moment the Undo button shows would do nothing.
 */
function useUndoKey(undo: () => void, on: boolean, can: () => boolean): void {
  useLayoutEffect(() => {
    if (!on) {
      return undefined;
    }
    const onKey = (event: KeyboardEvent): void => {
      if (isShortcut(event, "z") && !event.shiftKey && !isTyping(event.target) && can()) {
        event.preventDefault();
        undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [undo, on, can]);
}

type Scope = Pick<DraftOptions, "api" | "app" | "start">;

interface DraftState {
  readonly view: DraftView | undefined;
  readonly busy: boolean;
  readonly problem: string | undefined;
}

interface Session {
  readonly scope: Scope;
  state: DraftState;
  revision: number;
  /** Settles once the change in flight, and every edit waiting behind it, has run. */
  queue: Promise<void>;
  /** How many changes are in flight or waiting. */
  waiting: number;
  /** True while a publish or discard runs: it ends the draft, so no edit can follow it. */
  ending: boolean;
}

/**
 * How a change meets one already in flight: an edit waits for its turn, since each gesture is a
 * different change; an undo, publish, or discard is dropped, as a second press of the same button.
 */
type Turn = "wait" | "once" | "end";

const ENDING = "The draft is being published or discarded. Make the change again once it is done.";

const initial = (scope: Scope): DraftState => ({
  view: scope.start,
  busy: false,
  problem: undefined,
});

/** The current app's mutable session, and an immutable copy for each render. */
function useDraftState(scope: Scope) {
  const activeRef = useRef<Session>(undefined);
  const [kept, setKept] = useState<{ scope: Scope; state: DraftState }>();
  useLayoutEffect(() => {
    activeRef.current = {
      scope,
      state: initial(scope),
      revision: 0,
      queue: Promise.resolve(),
      waiting: 0,
      ending: false,
    };
    return () => {
      activeRef.current = undefined;
    };
  }, [scope]);
  const active = useCallback((): Session | undefined => {
    const session = activeRef.current;
    return session?.scope === scope ? session : undefined;
  }, [scope]);
  const update = useCallback((session: Session, patch: Partial<DraftState>) => {
    if (activeRef.current === session) {
      session.state = { ...session.state, ...patch };
      setKept({ scope: session.scope, state: session.state });
    }
  }, []);
  const state = kept?.scope === scope ? kept.state : initial(scope);
  return { state, active, update };
}

type DraftStateWork = ReturnType<typeof useDraftState>;

function useDraftView(scope: Scope, editor: boolean, onEnd: DraftOptions["onEnd"]) {
  const draft = useDraftState(scope);
  const { active, update } = draft;
  const show = useCallback(
    (view: DraftView) => {
      const session = active();
      if (session !== undefined) {
        session.revision += 1;
        update(session, { view });
      }
    },
    [active, update],
  );
  const finish = useCallback(
    (end: DraftEnd) => {
      const session = active();
      if (session !== undefined) {
        update(session, { view: undefined });
        onEnd(end);
      }
    },
    [active, onEnd, update],
  );
  const refresh = useCallback(() => {
    const session = active();
    if (session === undefined || session.state.busy) {
      return;
    }
    const revision = ++session.revision;
    const current = () => active() === session && session.revision === revision;
    void scope.api.getDraft(scope.app).then(
      (next) => {
        if (current() && newer(next, session.state.view)) {
          show(next);
        }
      },
      (error: unknown) => {
        // A failed read keeps the draft, unless someone else ended it.
        if (current() && session.state.view !== undefined && hasCode(error, "not_found")) {
          finish({ how: "gone" });
        }
      },
    );
  }, [active, scope, show, finish]);
  useRefresh(refresh, editor);
  return { ...draft, show, finish };
}

/**
 * Holds the lock while a command runs, and releases it even after publish or discard. Edits made
 * while one is in flight are sent after it, in the order they were made. An edit made while the
 * draft is ending is refused with a problem the person sees, never dropped in silence.
 */
function useChanges({ active, update, show }: DraftStateWork & Pick<DraftOnPage, "show">) {
  const run = useCallback(
    async (change: () => Promise<void>, turn: Turn): Promise<void> => {
      const session = active();
      if (session === undefined || (session.state.busy && turn !== "wait")) {
        return;
      }
      if (session.ending) {
        update(session, { problem: ENDING });
        return;
      }
      const first = session.waiting === 0;
      session.revision += 1;
      session.waiting += 1;
      session.ending = turn === "end";
      update(session, { busy: true, problem: undefined });
      // The first change is sent at once; one made while it runs waits for its turn.
      const started = first ? change() : session.queue.then(change);
      const ran = started.catch((error: unknown) => {
        update(session, { problem: errorMessage(error) });
      });
      session.queue = ran;
      await ran;
      session.waiting -= 1;
      if (session.waiting === 0) {
        session.ending = false;
        update(session, { busy: false });
      }
    },
    [active, update],
  );
  const changed = useCallback(
    async (change: () => Promise<DraftView>, turn: Turn, onSaved?: () => void) =>
      run(async () => {
        show(await change());
        onSaved?.();
      }, turn),
    [run, show],
  );
  return { run, changed };
}

function useBatchEdit(
  api: DraftCalls,
  app: string,
  changed: ReturnType<typeof useChanges>["changed"],
): SendBatch {
  return useCallback<SendBatch>(
    async (ops) => {
      if (ops.length === 0) {
        return true;
      }
      const batch = api.editAppBatch;
      let saved = false;
      await changed(
        async () => {
          if (batch === undefined) {
            if (ops.length === 1 && ops[0] !== undefined) {
              return api.editApp(app, ops[0]);
            }
            throw new ApiError("This client cannot save multiple edits together.");
          }
          return batch(app, ops);
        },
        "wait",
        () => {
          saved = true;
        },
      );
      return saved;
    },
    [changed, api, app],
  );
}

export function useDraft(options: DraftOptions): DraftOnPage {
  const { api, app, start, editor, onEnd } = options;
  const scope = useMemo(() => ({ api, app, start }), [api, app, start]);
  const shown = useDraftView(scope, editor, onEnd);
  const {
    state: { view, busy, problem },
    active,
    show,
    finish,
  } = shown;
  const { run, changed } = useChanges(shown);
  const canUndo = useCallback(() => {
    const state = active()?.state;
    return state !== undefined && !state.busy && (state.view?.changes.length ?? 0) > 0;
  }, [active]);
  const undoLast = useCallback(() => {
    void changed(async () => api.undoChange(app), "once");
  }, [changed, api, app]);
  useUndoKey(undoLast, editor && view !== undefined && view.changes.length > 0, canUndo);
  const edit = useCallback<SendOp>(
    async (op, onSaved) => changed(async () => api.editApp(app, op), "wait", onSaved),
    [changed, api, app],
  );
  const editBatch = useBatchEdit(api, app, changed);
  const seen: Seen = { api, app, version: view?.version, show };
  const actions: DraftActions = {
    busy,
    problem,
    undo: (change) => {
      void changed(async () => api.undoChange(app, change), "once");
    },
    undoLast,
    edit,
    editBatch,
    runChecks: () => {
      const { version } = seen;
      if (api.testDraft !== undefined && version !== undefined) {
        const { testDraft } = api;
        void changed(async () => testDraft(app, version), "once");
      }
    },
    publish: (acknowledge) => {
      void run(async () => {
        const { warning } = await atSeen(seen, "publish", async (version) =>
          api.publishDraft(app, version, acknowledge),
        );
        finish({ how: "published", warning });
      }, "end");
    },
    discard: () => {
      void run(async () => {
        await atSeen(seen, "discard", async (version) => api.discardDraft(app, version));
        finish({ how: "discarded" });
      }, "end");
    },
  };
  return { view, show, actions };
}
