// Plain-TypeScript chat session: owns the open conversation's view state, stream watching,
// first-send handshake, failed-send idempotency, and approval mode.
// React and browser side effects sit behind thin adapters (`use-chat.ts` and `ChatHost`).
import type { Answer, ChatStatus, PageContext, ApprovalMode } from "@dipper/agent/browser";
import type { Message } from "../page-chat.ts";
import { errorMessage, hasCode, settle } from "../data/load.ts";
import type { ChatApi, ConversationSetting } from "./chat-api.ts";
import type { ApprovalControl } from "./chat-controller.ts";
import { chatReducer, detailOf, EMPTY_VIEW, type ChatAction } from "./state.ts";
import type { ChatView, Submitted } from "./view.ts";
import {
  watchConversation,
  type ConversationEffects,
  type ConversationWatch,
} from "./conversation-watch.ts";
import { isOwnTurn } from "./shared-state.ts";
import { KeptConversations } from "./kept-conversations.ts";

const OPEN_WAIT_MS = 5_000;

/** Browser side effects injected at the session seam; omitted in plain-Node tests. */
export interface ChatHost {
  /** The page context attached to an outgoing message. */
  readonly pageContext?: (text: string) => PageContext | undefined;
  /** Starts per-conversation browser side effects (pointing, navigation, theme, change signals). */
  readonly watch?: (isOwnTurn: () => boolean) => ConversationEffects;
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
  readonly approval: ApprovalControl | undefined;
  /** Whether the workspace lets people share chats. */
  readonly sharingOn: boolean;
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
  { text, images, files, bar, node, appError }: Message,
): before is NonNullable<Unsent> =>
  before !== undefined &&
  before.conversation === conversation &&
  before.message.text === text &&
  before.message.images === images &&
  before.message.files === files &&
  before.message.bar === bar &&
  before.message.node === node &&
  before.message.appError === appError;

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

/** Whether the person wrote it. Only a shared chat says who did. */
const isBy = ({ by }: { readonly by?: string | undefined }, you: string | undefined): boolean =>
  by === undefined || by === you;

function historyPersonMessage(
  history: ChatView["history"],
  you: string | undefined,
): Message | undefined {
  const last = history.findLast(
    (item) => item.type === "person" || item.type === "answers" || item.type === "dipper",
  );
  if (
    last?.type !== "person" ||
    !isBy(last, you) ||
    last.images !== undefined ||
    last.files !== undefined
  ) {
    return undefined;
  }
  return {
    text: last.text,
    ...(last.bar === undefined ? {} : { bar: last.bar }),
    ...(last.node === undefined ? {} : { node: last.node }),
    ...(last.appError === undefined ? {} : { appError: last.appError }),
  };
}

function lastMessage(
  view: Pick<ChatView, "unsent" | "sent" | "settled" | "history" | "sharing">,
): Message | undefined {
  if (view.settled.length > 0) {
    return undefined;
  }
  return view.unsent ?? view.sent?.message ?? historyPersonMessage(view.history, view.sharing?.you);
}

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

  private approvalDefaults: ChatStatus["approvals"];
  private saving = false;
  private sharingOn = false;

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
    // One that closed is opened anew, since the person may have it again.
    if (id === this.view.conversation && this.view.closed !== true) {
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

  /** Leaves a chat someone else shared, which the person then can't open. */
  readonly leave = async (id: string): Promise<void> => {
    await this.api.leave(id);
    if (id === this.view.conversation) {
      this.resetConversation(undefined);
    }
    this.kept.forget(id);
    this.refreshConversations();
  };

  readonly invite = async (id: string, people: readonly string[]): Promise<void> => {
    await this.api.invite(id, people);
    this.readAgain();
  };

  readonly removePerson = async (id: string, person: string): Promise<void> => {
    await this.api.removePerson(id, person);
    this.readAgain();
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

  private readonly selectApproval = (next: ApprovalMode): void => {
    const active = this.activeApproval();
    if (active !== undefined && next !== active.mode && active.modes.includes(next)) {
      this.applySetting({ approval: next });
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

  private buildSnapshot(): ChatSessionSnapshot {
    const current = this.view.conversation;
    const chosen = this.activeApproval();
    const approval: ApprovalControl | undefined =
      chosen === undefined
        ? undefined
        : {
            ...chosen,
            disabled: this.isHeld(),
            select: this.selectApproval,
          };
    const retry =
      this.view.canResend === true && lastMessage(this.view) !== undefined ? this.retry : undefined;
    return {
      current,
      view: this.view,
      approval,
      sharingOn: this.sharingOn,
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
    return mode === undefined || modes === undefined || modes.length < 2
      ? undefined
      : { mode, modes };
  }

  private loadCapabilities(): void {
    void settle(this.api.status()).then((read) => {
      if (!this.connected || read.state !== "loaded") {
        return;
      }
      this.approvalDefaults = read.value.approvals;
      this.sharingOn = read.value.sharing === true;
      this.emit();
    });
  }

  private syncWatch(kept = false): void {
    const target = this.connected && this.view.closed !== true ? this.view.conversation : undefined;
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
      onClosed: () => {
        this.kept.forget(target);
        this.refreshConversations();
      },
      // A conversation its first message is only now making has nothing to read.
      first: this.view.starting === true ? undefined : this.kept.read(target),
      effects: this.host.watch?.(() => isOwnTurn(this.view)),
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
    const { approval } = this.view;
    const createOptions = approval === undefined ? undefined : { approval };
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

  private isHeld(): boolean {
    return this.saving || this.view.starting === true;
  }

  private applySetting(setting: ConversationSetting): void {
    const { conversation } = this.view;
    if (this.isHeld()) {
      return;
    }
    if (conversation === undefined) {
      this.dispatch({ type: "setting", conversation, setting });
      return;
    }
    this.saving = true;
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
            message: `Couldn't change the approval mode. ${errorMessage(error)}`,
            operation: "setting",
          });
        },
      )
      .finally(() => {
        this.saving = false;
        if (this.connected) {
          this.emit();
        }
      });
  }
}
