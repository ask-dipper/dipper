// The open agent: one Harness over one storage, with the dipper extension installed, and the calls
// a chat server makes. One process owns the storage at a time (concept/agent-runtime.md).
import {
  DEFAULT_THINKING_LEVEL,
  mayRaiseWorkspace,
  personKey,
  readClientConfig,
  Refused,
  saveRoutineGrant,
  type AiCatalog,
  type Approvals,
  type ChatWork,
  type ChatOffReason,
  type Context,
  type Conversations,
  type FeedbackStore,
  type LedgerTotals,
  type RoutineRunner,
  type RoutineStore,
  type StoredImage,
  type SummaryWriter,
  type UsageAlert,
  type UsageLedger,
  type PendingGrant,
} from "@dipper/core";
import { finishedReply } from "./conversations/latest.ts";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai";
import {
  createRegistry,
  Harness,
  ProviderDoc,
  type Conversation,
  type ConversationId,
  type ModelRef,
  type Storage,
} from "@earendil-works/pi-durable";
import { notices } from "./conversations/notice.ts";
import { droppedOnClose, onceIdle } from "./conversations/after-run.ts";
import {
  deleteConversation,
  findConversation,
  unrecordedConversations,
  knownIds,
  listConversations,
  markUnread,
  ownConversation,
  summaryWithRuns,
  type Store,
} from "./conversations/conversations.ts";
import type { RoutingRecord } from "./conversations/docs.ts";
import { unrecorded } from "./conversations/usage-marks.ts";
import { questionSnapshot } from "./conversations/questions-state.ts";
import { watchConversation } from "./chat/events.ts";
import { settledWithin } from "./chat/settled.ts";
import {
  speedConversations,
  speedRequests,
  type SpeedConversations,
} from "./conversations/speed.ts";
import {
  approvalConversations,
  defaultApproval,
  type ApprovalConversations,
} from "./conversations/approval-mode.ts";
import {
  conversationThinking,
  resetUnpinnedThinking,
  setConversationThinking,
  thinkingOptionsOf,
} from "./conversations/thinking.ts";
import { applyTurnOneRouting, awaitsRouting } from "./models/router.ts";
import { currentModels, readsImages, type CurrentModels } from "./models/current.ts";
import { modelKeeper, type ModelKeeper } from "./models/keep-model.ts";
import { fixedSettings, type LiveSettings, type ModelSettings } from "./models/live-settings.ts";
import { startFollowing, type Following } from "./follow/follower.ts";
import { dipperExtension } from "./extension.ts";
import { historyFor } from "./chat/history.ts";
import { refreshKeyForms } from "./chat/key-forms.ts";
import { usageOf } from "./usage/conversation.ts";
import { baselinesFor } from "./usage/baselines.ts";
import { allowedRunner } from "./hooks/allowed.ts";
import { hostedBackend } from "./hosted.ts";
import { checkFiles, type CheckedFile } from "./attachments/csv-files.ts";
import { checkImages, imageOf } from "./attachments/images.ts";
import { approvalsHere, ranOf } from "./conversations/allowed-work.ts";
import { answerQuestions } from "./conversations/answer-questions.ts";
import { finishWrite, submitAnswers } from "./conversations/questions-state.ts";
import {
  alreadySent,
  sendMessage,
  withdrawMessage,
  type Message,
} from "./conversations/messages.ts";
import { settlePhrase } from "./phrases/phrase-run.ts";
import { checkPhrases } from "./phrases/phrases.ts";
import { withSkill } from "./conversations/skill-run.ts";
import { createRoutineRunner } from "./routines/runner.ts";
import { turnEnds, type TurnEnds } from "./routines/turn-ends.ts";
import { runRecorder, type RunRecorder } from "./usage/run-recorder.ts";
import { runStopper, throwLater, type ChatBackend, type Runtime } from "./runtime.ts";
import {
  checkLimits,
  hostLimitReached,
  hostUsedUp,
  reachedLimit,
  type Spending,
} from "./usage/spending.ts";
import { stepTelemetry } from "./usage/traces.ts";
import type { ChatStatus, ConversationDetail } from "./browser.ts";
import type { AgentEvent, CommandRun, StepTracer } from "./types.ts";

const context = BACKGROUND_CONTEXT;

