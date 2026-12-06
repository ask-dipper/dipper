// Plain-TypeScript chat session: owns the open conversation's view state, stream watching,
// first-send handshake, failed-send idempotency, Fast/Thinking settings, and the chat's Routine controls.
// React and browser side effects sit behind thin adapters (`use-chat.ts` and `ChatHost`).
import type {
  Answer,
  PageContext,
  StreamEvent,
  ThinkingLevel,
  ThinkingOptions,
} from "@dipper/agent/browser";
import { errorMessage, hasCode, settle } from "../data/load.ts";
import type { ChatApi, Message } from "./chat-api.ts";
import type { FastControl, RoutineController, ThinkingControl } from "./chat-controller.ts";
import {
  chatReducer,
  EMPTY_VIEW,
  type ChatAction,
  type ChatView,
  type Submitted,
} from "./state.ts";

import { ChatRoutines } from "./chat-routines.ts";
import { watchWithRetry } from "./stream-watch.ts";

const OPEN_WAIT_MS = 5_000;

/** Browser side effects injected at the session seam; omitted in plain-Node tests. */
export interface ChatHost {
  /** The page context attached to an outgoing message. */
  readonly pageContext?: (text: string) => PageContext | undefined;
  /** Starts per-conversation browser side effects (pointing, navigation, theme, change signals). */
  readonly watch?: () => {
    readonly onEvent: (event: StreamEvent) => void;
    readonly stop: () => void;
  };
  /** Notifies other parts of the app when a conversation removal may have changed routines. */
  readonly onRoutinesChanged?: () => void;
  /** Subscribes to external routine changes so the session reloads the routine list. */
  readonly subscribeRoutinesChanged?: (listener: () => void) => () => void;
}

export interface ChatSessionOptions {
  readonly api: ChatApi;
  readonly refreshConversations?: () => void;
  readonly host?: ChatHost;
}

interface ChatSessionSnapshot {
  readonly current: string | undefined;
  readonly view: ChatView;
  readonly fast: FastControl | undefined;
  readonly thinking: ThinkingControl | undefined;
  readonly routines: RoutineController;
  readonly retry: (() => void) | undefined;
}

export interface ChatSession {
  readonly getSnapshot: () => ChatSessionSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
  /** Connects (or reconnects after dispose) and returns a cleanup function that disposes. */
  readonly connect: () => () => void;
  readonly dispose: () => void;
  readonly send: (message: Message, fresh?: boolean) => void;
  readonly answer: (questionsId: string, answers: readonly Answer[]) => Promise<void>;
  readonly stop: () => void;
  readonly withdraw: (requestId: string) => void;
  readonly select: (id: string) => void;
  readonly startNew: () => void;
  readonly remove: (id: string) => Promise<void>;
  readonly readAgain: () => void;
}

type Unsent = (Submitted & { readonly conversation: string }) | undefined;

interface FirstSend {
  opened?: PromiseWithResolvers<undefined>;
}

interface Watched {
  readonly id: string;
  readonly load: () => void;
  readonly reconnect: () => Promise<undefined> | undefined;
  readonly stop: () => void;
}

const refused = (error: unknown): boolean => hasCode(error, "conflict");

const isAgain = (
  before: Unsent,
  conversation: string | undefined,
  { text, images, files, bar, node }: Message,
): before is NonNullable<Unsent> =>
  before !== undefined &&
  before.conversation === conversation &&
  before.message.text === text &&
  before.message.images === images &&
  before.message.files === files &&
  before.message.bar === bar &&
  before.message.node === node;

async function whenOpen(opened: Promise<undefined>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, OPEN_WAIT_MS);
    });
    await Promise.race([opened, late]);
  } finally {
    clearTimeout(timer);
  }
}

function createOptionsOf(
  fast: boolean,
  thinking: ThinkingLevel | undefined,
  fresh: boolean,
): { readonly fast?: boolean; readonly thinking?: ThinkingLevel } | undefined {
  if (fresh || (!fast && thinking === undefined)) {
    return undefined;
  }
  return {
    ...(fast ? { fast: true } : {}),
    ...(thinking === undefined ? {} : { thinking }),
  };
}

function historyPersonMessage(history: ChatView["history"]): Message | undefined {
  const last = history.findLast(
    (item) => item.type === "person" || item.type === "answers" || item.type === "dipper",
  );
  if (last?.type !== "person" || last.images !== undefined || last.files !== undefined) {
    return undefined;
  }
  return {
    text: last.text,
    ...(last.bar === undefined ? {} : { bar: last.bar }),
    ...(last.node === undefined ? {} : { node: last.node }),
  };
}

