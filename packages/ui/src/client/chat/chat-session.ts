// Plain-TypeScript chat session: owns the open conversation's view state, stream watching,
// first-send handshake, failed-send idempotency, Speed/Thinking settings, and the chat's Routine controls.
// React and browser side effects sit behind thin adapters (`use-chat.ts` and `ChatHost`).
import type {
  Answer,
  ChatStatus,
  PageContext,
  ApprovalMode,
  Speed,
  ThinkingLevel,
  ThinkingOptions,
} from "@dipper/agent/browser";
import { errorMessage, hasCode, settle } from "../data/load.ts";
import type { ChatApi, Message } from "./chat-api.ts";
import { readKept, writeKept } from "../browser/stored.ts";
import type {
  ModelControl,
  RoutineController,
  ApprovalControl,
  SpeedControl,
  ThinkingControl,
} from "./chat-controller.ts";
import {
  chatReducer,
  EMPTY_VIEW,
  type ChatAction,
  type ChatView,
  type Submitted,
} from "./state.ts";

import { ChatRoutines } from "./chat-routines.ts";
import { piChoices } from "./pi-models.ts";
import {
  watchConversation,
  type ConversationEffects,
  type ConversationWatch,
} from "./conversation-watch.ts";

const OPEN_WAIT_MS = 5_000;