/**
 * Dipper's in-app agent. Every call names the person, whose conversations alone it reaches.
 * Conversations is what core's conversation.* commands call. The rest serves the web server's
 * event streams, its timers, and tests.
 */
export interface Agent extends Omit<Conversations, "create">, Pick<SpeedConversations, "create"> {
  readonly modelChoices?: ChatStatus["models"];
  readonly work: ChatWork;
  /**
   * Reads the AI settings and keys again, so a call after it goes by them. Every message, answer,
   * new conversation and routine does this itself. It never rejects: settings Dipper can't read
   * leave the last ones in place, and go to onError.
   */
  refresh(): Promise<void>;
  /** Whether chat is on: an AI model is chosen, and no admin turned it off. */
  available(): boolean;
  /** Why chat is off, or undefined while it is on. */
  offReason(): ChatOffReason | undefined;
  /** Writes app summaries on the fast model. Undefined while that model can't answer. */
  readonly quickWriter: Context["quickWriter"];
  readonly summaryWriter: SummaryWriter | undefined;
  /** What Dipper knows of AI models. Left out by a chat with models of its own. */
  readonly aiCatalog?: AiCatalog;
  /**
   * Sends a message. It resolves once the message is stored, before the agent answers. Rejects
   * with UsageCeilingReached once the workspace or the person reaches a spending limit, with
   * ModelNotReady when no AI model can answer, with ImagesNotSupported when the message has images
   * the AI model can't read, with ImageRefused when one of them is wrong, and with FileRefused when
   * one of its CSV files is.
   */
  readonly send: (
    email: string,
    id: string,
    message: Message,
    approvals?: Approvals,
  ) => Promise<void>;
  /** Resolves once the agent has finished working on the conversation. */
  idle(email: string, id: string): Promise<void>;
  /** Sends the conversation's events to the listener until the returned function is called. */
  watch(
    email: string,
    id: string,
    listener: (event: AgentEvent) => void,
  ): Promise<() => Promise<void>>;
  /** The conversation's AI model use so far. */
  usage(email: string, id: string): Promise<LedgerTotals>;
  /** Runs scheduled routine turns in conversations (concept/routines.md). */
  readonly routineRunner: RoutineRunner;
  close(): Promise<void>;
}

interface CommonSetup extends ModelSettings {
  readonly storage: Storage;
  readonly models: Models;
  /** The settings above as an admin changes them. Left out, they never change. */
  readonly live?: LiveSettings | undefined;
  /** An extra prompt section for controlled Acme experiments only. */
  readonly experimentInstructions?: string;
  /** The developer's local Pi sign-in is available. */
  readonly localCodex?: boolean;
  readonly modelIds?: readonly string[] | undefined;
  /** Whether a local Codex chat offers Ultrafast on the AI models that have it. Defaults to no. */
  readonly ultrafast?: boolean;
  readonly now?: () => Date;
  /**
   * Where a failure in the background goes, such as stopping or recording a run, for the host to
   * log and report. Left out, it is thrown on its own, which ends a process that doesn't catch it.
   */
  readonly onError?: (error: unknown) => void;
  /** Where the agent reports a question the Cube model can't answer. Left out, it can't. */
  readonly feedback?: Pick<FeedbackStore, "reportGap">;
  /**
   * Told when the month's spend crosses 80% or 100% of fair use, or a limit, for the host to
   * log and report. The package itself prints nothing.
   */
  readonly onAlert?: (alert: UsageAlert) => void;
  /**
   * Where each run's steps go as a trace, in whatever backend the host adds: the run, its AI model
   * calls, and its tool calls, never their words. Left out, nowhere.
   */
  readonly tracer?: StepTracer | undefined;
  /**
   * Told of each command the agent ran, with its input and result, as the evals check them
   * (concept/evals.md). They hold the person's data, so a host never logs or keeps them.
   */
  readonly onCommand?: ((run: CommandRun) => void) | undefined;
  /** Each person's routines, so deleting a conversation pauses any routine targeting it. */
  readonly routines?: RoutineStore | undefined;
}