function lastMessage(
  view: Pick<ChatView, "unsent" | "sent" | "settled" | "history">,
): Message | undefined {
  if (view.settled.length > 0) {
    return undefined;
  }
  return view.unsent ?? view.sent?.message ?? historyPersonMessage(view.history);
}

function newChatThinking(
  view: ChatView,
  defaults: ThinkingOptions | undefined,
): { readonly level: ThinkingLevel; readonly levels: readonly ThinkingLevel[] } | undefined {
  if (defaults === undefined || defaults.levels.length <= 1) {
    return undefined;
  }
  return { level: view.thinking ?? defaults.default, levels: defaults.levels };
}

function openChatThinking(
  view: ChatView,
  defaults: ThinkingOptions | undefined,
): { readonly level: ThinkingLevel; readonly levels: readonly ThinkingLevel[] } | undefined {
  const fallback = view.starting === true ? defaults : undefined;
  const levels = view.thinkingLevels ?? fallback?.levels;
  const level = view.thinking ?? fallback?.default;
  if (levels === undefined || levels.length <= 1 || level === undefined) {
    return undefined;
  }
  return { level, levels };
}

function activeThinking(
  view: ChatView,
  defaults: ThinkingOptions | undefined,
): { readonly level: ThinkingLevel; readonly levels: readonly ThinkingLevel[] } | undefined {
  return view.conversation === undefined
    ? newChatThinking(view, defaults)
    : openChatThinking(view, defaults);
}

interface SettingSpec<T> {
  readonly label: string;
  readonly save: (conversation: string, value: T) => Promise<void>;
  readonly actionOf: (conversation: string | undefined, value: T) => ChatAction;
  readonly isSaving: () => boolean;
  readonly setSaving: (saving: boolean) => void;
}

interface WatchCallbacks {
  readonly dispatch: (action: ChatAction) => void;
  readonly onRunEnd: () => void;
  readonly onOpenConversation: (conversationId: string) => void;
  readonly openings: Map<string, PromiseWithResolvers<undefined>>;
  readonly host: ChatHost;
}

function createHistoryLoader(
  conversation: string,
  api: ChatApi,
  dispatch: (action: ChatAction) => void,
  isLive: () => boolean,
): (onRefused?: () => void) => void {
  let request = 0;
  return (onRefused) => {
    const version = ++request;
    const latest = (): boolean => isLive() && version === request;
    void api.get(conversation).then(
      (detail) => {
        if (!latest()) {
          return;
        }
        dispatch({ type: "loaded", conversation, detail });
      },
      (error: unknown) => {
        if (latest()) {
          if (hasCode(error, "forbidden")) {
            onRefused?.();
          }
          dispatch({ type: "failed", conversation, message: errorMessage(error) });
        }
      },
    );
  };
}

function startWatch(conversation: string, api: ChatApi, callbacks: WatchCallbacks): Watched {
  let live = true;
  let opens = 0;
  const hostWatch = callbacks.host.watch?.();
  const load = createHistoryLoader(conversation, api, callbacks.dispatch, () => live);
  const stream = watchWithRetry((watcher) => api.watch(conversation, watcher), {
    onOpen: () => {
      if (!live) {
        return;
      }
      opens += 1;
      callbacks.dispatch({ type: "connection", connected: true });
      load();
      callbacks.openings.get(conversation)?.resolve(undefined);
    },
    onDrop: () => {
      callbacks.dispatch({ type: "connection", connected: false });
      load(() => {
        stream.stop();
      });
    },
    onEvent: (event) => {
      if (!live || (event.type === "idle" && opens < 2)) {
        return;
      }
      if (event.type === "open_conversation") {
        callbacks.onOpenConversation(event.conversation);
        return;
      }
      callbacks.dispatch({ type: "event", event });
      hostWatch?.onEvent(event);
      if (event.type === "run_end" || event.type === "dipper") {
        load();
        callbacks.onRunEnd();
      }
    },
  });
  return {
    id: conversation,
    load: () => {
      load();
    },
    reconnect: stream.reconnect,
    stop: () => {
      live = false;
      stream.stop();
      hostWatch?.stop();
    },
  };
}

