// Plain-TypeScript chat session: owns the open conversation's view state, stream watching,
// first-send handshake, failed-send idempotency, and the Speed, Thinking, and approval settings.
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
import type { ChatApi, ConversationSetting } from "./chat-api.ts";
import { readKept, writeKept } from "../browser/stored.ts";
import type {
  ModelControl,
  ApprovalControl,
  SpeedControl,
  ThinkingControl,
} from "./chat-controller.ts";
import {
  chatReducer,
  detailOf,
  EMPTY_VIEW,
  type ChatAction,
  type ChatView,
  type Submitted,
} from "./state.ts";
import { piChoices } from "./pi-models.ts";
import {
  watchConversation,
  type ConversationEffects,
  type ConversationWatch,
} from "./conversation-watch.ts";
import { KeptConversations } from "./kept-conversations.ts";

const OPEN_WAIT_MS = 5_000;

/** Browser side effects injected at the session seam; omitted in plain-Node tests. */
export interface ChatHost {
  /** The page context attached to an outgoing message. */
  readonly pageContext?: (text: string) => PageContext | undefined;
  /** Starts per-conversation browser side effects (pointing, navigation, theme, change signals). */
  readonly watch?: () => ConversationEffects;
  /** Tells the app that the person's routines may have changed. */
  readonly onRoutinesChanged?: () => void;
}