export interface AgentSetup extends CommonSetup {
  /**
   * The command context of a person in the client repo. The agent sets the surface. openAgent
   * builds it from the config, as the CLI does, when it is left out there.
   */
  readonly contextOf: (email: string) => Promise<Context>;
  /** The client's time zone and caps, which a run is recorded in even once its person is gone. */
  readonly clientOf: () => Promise<Pick<Context, "timezone" | "caps">>;
  /** Where each run's AI model use is written. Left out, nothing is recorded or capped. */
  readonly ledger?: UsageLedger;
  /** The host's limit for their own AI keys, in US dollars a month. Left out, there is none. */
  readonly hostLimitUsd?: number | undefined;
  /**
   * The workspace's limit from when Dipper last ran on the host's key, read each time, while it still
   * holds for that key. Left out, there is none.
   */
  readonly heldLimitUsd?: (() => Promise<number | undefined>) | undefined;
}

type Setup =
  AgentSetup | (CommonSetup & { readonly backend: ChatBackend; readonly ledger?: never });

async function openHarness(
  setup: Setup,
  runtime: Runtime,
  routingOf: (conversationId: string) => RoutingRecord | undefined,
): Promise<Harness> {
  const registry = createRegistry();
  registry.install(dipperExtension(runtime));
  const priority =
    setup.localCodex === true
      ? speedRequests(setup.models, runtime.backend.contextOf, setup.ultrafast === true)
      : undefined;
  if (priority !== undefined) {
    registry.install(priority.extension);
  }
  const telemetry =
    setup.tracer === undefined ? {} : { telemetry: stepTelemetry(setup.tracer, routingOf) };
  return Harness.open(
    setup.storage,
    { models: priority?.models ?? setup.models, registry, ...telemetry },
    context,
  );
}

function runtimeOf(
  setup: Setup,
  harnessOf: () => Harness,
  deps: {
    readonly current: () => CurrentModels;
    readonly live: LiveSettings;
    readonly keeper: ModelKeeper;
    readonly now: () => Date;
    readonly late: { runner?: RoutineRunner };
  },
): Runtime {
  const { current, live, keeper } = deps;
  return {
    get seesImages() {
      return current().seesImages;
    },
    get judge() {
      return current().judge;
    },
    keepModel: keeper.keepRunning,
    backend:
      "backend" in setup
        ? setup.backend
        : hostedBackend(
            async (email) => ({
              ...(await setup.contextOf(email)),
              ...aiOf(current(), live.catalog),
            }),
            deps.late,
          ),
    harness: harnessOf,
    stopRun: runStopper(harnessOf, setup.onError),
    ...(setup.feedback === undefined ? {} : { gaps: { feedback: setup.feedback, now: deps.now } }),
    onCommand: setup.onCommand,
    experimentInstructions: setup.experimentInstructions,
  };
}

/** What a command needs of the agent's models, as they are now. */
function aiOf(
  { quickWriter, summaryWriter }: Pick<CurrentModels, "quickWriter" | "summaryWriter">,
  aiCatalog: AiCatalog | undefined,
): Pick<Context, "aiCatalog" | "quickWriter" | "summaryWriter"> {
  return {
    quickWriter,
    ...(summaryWriter === undefined ? {} : { summaryWriter }),
    ...(aiCatalog === undefined ? {} : { aiCatalog }),
  };
}

/** The conversations in the Harness, and what a new one starts with as the settings are now. */
async function storeOver(
  harness: Harness,
  current: () => CurrentModels,
  { modelIds, now }: Pick<Store, "modelIds" | "now">,
): Promise<Store> {
  return {
    harness,
    ids: await knownIds(harness),
    modelIds,
    get model() {
      return current().model;
    },
    get thinking() {
      return current().startThinking;
    },
    get approval() {
      return defaultApproval(current().judge !== undefined);
    },
    now,
  };
}

/** What is made after what needs it. */
interface Late {
  runner?: RoutineRunner;
  spending?: Spending | undefined;
  recorder?: RunRecorder;
}

/** What a run may still use of the host's keys. It has every request on one ask the limit too. */
function hostMoney(
  { hostKeys }: LiveSettings,
  harnessOf: () => Harness,
  late: Late,
): Pick<Parameters<typeof modelKeeper>[0], "usedUp" | "letThrough"> {
  hostKeys?.use.limitedBy(
    async () => late.spending !== undefined && (await hostLimitReached(late.spending)),
  );
  return {
    usedUp: async (model) => hostUsedUp(late.spending, model),
    letThrough: async (id) => {
      const session = await sessionOf(harnessOf(), id);
      return session !== undefined && hostKeys?.use.isLetThrough(session) === true;
    },
  };
}