class SessionState {
  readonly api: ChatApi;
  readonly refreshConversations: () => void;
  readonly host: ChatHost;
  readonly listeners = new Set<() => void>();
  readonly openings = new Map<string, PromiseWithResolvers<undefined>>();

  view: ChatView = EMPTY_VIEW;
  disposed = false;
  selectionToken = {};
  unsent: Unsent = undefined;
  latestSend: symbol | undefined = undefined;
  pendingFirst: FirstSend | undefined = undefined;
  watched: Watched | undefined = undefined;

  canUseFast = false;
  fastSaving = false;
  thinkingDefaults: ThinkingOptions | undefined = undefined;
  thinkingSaving = false;

  readonly routines: ChatRoutines;

  snapshot: ChatSessionSnapshot;

  readonly send: ChatSession["send"];
  readonly answer: ChatSession["answer"];
  readonly stop: ChatSession["stop"];
  readonly withdraw: ChatSession["withdraw"];
  readonly select: ChatSession["select"];
  readonly startNew: ChatSession["startNew"];
  readonly remove: ChatSession["remove"];
  readonly readAgain: ChatSession["readAgain"];
  readonly retryAction: () => void;
  readonly toggleFast: () => void;
  readonly selectThinking: (next: ThinkingLevel) => void;
  constructor({ api, refreshConversations = () => undefined, host = {} }: ChatSessionOptions) {
    this.api = api;
    this.refreshConversations = refreshConversations;
    this.host = host;

    this.send = (message, fresh = false) => {
      this.deliverMessage(message, fresh);
    };
    this.answer = async (questionsId, answers) => this.submitAnswer(questionsId, answers);
    this.stop = () => {
      this.stopRun();
    };
    this.withdraw = (requestId) => {
      this.withdrawMessage(requestId);
    };
    this.select = (id) => {
      this.resetConversation(id);
    };
    this.startNew = () => {
      this.resetConversation(undefined);
    };
    this.remove = async (id) => this.removeConversation(id);
    this.readAgain = () => {
      this.readCurrent();
      this.refreshAll();
    };
    this.retryAction = () => {
      const last = lastMessage(this.view);
      if (last !== undefined) {
        this.deliverMessage(last, false);
      }
    };
    this.toggleFast = () => {
      this.applyFast(this.view.fast !== true);
    };
    this.selectThinking = (next) => {
      const active = activeThinking(this.view, this.thinkingDefaults);
      if (active !== undefined && next !== active.level) {
        this.applyThinking(next);
      }
    };
    this.routines = new ChatRoutines({
      api,
      current: () => this.view.conversation,
      changed: () => {
        this.emit();
      },
      afterRun: this.readAgain,
      subscribe: host.subscribeRoutinesChanged?.bind(host),
    });
    this.snapshot = this.buildSnapshot();
    this.bootstrap();
  }

  private bootstrap(): void {
    this.disposed = false;
    this.routines.connect();
    this.loadCapabilities();
    this.syncWatch();
  }

  connect(): () => void {
    if (this.disposed) {
      this.bootstrap();
    }
    return () => {
      this.dispose();
    };
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.selectionToken = {};
    if (this.cancelFirstSend()) {
      this.view = chatReducer(this.view, { type: "first_settled", cancelled: true });
    }
    this.watched?.stop();
    this.watched = undefined;
    this.routines.dispose();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }

  private dispatch(action: ChatAction): void {
    const next = chatReducer(this.view, action);
    if (next === this.view) {
      return;
    }
    this.view = next;
    this.syncWatch();
    this.emit();
  }

  private buildSnapshot(): ChatSessionSnapshot {
    const current = this.view.conversation;
    const fastVisible = current === undefined ? this.canUseFast : this.view.fast !== undefined;
    const fast: FastControl | undefined = fastVisible
      ? {
          on: this.view.fast === true,
          disabled: this.fastSaving || this.view.starting === true,
          toggle: this.toggleFast,
        }
      : undefined;
    const active = activeThinking(this.view, this.thinkingDefaults);
    const thinking: ThinkingControl | undefined =
      active === undefined
        ? undefined
        : {
            level: active.level,
            levels: active.levels,
            disabled: this.thinkingSaving || this.view.starting === true,
            select: this.selectThinking,
          };
    const routines = this.routines.snapshot(current);
    const retry =
      this.view.canResend === true && lastMessage(this.view) !== undefined
        ? this.retryAction
        : undefined;
    return { current, view: this.view, fast, thinking, routines, retry };
  }

