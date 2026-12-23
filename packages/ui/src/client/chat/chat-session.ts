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
import type { Message } from "../page-chat.ts";
import { errorMessage, hasCode, settle } from "../data/load.ts";
import type { ChatApi } from "./chat-api.ts";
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

function createOptionsOf(view: ChatView, fresh: boolean, modelDefault: ThinkingLevel | undefined) {
  // A fresh chat ignores what the last one was set to. An approval mode left out starts the
  // conversation in the workspace's own default.
  const { speed = "standard", thinking = modelDefault, approval } = fresh ? {} : view;
  return { speed: speed === "standard" ? undefined : speed, thinking, approval };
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

/**
 * The thinking level in force and the levels to offer. A new conversation goes by the defaults until
 * the server sends its own. None when there is no choice.
 */
function activeThinking(
  view: ChatView,
  defaults: ThinkingOptions | undefined,
): { readonly level: ThinkingLevel; readonly levels: readonly ThinkingLevel[] } | undefined {
  const fallback = view.conversation === undefined || view.starting === true ? defaults : undefined;
  const levels = view.thinkingLevels ?? fallback?.levels;
  const level = view.thinking ?? fallback?.default;
  if (levels === undefined || levels.length <= 1 || level === undefined) {
    return undefined;
  }
  return { level, levels };
}

/** The settings a person changes in an open conversation, each saved on its own. */
type Setting = "speed" | "thinking" | "approval";

/** Its public actions are arrow functions, since React and the controls call them unbound. */
class SessionState implements ChatSession {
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

  /** The settings being saved. Each locks only its own control. */
  readonly saving = new Set<Setting>();

  newSpeeds: readonly Speed[] = [];
  models: ChatStatus["models"];
  preferred: string | undefined;
  thinkingDefaults: ThinkingOptions | undefined = undefined;
  approvalDefaults: ChatStatus["approvals"] = undefined;

  readonly routines: ChatRoutines;

  snapshot: ChatSessionSnapshot;

  constructor({ api, refreshConversations = () => undefined, host = {} }: ChatSessionOptions) {
    this.api = api;
    this.refreshConversations = refreshConversations;
    this.host = host;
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

  readonly getSnapshot = (): ChatSessionSnapshot => this.snapshot;

  readonly readAgain = (): void => {
    this.readCurrent();
    this.refreshAll();
  };

  readonly select = (id: string): void => {
    this.resetConversation(id);
  };

  readonly startNew = (): void => {
    this.resetConversation(undefined);
  };

  private readonly retryAction = (): void => {
    const last = lastMessage(this.view);
    if (last !== undefined) {
      this.send(last);
    }
  };

  private readonly cycleSpeed = (): void => {
    const speeds = this.offeredSpeeds();
    const speed = speeds[(speeds.indexOf(this.view.speed ?? "standard") + 1) % speeds.length];
    if (speed !== undefined) {
      this.applySetting("speed", "the speed", { speed }, async (id) =>
        this.api.setSpeed(id, speed),
      );
    }
  };

  private readonly selectThinking = (thinking: ThinkingLevel): void => {
    const active = activeThinking(this.view, this.thinkingDefaults);
    if (active !== undefined && thinking !== active.level) {
      this.applySetting("thinking", "thinking level", { thinking }, async (id) =>
        this.api.setThinking(id, thinking),
      );
    }
  };

  private readonly selectApproval = (approval: ApprovalMode): void => {
    const active = this.activeApproval();
    if (active !== undefined && approval !== active.mode && active.modes.includes(approval)) {
      this.applySetting("approval", "the approval mode", { approval }, async (id) =>
        this.api.setApproval(id, approval),
      );
    }
  };

  private bootstrap(): void {
    this.disposed = false;
    this.routines.connect();
    this.loadCapabilities();
    this.syncWatch();
  }

  readonly connect = (): (() => void) => {
    if (this.disposed) {
      this.bootstrap();
    }
    return this.dispose;
  };

  readonly dispose = (): void => {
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
  };

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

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
            disabled: this.saving.has("speed") || this.view.starting === true,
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
            disabled: this.saving.has("thinking") || this.view.starting === true,
            select: this.selectThinking,
          };
    const chosen = this.activeApproval();
    const approval: ApprovalControl | undefined =
      chosen === undefined
        ? undefined
        : {
            ...chosen,
            disabled: this.saving.has("approval") || this.view.starting === true,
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
    this.dispatch({ type: "sent", submission, starting: true });
    let id: string;
    try {
      ({ id } = await this.api.create({ ...settings, model }));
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

  readonly send = (message: Message, fresh = false): void => {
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
  };

  readonly answer = async (questionsId: string, answers: readonly Answer[]): Promise<void> => {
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
  };

  readonly stop = (): void => {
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
  };

  readonly withdraw = (requestId: string): void => {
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
  };

  private resetConversation(id: string | undefined): void {
    this.selectionToken = {};
    this.stopFirstSend();
    this.dispatch({ type: "reset", conversation: id });
  }

  readonly remove = async (id: string): Promise<void> => {
    await this.api.remove(id);
    this.host.onRoutinesChanged?.();
    if (id === this.view.conversation) {
      this.resetConversation(undefined);
    }
    this.refreshConversations();
  };

  private applySetting(
    setting: Setting,
    label: string,
    change: Pick<ChatView, Setting>,
    save: (conversation: string) => Promise<void>,
  ): void {
    const { conversation, starting } = this.view;
    if (this.saving.has(setting) || starting === true) {
      return;
    }
    if (conversation === undefined) {
      this.dispatch({ type: "setting", conversation, change });
      return;
    }
    this.saving.add(setting);
    this.emit();
    void save(conversation)
      .then(
        () => {
          this.dispatch({ type: "setting", conversation, change });
          this.readCurrent(conversation);
        },
        (error: unknown) => {
          // The save may have landed, or another tab may have changed the setting: show what holds.
          this.readCurrent(conversation);
          this.dispatch({
            type: "failed",
            conversation,
            message: `Couldn't change ${label}. ${errorMessage(error)}`,
            operation: "setting",
          });
        },
      )
      .finally(() => {
        this.saving.delete(setting);
        if (!this.disposed) {
          this.emit();
        }
      });
  }
}

export const createChatSession = (options: ChatSessionOptions): ChatSession =>
  new SessionState(options);