/** Opens the Harness, installs the dipper extension, and resumes work a last process left. */
export async function startAgent(setup: Setup): Promise<Agent> {
  const { opened, harnessOf } = openingHarness();
  const now = setup.now ?? (() => new Date());
  const onError = setup.onError ?? throwLater;
  const live = setup.live ?? fixedSettings(setup);
  const { models } = setup;
  const current = currentModels(live, models, { onAlert: setup.onAlert, report: onError });
  // A phrase that could write stops Dipper here, before any message is settled.
  checkPhrases();
  const routingByConversation = new Map<string, RoutingRecord>();
  const late: Late = {};
  const keeper = modelKeeper({
    live,
    models,
    harness: harnessOf,
    ...hostMoney(live, harnessOf, late),
    onRouting: (id, record) => routingByConversation.set(id, record),
  });
  const runtime = runtimeOf(setup, harnessOf, { current, live, keeper, now, late });
  const harness = await openHarness(setup, runtime, (id) => routingByConversation.get(id));
  opened.harness = harness;
  const store = await storeOver(harness, current, { modelIds: setup.modelIds, now });
  // Before the Harness resumes a run, so a resumed run's use counts as from before.
  const before = baselinesFor(setup.ledger, harness, store.ids);
  const spending = spendingOf(setup, store.now, live, {
    baseline: before.of,
    unbooked: async () => (await late.recorder?.unbooked()) ?? [],
  });
  late.spending = spending;
  const leftOver = new Set((await unrecorded(harness)).map(({ id }) => id));
  harness.resume();
  const recorder = runRecorder({
    spending,
    harness,
    report: onError,
    hostKeys: live.hostKeys,
    leftOver,
  });
  late.recorder = recorder;
  if (setup.ledger !== undefined) {
    recordMissed(store, recorder).catch(onError);
  }
  return agentOver(store, runtime, {
    spending,
    recorder,
    onError,
    models,
    live,
    keeper,
    current,
    routingByConversation,
    speed: speedConversations(store, models, runtime.backend.contextOf, {
      enabled: setup.localCodex === true,
      ultrafast: setup.ultrafast === true,
    }),
    beforeRun: before.take,
    routines: setup.routines,
    late,
    turns: turnEnds(),
  });
}

function spendingOf(
  setup: Setup,
  now: () => Date,
  { hostKeys, catalog }: LiveSettings,
  counted: Pick<Spending, "baseline" | "unbooked">,
): Spending | undefined {
  if (setup.ledger === undefined) {
    return undefined;
  }
  return {
    ledger: setup.ledger,
    contextOf: setup.contextOf,
    clientOf: setup.clientOf,
    now,
    onAlert: setup.onAlert,
    hostLimitUsd: setup.hostLimitUsd,
    heldLimitUsd: setup.heldLimitUsd,
    onHostKey: hostKeys?.on,
    mayRaise: async (email) => {
      const person = await setup.contextOf(email);
      const config = await readClientConfig(person.repoDir);
      return mayRaiseWorkspace({ ...person, aiCatalog: catalog }, config);
    },
    ...counted,
  };
}

/** Queues a record for each conversation whose use the last process may never have written down. */
async function recordMissed(store: Store, recorder: RunRecorder): Promise<void> {
  for (const { conversation, owner, updatedAt } of await unrecordedConversations(store)) {
    recorder.record(conversation, owner, new Date(updatedAt));
  }
}

/** What keeps account of AI model spend, and which AI models there are. */
interface Accounts {
  readonly spending: Spending | undefined;
  readonly recorder: RunRecorder;
  readonly onError: (error: unknown) => void;
  readonly models: Models;
  readonly live: LiveSettings;
  readonly keeper: ModelKeeper;
  /** The AI settings as they are now. */
  readonly current: () => CurrentModels;
  /** Cached Turn-1 routing records by conversation ID for synchronous trace attribution. */
  readonly routingByConversation: Map<string, RoutingRecord>;
  readonly speed: SpeedConversations;
  /** Called with a conversation's ID before a message starts a run in it. */
  readonly beforeRun: (id: string) => Promise<void>;
  readonly routines: RoutineStore | undefined;
  readonly late: { runner?: RoutineRunner };
  /** Told as each turn that a message, an answer or a followed run started ends. */
  readonly turns: TurnEnds;
}