  private loadCapabilities(): void {
    void settle(this.api.canUseFast()).then((read) => {
      if (!this.disposed && read.state === "loaded" && read.value !== this.canUseFast) {
        this.canUseFast = read.value;
        this.emit();
      }
    });
    void settle(this.api.thinking()).then((read) => {
      if (!this.disposed && read.state === "loaded") {
        this.thinkingDefaults = read.value;
        this.emit();
      }
    });
  }

  private syncWatch(): void {
    const target = this.disposed ? undefined : this.view.conversation;
    if (this.watched?.id === target) {
      return;
    }
    this.watched?.stop();
    this.watched = undefined;
    if (target === undefined) {
      return;
    }
    this.watched = startWatch(target, this.api, {
      dispatch: (action) => {
        this.dispatch(action);
      },
      onRunEnd: () => {
        this.refreshAll();
      },
      onOpenConversation: (conversationId) => {
        this.refreshAll();
        this.resetConversation(conversationId);
      },
      openings: this.openings,
      host: this.host,
    });
  }

  private readCurrent(conversation?: string): void {
    if (
      this.watched !== undefined &&
      (conversation === undefined || this.watched.id === conversation)
    ) {
      this.watched.load();
    }
  }

  private refreshAll(): void {
    this.refreshConversations();
    this.routines.refresh();
  }

  private cancelFirstSend(): boolean {
    const attempt = this.pendingFirst;
    this.pendingFirst = undefined;
    attempt?.opened?.resolve(undefined);
    return attempt !== undefined;
  }

  private stopFirstSend(): boolean {
    if (!this.cancelFirstSend()) {
      return false;
    }
    this.dispatch({ type: "first_settled", cancelled: true });
    return true;
  }

  private prepareDelivery(
    target: string | undefined,
    message: Message,
  ): { readonly submission: Submitted; readonly deliver: (id: string) => Promise<void> } {
    const requestId = isAgain(this.unsent, target, message)
      ? this.unsent.requestId
      : crypto.randomUUID();
    const submission: Submitted = { message, requestId };
    const deliver = async (id: string): Promise<void> => {
      const attempt = Symbol();
      this.latestSend = attempt;
      const page = this.host.pageContext?.(message.text);
      try {
        await this.api.send(id, {
          ...message,
          requestId,
          ...(page === undefined ? {} : { page }),
        });
      } catch (error) {
        if (this.latestSend === attempt) {
          this.unsent = { ...submission, conversation: id };
        }
        throw error;
      }
      if (this.latestSend === attempt) {
        this.unsent = undefined;
      }
      this.refreshConversations();
    };
    return { submission, deliver };
  }

  private async startFirstSend(
    submission: Submitted,
    submit: (id: string) => void,
    fresh: boolean,
  ): Promise<void> {
    if (this.pendingFirst !== undefined) {
      return;
    }
    const attempt: FirstSend = {};
    this.pendingFirst = attempt;
    const createOptions = createOptionsOf(this.view.fast === true, this.view.thinking, fresh);
    this.dispatch({ type: "sent", submission, starting: true });
    let id: string;
    try {
      ({ id } = await (createOptions === undefined
        ? this.api.create()
        : this.api.create(createOptions)));
    } catch (error) {
      if (this.pendingFirst === attempt) {
        this.pendingFirst = undefined;
        this.dispatch({
          type: "failed",
          conversation: undefined,
          message: errorMessage(error),
          operation: "send",
        });
      }
      return;
    }
    if (this.pendingFirst !== attempt) {
      await this.api.remove(id).catch(() => undefined);
      return;
    }
    const opened = Promise.withResolvers<undefined>();
    attempt.opened = opened;
    this.openings.set(id, opened);
    this.dispatch({ type: "began", conversation: id });
    await whenOpen(opened.promise);
    this.openings.delete(id);
    if (this.pendingFirst === attempt) {
      this.pendingFirst = undefined;
      this.dispatch({ type: "first_settled" });
      submit(id);
    }
  }