interface ChatSessionOptions {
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
  readonly retry: (() => void) | undefined;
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

function createOptionsOf(
  view: ChatView,
  modelDefault: ThinkingLevel | undefined,
):
  | { readonly speed?: Speed; readonly thinking?: ThinkingLevel; readonly approval?: ApprovalMode }
  | undefined {
  // An approval mode left out starts the conversation in the workspace's own default.
  const { speed = "standard", thinking = modelDefault, approval } = view;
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

type SettingName = "speed" | "thinking" | "approval";

/** Each setting as the line that says it couldn't be changed names it. */
const SETTING_LABELS: Readonly<Record<SettingName, string>> = {
  speed: "the speed",
  thinking: "thinking level",
  approval: "the approval mode",
};

/** The open conversation. It reads nothing until it connects. */
export class ChatSession {
  private readonly api: ChatApi;
  private readonly refreshConversations: () => void;
  private readonly host: ChatHost;
  private readonly listeners = new Set<() => void>();
  private readonly openings = new Map<string, PromiseWithResolvers<undefined>>();
  private readonly kept: KeptConversations;

  private view: ChatView = EMPTY_VIEW;
  private connected = false;
  private selectionToken = {};
  // Overlapping follow-ups can settle in any order. Keep each failed request with its message.
  private readonly failedSends = new WeakMap<Message, NonNullable<Unsent>>();
  private pendingFirst: FirstSend | undefined;
  private watched: ConversationWatch | undefined;

  private newSpeeds: readonly Speed[] = [];
  private models: ChatStatus["models"];
  private preferred: string | undefined;
  private thinkingDefaults: ThinkingOptions | undefined;
  private approvalDefaults: ChatStatus["approvals"];
  /** The settings being saved. Two can save at once, but never one twice. */
  private readonly saving = new Set<SettingName>();

  private snapshot: ChatSessionSnapshot;

  constructor({ api, refreshConversations = () => undefined, host = {} }: ChatSessionOptions) {
    this.api = api;
    this.refreshConversations = refreshConversations;
    this.host = host;
    this.kept = new KeptConversations(api.get);
    this.snapshot = this.buildSnapshot();
  }

  readonly getSnapshot = (): ChatSessionSnapshot => this.snapshot;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Connects, or connects again after a disconnect, and returns what disconnects. */
  readonly connect = (): (() => void) => {
    if (!this.connected) {
      this.connected = true;
      this.loadCapabilities();
      this.syncWatch(true);
    }
    return this.disconnect;
  };

  private readonly disconnect = (): void => {
    if (!this.connected) {
      return;
    }
    this.connected = false;
    this.selectionToken = {};
    this.kept.stop();
    if (this.cancelFirstSend()) {
      this.view = chatReducer(this.view, { type: "first_settled", cancelled: true });
    }
    this.watched?.stop();
    this.watched = undefined;
  };

  /** Sends a message in the open conversation. */
  readonly send = (message: Message): void => {
    const target = this.view.conversation;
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
      void this.startFirstSend(submission, submit);
    } else if (this.view.running) {
      submit(target, true);
    } else {
      this.dispatch({ type: "sent", submission });
      submit(target);
    }
  };

  /** Sends a message in a new conversation, which keeps nothing the last one was set to. */
  readonly sendNew = (message: Message): void => {
    if (this.view.conversation !== undefined || this.view.starting === true) {
      this.startNew();
    }
    this.send(message);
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

  readonly select = (id: string): void => {
    if (id === this.view.conversation) {
      this.readCurrent();
    } else {
      this.resetConversation(id);
    }
  };

  /** Reads a conversation the person is about to open, such as one they point at in a list. */
  readonly readAhead = (id: string): void => {
    if (this.connected && id !== this.view.conversation) {
      this.kept.readSoon(id);
    }
  };

  readonly startNew = (): void => {
    this.resetConversation(undefined);
  };

  readonly remove = async (id: string): Promise<void> => {
    await this.api.remove(id);
    this.host.onRoutinesChanged?.();
    if (id === this.view.conversation) {
      this.resetConversation(undefined);
    }
    this.kept.forget(id);
    this.refreshConversations();
  };

  readonly readAgain = (): void => {
    this.readCurrent();
    this.refreshAll();
  };

  private readonly retry = (): void => {
    const last = lastMessage(this.view);
    if (last !== undefined) {
      this.send(last);
    }
  };

  private readonly cycleSpeed = (): void => {
    const speeds = this.offeredSpeeds();
    const next = speeds[(speeds.indexOf(this.view.speed ?? "standard") + 1) % speeds.length];
    if (next !== undefined) {
      this.applySetting("speed", { speed: next });
    }
  };

  private readonly selectThinking = (next: ThinkingLevel): void => {
    const active = activeThinking(this.view, this.thinkingDefaults);
    if (active !== undefined && next !== active.level) {
      this.applySetting("thinking", { thinking: next });
    }
  };

  private readonly selectApproval = (next: ApprovalMode): void => {
    const active = this.activeApproval();
    if (active !== undefined && next !== active.mode && active.modes.includes(next)) {
      this.applySetting("approval", { approval: next });
    }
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
            disabled: this.isHeld("speed"),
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
            disabled: this.isHeld("thinking"),
            select: this.selectThinking,
          };
    const chosen = this.activeApproval();
    const approval: ApprovalControl | undefined =
      chosen === undefined
        ? undefined
        : {
            ...chosen,
            disabled: this.isHeld("approval"),
            select: this.selectApproval,
          };
    const retry =
      this.view.canResend === true && lastMessage(this.view) !== undefined ? this.retry : undefined;
    return {
      current,
      view: this.view,
      speed,
      model: this.modelControl(),
      thinking,
      approval,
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
    void settle(this.api.status()).then((read) => {
      if (!this.connected || read.state !== "loaded") {
        return;
      }
      const { speeds = [], approvals, thinking, models = [] } = read.value;
      this.newSpeeds = speeds;
      this.approvalDefaults = approvals;
      this.thinkingDefaults = thinking;
      this.offerModels(piChoices(models));
      this.emit();
    });
  }

  /** Models to choose from bring their own thinking levels, in place of the status's. */
  private offerModels(choices: NonNullable<ChatStatus["models"]>): void {
    const saved = readKept("dipper.pi-model");
    const choice = choices.find((item) => item.id === saved) ?? choices[0];
    if (choice === undefined) {
      return;
    }
    this.models = choices;
    this.preferred = choice.id;
    this.thinkingDefaults = choice.thinking;
  }

  private syncWatch(kept = false): void {
    const target = this.connected ? this.view.conversation : undefined;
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
      onLost: () => {
        this.kept.forget(target);
        const detail = { history: [], questions: [] };
        this.dispatch({ type: "loaded", conversation: target, detail });
      },
      // A conversation its first message is only now making has nothing to read.
      first: this.view.starting === true ? undefined : this.kept.read(target),
      effects: this.host.watch?.(),
      kept,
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
    this.host.onRoutinesChanged?.();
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

  private async startFirstSend(submission: Submitted, submit: (id: string) => void): Promise<void> {
    if (this.pendingFirst !== undefined) {
      return;
    }
    const attempt: FirstSend = {};
    this.pendingFirst = attempt;
    const model = this.preferred;
    const settings = createOptionsOf(
      this.view,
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

  private resetConversation(id: string | undefined): void {
    this.selectionToken = {};
    this.stopFirstSend();
    const { conversation } = this.view;
    const detail = detailOf(this.view);
    if (conversation !== undefined && detail !== undefined) {
      this.kept.keep(conversation, detail);
    }
    this.dispatch({
      type: "reset",
      conversation: id,
      kept: id === undefined ? undefined : this.kept.get(id),
    });
  }

  private isHeld(name: SettingName): boolean {
    return this.saving.has(name) || this.view.starting === true;
  }

  private applySetting(name: SettingName, setting: ConversationSetting): void {
    const { conversation } = this.view;
    if (this.isHeld(name)) {
      return;
    }
    if (conversation === undefined) {
      this.dispatch({ type: "setting", conversation, setting });
      return;
    }
    this.saving.add(name);
    this.emit();
    void this.api
      .change(conversation, setting)
      .then(
        () => {
          this.dispatch({ type: "setting", conversation, setting });
          this.readCurrent(conversation);
        },
        (error: unknown) => {
          // The save may have landed, or another tab may have changed the setting: show what holds.
          this.readCurrent(conversation);
          this.dispatch({
            type: "failed",
            conversation,
            message: `Couldn't change ${SETTING_LABELS[name]}. ${errorMessage(error)}`,
            operation: "setting",
          });
        },
      )
      .finally(() => {
        this.saving.delete(name);
        if (this.connected) {
          this.emit();
        }
      });
  }
}