/** Starts following the runs the agent starts in chat (concept/chat.md#a-followed-run). */
function followFor(
  store: Store,
  contextOf: (email: string) => Promise<Context>,
  accounts: Accounts,
  open: Pick<Following, "afterRun"> & { readonly closed: () => boolean },
): () => void {
  const { spending, keeper, onError } = accounts;
  return startFollowing({
    store,
    contextOf,
    capped: async (owner, conversation) =>
      (await reachedLimit(spending, owner, await keeper.next(conversation))) !== undefined,
    canAnswer: async (conversation) => (await keeper.next(conversation)) !== undefined,
    beforeRun: async (id) => startsRun(store, accounts, id),
    afterRun: open.afterRun,
    onError: (error) => {
      if (!droppedOnClose(error, open.closed())) {
        onError(error);
      }
    },
  });
}

/** The name the conversation's requests carry to its provider. */
async function sessionOf(harness: Harness, id: ConversationId): Promise<string | undefined> {
  return (await harness.snapshot(ProviderDoc, id, context))?.sessionId;
}

/** Notes whether the run about to start does so on a host's key with money left, so it may finish. */
async function noteLetThrough(
  { harness }: Store,
  { live: { hostKeys }, spending }: Accounts,
  conversation: Conversation,
): Promise<void> {
  const session = await sessionOf(harness, conversation.id);
  if (hostKeys === undefined || session === undefined) {
    return;
  }
  const { model } = await conversation.agent(context);
  const onHost = model !== undefined && hostKeys.on(model) && !(await hostUsedUp(spending, model));
  hostKeys.use.letThrough(session, onHost);
}

/** Before a run starts: the conversation has a model that can answer, and its use so far is known. */
async function startsRun(store: Store, accounts: Accounts, id: string): Promise<void> {
  const known = store.ids.get(id);
  const conversation =
    known === undefined ? undefined : await store.harness.conversation(known, context);
  if (conversation !== undefined) {
    await accounts.keeper.keep(conversation);
    await noteLetThrough(store, accounts, conversation);
  }
  await accounts.beforeRun(id);
}

/** Once the run a message started ends: its use is recorded, and its reply waits to be read. */
function afterRunner(
  store: Store,
  { recorder, onError, routines, turns }: Accounts,
  closed: () => boolean,
): (email: string, id: string, carries?: boolean) => Promise<void> {
  return async (email, id, carries = true) => {
    const conversation = await ownConversation(store, email, id);
    if (carries) {
      recorder.record(conversation, personKey(email));
    }
    // In the background, so send doesn't wait for the agent's answer. Failures go to onError.
    onceIdle(conversation, { onError, closed }, async () => {
      if ((await routines?.waiting(id)) !== true) {
        await markUnread(store, conversation.id, true, await finishedReply(conversation));
      }
      turns.ended(id);
    });
  };
}

async function markRead(store: Store, email: string, id: string): Promise<boolean> {
  const conversation = await findConversation(store, email, id);
  if (conversation !== undefined) {
    await markUnread(store, conversation.id, false);
  }
  return conversation !== undefined;
}

async function pauseConversationRoutines(
  routines: RoutineStore | undefined,
  email: string,
  conversation: string,
  now: Date,
): Promise<void> {
  if (routines === undefined) {
    return;
  }
  const at = now.toISOString();
  for (const routine of await routines.list({ owner: personKey(email), conversation })) {
    if (routine.state === "active") {
      await routines.setState(
        routine.id,
        {
          state: "paused",
          pausedReason: "Its conversation was removed from chat history.",
          updatedAt: at,
        },
        routine.updatedAt,
      );
    }
  }
}

function openRoutineRunner(
  store: Store,
  runtime: Runtime,
  accounts: Accounts,
  closed: () => boolean,
): RoutineRunner {
  const runner = createRoutineRunner({
    store,
    runtime,
    spending: accounts.spending,
    refresh: accounts.live.refresh,
    nextModel: accounts.keeper.next,
    offReason: () => accounts.live.now().off,
    beforeRun: async (id) => startsRun(store, accounts, id),
    recordUsage: (conversation, owner) => {
      accounts.recorder.record(conversation, personKey(owner));
    },
    turns: accounts.turns,
    onError: accounts.onError,
    closed,
  });
  accounts.late.runner = runner;
  return runner;
}