  private deliverMessage(message: Message, fresh: boolean): void {
    const target = fresh ? undefined : this.view.conversation;
    const { submission, deliver } = this.prepareDelivery(target, message);
    const submit = (id: string, waits = false): void => {
      if (waits) {
        this.dispatch({ type: "waiting", submission });
      }
      const opening = this.watched?.id === id ? this.watched.reconnect() : undefined;
      const sent =
        opening === undefined ? deliver(id) : whenOpen(opening).then(async () => deliver(id));
      void sent.catch((error: unknown) => {
        this.dispatch({
          type: "failed",
          conversation: id,
          message: errorMessage(error),
          operation: "send",
          ...(waits ? { requestId: submission.requestId } : {}),
        });
      });
    };
    if (target === undefined) {
      void this.startFirstSend(submission, submit, fresh);
    } else if (this.view.running) {
      submit(target, true);
    } else {
      this.dispatch({ type: "sent", submission });
      submit(target);
    }
  }

  private async submitAnswer(questionsId: string, answers: readonly Answer[]): Promise<void> {
    const { conversation, questions } = this.view;
    const open = questions.find(({ id }) => id === questionsId);
    if (conversation === undefined || open === undefined) {
      return;
    }
    const showing = this.selectionToken;
    try {
      await this.api.answer(conversation, questionsId, answers);
      if (this.selectionToken === showing) {
        this.dispatch({ type: "answered", conversation, open, answers });
      }
    } catch (error) {
      if (!refused(error)) {
        throw error;
      }
    }
  }

  private stopRun(): void {
    const current = this.view.conversation;
    if (!this.stopFirstSend() && current !== undefined) {
      this.api.abort(current).catch((error: unknown) => {
        this.dispatch({
          type: "failed",
          conversation: current,
          message: `Couldn't stop this reply. ${errorMessage(error)}`,
          operation: "stop",
        });
      });
    }
  }

  private withdrawMessage(requestId: string): void {
    const current = this.view.conversation;
    if (current === undefined) {
      return;
    }
    this.api.withdraw(current, requestId).catch((error: unknown) => {
      if (!refused(error)) {
        this.dispatch({
          type: "failed",
          conversation: current,
          message: `Couldn't remove this message. ${errorMessage(error)}`,
          operation: "withdraw",
        });
      }
    });
  }

  private resetConversation(id: string | undefined): void {
    this.selectionToken = {};
    this.stopFirstSend();
    this.dispatch({ type: "reset", conversation: id });
  }

  private async removeConversation(id: string): Promise<void> {
    await this.api.remove(id);
    this.host.onRoutinesChanged?.();
    if (id === this.view.conversation) {
      this.resetConversation(undefined);
    }
    this.refreshConversations();
  }

  private applySetting<T>(spec: SettingSpec<T>, next: T): void {
    const { conversation, starting } = this.view;
    if (spec.isSaving() || starting === true) {
      return;
    }
    const saved = (): void => {
      this.dispatch(spec.actionOf(conversation, next));
      if (conversation !== undefined) {
        this.readCurrent(conversation);
      }
    };
    if (conversation === undefined) {
      saved();
      return;
    }
    spec.setSaving(true);
    this.emit();
    void spec
      .save(conversation, next)
      .then(saved, (error: unknown) => {
        this.dispatch({
          type: "failed",
          conversation,
          message: `Couldn't change ${spec.label}. ${errorMessage(error)}`,
          operation: "setting",
        });
      })
      .finally(() => {
        spec.setSaving(false);
        if (!this.disposed) {
          this.emit();
        }
      });
  }

  private applyFast(next: boolean): void {
    this.applySetting(
      {
        label: "Fast mode",
        save: this.api.setFast,
        actionOf: (conversation, fast) => ({ type: "fast", conversation, fast }),
        isSaving: () => this.fastSaving,
        setSaving: (saving) => {
          this.fastSaving = saving;
        },
      },
      next,
    );
  }

  private applyThinking(next: ThinkingLevel): void {
    this.applySetting(
      {
        label: "thinking level",
        save: this.api.setThinking,
        actionOf: (conversation, thinking) => ({ type: "thinking", conversation, thinking }),
        isSaving: () => this.thinkingSaving,
        setSaving: (saving) => {
          this.thinkingSaving = saving;
        },
      },
      next,
    );
  }
}

export function createChatSession(options: ChatSessionOptions): ChatSession {
  const session = new SessionState(options);
  return {
    getSnapshot: () => session.snapshot,
    subscribe: (listener) => session.subscribe(listener),
    connect: () => session.connect(),
    dispose: () => {
      session.dispose();
    },
    send: session.send,
    answer: session.answer,
    stop: session.stop,
    withdraw: session.withdraw,
    select: session.select,
    startNew: session.startNew,
    remove: session.remove,
    readAgain: session.readAgain,
  };
}