/** Browser side effects injected at the session seam; omitted in plain-Node tests. */
export interface ChatHost {
  /** The page context attached to an outgoing message. */
  readonly pageContext?: (text: string) => PageContext | undefined;
  /** Starts per-conversation browser side effects (pointing, navigation, theme, change signals). */
  readonly watch?: () => ConversationEffects;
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
  readonly speed: SpeedControl | undefined;
  readonly model: ModelControl | undefined;
  readonly thinking: ThinkingControl | undefined;
  readonly approval: ApprovalControl | undefined;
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

type Unsent =
  | (Submitted & { readonly conversation: string; readonly page: PageContext | undefined })
  | undefined;

interface FirstSend {
  opened?: PromiseWithResolvers<undefined>;
}

const refused = (error: unknown): boolean => hasCode(error, "conflict");

function sameSelection(a: Message["working"], b: Message["working"]) {
  return a?.id === b?.id && a?.version === b?.version;
}
const isAgain = (
  before: Unsent,
  conversation: string | undefined,
  { text, images, files, bar, node, withoutNote, working }: Message,
): before is NonNullable<Unsent> =>
  before !== undefined &&
  before.conversation === conversation &&
  before.message.withoutNote === withoutNote &&
  sameSelection(before.message.working, working) &&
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
  view: ChatView,
  fresh: boolean,
  modelDefault: ThinkingLevel | undefined,
):
  | { readonly speed?: Speed; readonly thinking?: ThinkingLevel; readonly approval?: ApprovalMode }
  | undefined {
  // A fresh chat ignores what the last one was set to. An approval mode left out starts the
  // conversation in the workspace's own default.
  const { speed = "standard", thinking = modelDefault, approval } = fresh ? {} : view;
  const options = {
    ...(speed === "standard" ? {} : { speed }),
    ...(thinking === undefined ? {} : { thinking }),
    ...(approval === undefined ? {} : { approval }),
  };
  return Object.keys(options).length === 0 ? undefined : options;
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

export function lastMessage(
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

class SessionState {
  readonly api: ChatApi;
  readonly refreshConversations: () => void;
  readonly host: ChatHost;
  readonly listeners = new Set<() => void>();
  readonly openings = new Map<string, PromiseWithResolvers<undefined>>();

  view: ChatView = EMPTY_VIEW;
  disposed = false;
  selectionToken = {};
  // Overlapping follow-ups can settle in any order. Keep each failed request with its message.
  readonly failedSends = new WeakMap<Message, NonNullable<Unsent>>();
  pendingFirst: FirstSend | undefined = undefined;
  watched: ConversationWatch | undefined = undefined;

  newSpeeds: readonly Speed[] = [];
  speedSaving = false;
  models: ChatStatus["models"];
  preferred: string | undefined;
  thinkingDefaults: ThinkingOptions | undefined = undefined;
  thinkingSaving = false;
  approvalDefaults: ChatStatus["approvals"] = undefined;
  approvalSaving = false;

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
  readonly cycleSpeed: () => void;
  readonly selectThinking: (next: ThinkingLevel) => void;
  readonly selectApproval: (next: ApprovalMode) => void;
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
    this.cycleSpeed = () => {
      const speeds = this.offeredSpeeds();
      const next = speeds[(speeds.indexOf(this.view.speed ?? "standard") + 1) % speeds.length];
      if (next !== undefined) {
        this.applySpeed(next);
      }
    };
    this.selectThinking = (next) => {
      const active = activeThinking(this.view, this.thinkingDefaults);
      if (active !== undefined && next !== active.level) {
        this.applyThinking(next);
      }
    };
    this.selectApproval = (next) => {
      this.applyApproval(next);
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

  private modelControl(): ModelControl | undefined {
    const locked = this.view.conversation !== undefined || this.view.starting === true;
    const id = this.view.conversation === undefined ? this.preferred : this.view.model;
    if (id === undefined || !this.models) {
      return undefined;
    }
    return {
      id,
      choices: this.models,
      disabled: locked,
      select: (next) => {
        const choice = this.models?.find((item) => item.id === next);
        if (
          !choice ||
          this.view.conversation !== undefined ||
          this.view.starting === true ||
          next === this.preferred
        ) {
          return;
        }
        this.preferred = choice.id;
        writeKept("dipper.pi-model", choice.id);
        this.thinkingDefaults = choice.thinking;
        this.view = { ...this.view, thinking: undefined };
        this.emit();
      },
    };
  }

  private buildSnapshot(): ChatSessionSnapshot {
    const current = this.view.conversation;
    const speeds = this.offeredSpeeds();
    const speed: SpeedControl | undefined =
      speeds.length > 1
        ? {
            speed: this.view.speed ?? "standard",
            speeds,
            disabled: this.speedSaving || this.view.starting === true,
            cycle: this.cycleSpeed,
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
    const chosen = this.activeApproval();
    const approval: ApprovalControl | undefined =
      chosen === undefined
        ? undefined
        : {
            ...chosen,
            disabled: this.approvalSaving || this.view.starting === true,
            select: this.selectApproval,
          };
    const routines = this.routines.snapshot(current);
    const retry =
      this.view.canResend === true && lastMessage(this.view) !== undefined
        ? this.retryAction
        : undefined;
    return {
      current,
      view: this.view,
      speed,
      model: this.modelControl(),
      thinking,
      approval,
      routines,
      retry,
    };
  }

  /**
   * The mode in force and the modes to offer: the shown conversation's, or a new conversation's
   * before it exists, which starts in the workspace's default unless the person picked another.
   */
  private activeApproval():
    { readonly mode: ApprovalMode; readonly modes: readonly ApprovalMode[] } | undefined {
    const { conversation, approval, approvals } = this.view;
    const defaults = this.approvalDefaults;
    const mode = approval ?? (conversation === undefined ? defaults?.default : undefined);
    const modes = (conversation === undefined ? undefined : approvals) ?? defaults?.modes;
    return mode === undefined || modes === undefined ? undefined : { mode, modes };
  }

  /** The speeds to offer: the shown conversation's, or a new conversation's before it exists. */
  private offeredSpeeds(): readonly Speed[] {
    return this.view.conversation === undefined ? this.newSpeeds : (this.view.speeds ?? []);
  }

  private loadCapabilities(): void {
    void settle(this.api.speeds()).then((read) => {
      if (!this.disposed && read.state === "loaded") {
        this.newSpeeds = read.value;
        this.emit();
      }
    });
    if (this.api.models) {
      void settle(this.api.models()).then((read) => {
        if (this.disposed || read.state !== "loaded" || !read.value) {
          return;
        }
        const choices = piChoices(read.value);
        if (choices.length === 0) {
          return;
        }
        this.models = choices;
        const saved = readKept("dipper.pi-model");
        const choice = this.models.find((item) => item.id === saved) ?? this.models[0];
        this.preferred = choice?.id;
        this.thinkingDefaults = choice?.thinking;
        this.emit();
      });
    }
    void settle(this.api.approvals()).then((read) => {
      if (!this.disposed && read.state === "loaded") {
        this.approvalDefaults = read.value;
        this.emit();
      }
    });
    void settle(this.api.thinking()).then((read) => {
      if (!this.disposed && !this.models && read.state === "loaded") {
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
    this.watched = watchConversation(target, this.api, {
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
      onOpen: () => {
        this.openings.get(target)?.resolve(undefined);
      },
      effects: this.host.watch?.(),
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
    const prior = this.view.unsent ?? this.view.sent?.message;
    const failed = this.failedSends.get(message) ?? (prior && this.failedSends.get(prior));
    const retry = isAgain(failed, target, message) ? failed : undefined;
    const requestId = retry?.requestId ?? crypto.randomUUID();
    // Capture before opening a conversation or reconnecting. A retry sends the same request.
    const page = retry === undefined ? this.host.pageContext?.(message.text) : retry.page;
    const submission: Submitted = { message, requestId };
    const deliver = async (id: string): Promise<void> => {
      if (retry !== undefined) {
        this.failedSends.delete(retry.message);
      }
      try {
        await this.api.send(id, {
          ...message,
          requestId,
          ...(page === undefined ? {} : { page }),
        });
      } catch (error) {
        this.failedSends.set(message, { ...submission, conversation: id, page });
        throw error;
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
    const model = this.preferred;
    const settings = createOptionsOf(
      this.view,
      fresh,
      model !== undefined ? this.thinkingDefaults?.default : undefined,
    );
    const createOptions = model !== undefined ? { ...settings, model } : settings;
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
    this.dispatch({ type: "began", conversation: id, model });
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
        // The save may have landed, or another tab may have changed the setting: show what holds.
        this.readCurrent(conversation);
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

  private applySpeed(next: Speed): void {
    this.applySetting(
      {
        label: "the speed",
        save: this.api.setSpeed,
        actionOf: (conversation, speed) => ({ type: "speed", conversation, speed }),
        isSaving: () => this.speedSaving,
        setSaving: (saving) => {
          this.speedSaving = saving;
        },
      },
      next,
    );
  }

  private applyApproval(next: ApprovalMode): void {
    const active = this.activeApproval();
    if (active === undefined || next === active.mode || !active.modes.includes(next)) {
      return;
    }
    this.applySetting(
      {
        label: "the approval mode",
        save: this.api.setApproval,
        actionOf: (conversation, approval) => ({ type: "approval", conversation, approval }),
        isSaving: () => this.approvalSaving,
        setSaving: (saving) => {
          this.approvalSaving = saving;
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