/** Whether the fast model can take a message now: it is ready, has money left, and reads its images. */
async function fastCanAnswer(
  { live, models, spending }: Accounts,
  fast: ModelRef,
  { images = [] }: Message,
): Promise<boolean> {
  return (
    !(await hostUsedUp(spending, fast)) &&
    (await live.ready(fast)) &&
    (images.length === 0 || readsImages(models, fast))
  );
}

/**
 * The model a message's run would start on: the conversation's next one or, for a first message
 * routing decides on, the fast one when only the regular one's host key is used up.
 */
async function modelForMessage(
  store: Store,
  accounts: Accounts,
  {
    email,
    id,
    message,
  }: { readonly email: string; readonly id: string; readonly message: Message },
): Promise<{ readonly model: ModelRef | undefined; readonly onlyFast: boolean }> {
  const conversation = await ownConversation(store, email, id);
  const model = await accounts.keeper.next(conversation);
  const fast = accounts.current().router?.fast;
  const onlyFast =
    model !== undefined &&
    fast !== undefined &&
    (await hostUsedUp(accounts.spending, model)) &&
    (await fastCanAnswer(accounts, fast, message)) &&
    (await awaitsRouting(store.harness, conversation));
  return { model: onlyFast ? fast : model, onlyFast };
}

async function prepareTurn(
  store: Store,
  runtime: Runtime,
  accounts: Accounts,
  args: {
    readonly email: string;
    readonly id: string;
    readonly message: Message;
    readonly onlyFast: boolean;
  },
): Promise<void> {
  const conversation = await ownConversation(store, args.email, args.id);
  const { requestedThinking, router } = accounts.current();
  await resetUnpinnedThinking(store.harness, conversation, accounts.models, requestedThinking);
  if (router === undefined) {
    return;
  }
  const person = await runtime.backend.contextOf(args.email);
  const hasImages = (args.message.images?.length ?? 0) > 0;
  const hasAttachments = hasImages || (args.message.files?.length ?? 0) > 0;
  const record = await applyTurnOneRouting(
    store.harness,
    conversation,
    accounts.models,
    requestedThinking.fast,
    {
      ...router,
      fastUsedUp: async () => hostUsedUp(accounts.spending, router.fast),
      onlyFast: args.onlyFast,
    },
    { text: args.message.text, hasAttachments, hasImages, role: person.person.role },
  );
  accounts.routingByConversation.set(args.id, record);
}

async function sendChatMessage(
  store: Store,
  runtime: Runtime,
  accounts: Accounts,
  args: {
    readonly email: string;
    readonly id: string;
    readonly message: Message;
    readonly approvals?: Approvals | undefined;
    readonly afterRun: (email: string, id: string) => Promise<void>;
  },
): Promise<void> {
  if (
    args.message.requestId !== undefined &&
    (await alreadySent(await ownConversation(store, args.email, args.id), args.message.requestId))
  ) {
    return;
  }
  // The model that will read the images: its own, or the one it is about to move to.
  const { model, onlyFast } = await modelForMessage(store, accounts, args);
  const files = checkAttachments(args.message, readsImages(accounts.models, model ?? store.model));
  await checkLimits(accounts.spending, args.email, model);
  await startsRun(store, accounts, args.id);
  if (
    args.message.bar !== undefined ||
    args.message.node !== undefined ||
    !(await settlePhrase(runtime, store, args))
  ) {
    const sending = await outgoing(runtime, store, {
      email: args.email,
      id: args.id,
      message: args.message,
      files,
    });
    await prepareTurn(store, runtime, accounts, { ...args, onlyFast });
    await sendMessage(store, args.email, args.id, sending, args.approvals);
  }
  await args.afterRun(args.email, args.id);
}

/** Share an in-flight send until Pi can recognize its request ID durably. */
function chatSender(
  store: Store,
  runtime: Runtime,
  accounts: Accounts,
  afterRun: ReturnType<typeof afterRunner>,
): Agent["send"] {
  const send: Agent["send"] = async (email, id, message, approvals) =>
    sendChatMessage(store, runtime, accounts, { email, id, message, approvals, afterRun });
  const sending = new Map<string, Promise<void>>();
  return async (email, id, message, approvals) => {
    if (message.requestId === undefined) {
      return send(email, id, message, approvals);
    }
    const key = JSON.stringify([email, id, message.requestId]);
    const pending = sending.get(key);
    if (pending !== undefined) {
      return pending;
    }
    const sent = send(email, id, message, approvals);
    sending.set(key, sent);
    try {
      await sent;
    } finally {
      sending.delete(key);
    }
  };
}

function modelChoices(store: Store, models: Models): ChatStatus["models"] {
  return store.modelIds?.map((id) => {
    const thinking = thinkingOptionsOf(
      models,
      { ...store.model, modelId: id },
      DEFAULT_THINKING_LEVEL,
    );
    return { id, ...(thinking ? { thinking } : {}) };
  });
}

/** Gives the chat how an allowed write went, which is the person's answer, and starts its turn. */
function teller(
  store: Store,
  accounts: Accounts,
  afterRun: ReturnType<typeof afterRunner>,
): ChatWork["tell"] {
  return async (person, write, ended) => {
    const id = write.conversation;
    const conversation = await findConversation(store, person, id);
    if (conversation === undefined) {
      throw new Refused("The chat was removed.");
    }
    const draft = await finishWrite(conversation, person, write, ranOf(write, ended));
    if (draft !== undefined) {
      await startsRun(store, accounts, id);
      await submitAnswers(conversation, draft);
      await afterRun(person, id);
    }
  };
}

/** Takes a person's answers, and carries out what they allow. */
function answerer(
  store: Store,
  runtime: Runtime,
  accounts: Accounts,
  afterRun: ReturnType<typeof afterRunner>,
): Pick<Agent, "answer" | "work"> {
  const run = allowedRunner(runtime, store.ids, accounts.onError);
  const tell = teller(store, accounts, afterRun);
  const here = approvalsHere(run, tell);
  const answer: Agent["answer"] = async (email, id, questionsId, answers, approvals = here) => {
    const model = await accounts.keeper.next(await ownConversation(store, email, id));
    await checkLimits(accounts.spending, email, model);
    await startsRun(store, accounts, id);
    const outcome = await answerQuestions(store, email, id, {
      questionsId,
      answers,
      approvals,
      onGrant: async (grant) => grantOn(accounts.routines, email, grant, store.now()),
    });
    if (outcome.ok) {
      await afterRun(email, id);
    }
    return outcome;
  };
  return { work: { run, tell }, answer };
}

function agentOver(store: Store, runtime: Runtime, accounts: Accounts): Agent {
  const { recorder, models, speed, live, current } = accounts;
  const own = async (email: string, id: string) => ownConversation(store, email, id);
  let closed = false;
  const isClosed = (): boolean => closed;
  const afterRun = afterRunner(store, accounts, isClosed);
  const { setting, ...conversations } = speed;
  const approval = approvalConversations(store, () => runtime.judge !== undefined);
  const stopFollowing =
    runtime.backend.follow === undefined
      ? undefined
      : followFor(store, runtime.backend.follow, accounts, { afterRun, closed: isClosed });
  return {
    ...conversations,
    approvals: approval.approvals,
    setApproval: approval.setApproval,
    create: async (email, options = {}) => {
      await live.refresh();
      return conversations.create(email, approval.checked(options));
    },
    refresh: live.refresh,
    available: () => live.now().off === undefined,
    offReason: () => live.now().off,
    get quickWriter() {
      return current().quickWriter;
    },
    get summaryWriter() {
      return current().summaryWriter;
    },
    ...(live.catalog === undefined ? {} : { aiCatalog: live.catalog }),
    modelChoices: modelChoices(store, models),
    thinking: () => current().thinking,
    setThinking: async (email, id, level) =>
      setConversationThinking(await own(email, id), models, level),
    list: async (email) => listConversations(store, email),
    get: async (email, id) =>
      detailOf(store, email, id, { setting, approvalSetting: approval.setting, models, runtime }),
    remove: removeFor(store, accounts),
    notice: notices(store),
    send: chatSender(store, runtime, accounts, afterRun),
    seesImages: () => current().seesImages,
    image: async (email, id, ref) => ownImage(store, { email, id, ref }),
    ...answerer(store, runtime, accounts, afterRun),
    read: async (email, id) => markRead(store, email, id),
    abort: async (email, id) => (await own(email, id)).abort(context),
    withdraw: async (email, id, requestId) => withdrawMessage(store, email, id, requestId),
    idle: async (email, id) => (await own(email, id)).waitForIdle(context),
    settled: async (email, id, limit) => settledWithin(store.harness, await own(email, id), limit),
    watch: async (email, id, listener) =>
      watchConversation(runtime, await own(email, id), listener),
    usage: async (email, id) => usageOf(store.harness, (await own(email, id)).id),
    routineRunner: openRoutineRunner(store, runtime, accounts, isClosed),
    close: async () => {
      closed = true;
      stopFollowing?.();
      recorder.close();
      await store.harness.close(context);
    },
  };
}

/** Keeps the permission an "Allow always for this routine" gave, as routine.grant.add does. */
async function grantOn(
  routines: RoutineStore | undefined,
  email: string,
  { routineId, ...grant }: PendingGrant,
  now: Date,
): Promise<void> {
  if (routines !== undefined) {
    await saveRoutineGrant(routines, { id: routineId, owner: personKey(email) }, grant, now);
  }
}

/** Refuses a message's images and CSV files when one is wrong, and returns its checked files. */
function checkAttachments(message: Message, seesImages: boolean): CheckedFile[] {
  checkImages(message.images ?? [], seesImages);
  return checkFiles(message.files ?? []);
}

interface Sending {
  readonly email: string;
  readonly id: string;
  readonly message: Message;
  readonly files: readonly CheckedFile[];
}

/**
 * The message as the AI model is sent it: with a skill's steps, and a note for each of its checked
 * CSV files, which are kept for the person in their conversation first.
 */
async function outgoing(runtime: Runtime, store: Store, { email, id, message, files }: Sending) {
  const prompt = await withSkill(runtime, email, message.text);
  if (files.length === 0) {
    return { ...message, prompt };
  }
  const conversation = String((await ownConversation(store, email, id)).id);
  const attached = await runtime.backend.keepFiles(email, conversation, files, message.files ?? []);
  const shownFiles = files.map(({ name, bytes }) => ({ name, bytes }));
  return { ...message, prompt, attached, shownFiles };
}

/** An image of the person's conversation, or undefined when they have no such conversation. */
async function ownImage(
  store: Store,
  { email, id, ref }: { readonly email: string; readonly id: string; readonly ref: string },
): Promise<StoredImage | undefined> {
  const conversation = await findConversation(store, email, id);
  return conversation === undefined ? undefined : imageOf(conversation, ref);
}

async function detailOf(
  store: Store,
  email: string,
  id: string,
  {
    setting,
    approvalSetting,
    models,
    runtime,
  }: {
    readonly setting: SpeedConversations["setting"];
    readonly approvalSetting: ApprovalConversations["setting"];
    readonly models: Models;
    readonly runtime: Runtime;
  },
): Promise<ConversationDetail | undefined> {
  const conversation = await findConversation(store, email, id);
  const summary =
    conversation === undefined ? undefined : await summaryWithRuns(store, conversation);
  if (conversation === undefined || summary === undefined) {
    return undefined;
  }
  const questions = await questionSnapshot(store.harness, conversation.id, context);
  const { open = [] } = questions ?? {};
  const speed = await setting(email, conversation);
  const thinking = await conversationThinking(conversation, models, store.modelIds !== undefined);
  const history = await historyFor(conversation, questions ?? {});
  return {
    ...summary,
    ...speed,
    ...(await approvalSetting(conversation)),
    ...thinking,
    history: await refreshKeyForms(history, async () => runtime.backend.contextOf(email)),
    questions: open.map(({ id: setId, kind, questions: asked }) => ({
      id: setId,
      kind,
      questions: asked,
    })),
  };
}

function openingHarness() {
  const opened: { harness?: Harness } = {};
  const harnessOf = (): Harness => {
    if (opened.harness === undefined) {
      throw new Error("The agent isn't open yet.");
    }
    return opened.harness;
  };
  return { opened, harnessOf };
}

function removeFor(store: Store, accounts: Accounts) {
  return async (email: string, id: string) => {
    const removed = await deleteConversation(store, email, id);
    if (removed) {
      accounts.routingByConversation.delete(id);
      await pauseConversationRoutines(accounts.routines, email, id, store.now());
    }
    return removed;
  };
}
