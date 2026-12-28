// The open agent: one Harness over one storage, with the dipper extension installed, and the calls
// a chat server makes. One process owns the storage at a time (concept/agent-runtime.md).
import {
  inTurn,
  mayRaiseWorkspace,
  personKey,
  readClientConfig,
  Refused,
  saveRoutineGrant,
  type AiCatalog,
  type BeforeAccess,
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
  type Storage,
} from "@earendil-works/pi-durable";
import { notices } from "./conversations/notice.ts";
import { droppedOnClose, onceIdle } from "./conversations/after-run.ts";
import {
  anyConversation,
  createConversation,
  deleteConversation,
  findConversation,
  unrecordedConversations,
  infoFor,
  knownIds,
  listConversations,
  markReadBy,
  markUnread,
  ownConversation,
  summaryWithRuns,
  type Store,
} from "./conversations/conversations.ts";
import type { RoutingRecord } from "./conversations/docs.ts";
import { unrecorded } from "./conversations/usage-marks.ts";
import { questionSnapshot } from "./conversations/questions-state.ts";
import { displayedQuestions, noteQuestionFor, noteChecks } from "./chat/note-questions.ts";
import { watchConversation } from "./chat/events.ts";
import { settledWithin } from "./chat/settled.ts";
import {
  approvalConversations,
  defaultApproval,
  type ApprovalConversations,
} from "./conversations/approval-mode.ts";
import { thinkingLevelsOf } from "./conversations/thinking.ts";
import { currentModels, type CurrentModels } from "./models/current.ts";
import { modelKeeper, type ModelKeeper } from "./models/keep-model.ts";
import { fixedSettings, type LiveSettings, type ModelSettings } from "./models/live-settings.ts";
import { startFollowing, type Following } from "./follow/follower.ts";
import { dipperExtension } from "./extension.ts";
import { historyFor } from "./chat/history.ts";
import { refreshKeyForms } from "./chat/key-forms.ts";
import { runAs } from "./command-runtime/run-as.ts";
import { usageOf } from "./usage/conversation.ts";
import { baselinesFor } from "./usage/baselines.ts";
import { allowedRunner } from "./hooks/allowed.ts";
import { hostedBackend } from "./hosted.ts";
import { imageOf } from "./attachments/images.ts";
import { approvalsHere } from "./conversations/allowed-work.ts";
import { answererOf, answerQuestions } from "./conversations/answer-questions.ts";
import {
  deliveryOf,
  finishWrite,
  submitAnswers,
  type ReadyAnswers,
} from "./conversations/questions-state.ts";
import { ReadOnly, type Workspace } from "./conversations/access.ts";
import { ConversationNotFound } from "./errors.ts";
import { againId, submitLeft } from "./conversations/left-message.ts";
import { floorOf, type Floor } from "./conversations/floor.ts";
import {
  invite,
  leaveAll,
  noteAdded,
  noteGone,
  removeMember,
  stopRun,
} from "./conversations/members.ts";
import { sharedChats, type SharedChats } from "./conversations/shared-chats.ts";
import { sharingOf } from "./conversations/sharing.ts";
import { alreadySent, withdrawMessage } from "./conversations/messages.ts";
import { chatSender, waitedSender, type ChatModels, type Send, type Sender } from "./chat/send.ts";
import { createRoutineRunner, type RoutineRunnerParts } from "./routines/runner.ts";
import { turnEnds, type TurnEnds } from "./routines/turn-ends.ts";
import { runRecorder, type RunRecorder } from "./usage/run-recorder.ts";
import { runStopper, throwLater, type Runtime } from "./runtime.ts";
import {
  checkLimits,
  hostLimitReached,
  hostUsedUp,
  reachedLimit,
  type Spending,
} from "./usage/spending.ts";
import { stepTelemetry } from "./usage/traces.ts";
import type { ConversationDetail } from "./browser.ts";
import type { AgentEvent, CommandRun, StepTracer } from "./types.ts";

const context = BACKGROUND_CONTEXT;

/**
 * Dipper's in-app agent. Every call names the person, whose conversations alone it reaches.
 * Conversations is what core's conversation.* commands call. The rest serves the web server's
 * event streams, its timers, and tests.
 */
export interface Agent extends Conversations {
  /** Effective reasoning default for offline experiments. */
  effectiveThinking(): CurrentModels["startThinking"] | undefined;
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
  readonly send: Send;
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

export interface AgentSetup extends ModelSettings {
  readonly storage: Storage;
  readonly models: Models;
  /** The settings above as an admin changes them. Left out, they never change. */
  readonly live?: LiveSettings | undefined;
  /** An extra prompt section for controlled Acme experiments only. */
  readonly experimentInstructions?: string;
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
  /**
   * The command context of a person in the client repo. The agent sets the surface. openAgent
   * builds it from the config, as the CLI does, when it is left out there.
   */
  readonly contextOf: (email: string) => Promise<Context>;
  /** Who is in the workspace, and whether it allows shared chats. */
  readonly workspace: Workspace;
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

async function openHarness(
  setup: AgentSetup,
  runtime: Runtime,
  routingOf: (conversationId: string) => RoutingRecord | undefined,
): Promise<Harness> {
  const registry = createRegistry();
  registry.install(dipperExtension(runtime));
  const telemetry =
    setup.tracer === undefined ? {} : { telemetry: stepTelemetry(setup.tracer, routingOf) };
  return Harness.open(setup.storage, { models: setup.models, registry, ...telemetry }, context);
}

function runtimeOf(
  setup: AgentSetup,
  harnessOf: () => Harness,
  deps: {
    readonly current: () => CurrentModels;
    readonly live: LiveSettings;
    readonly keeper: ModelKeeper;
    readonly now: () => Date;
    readonly late: Late;
  },
): Runtime {
  const { current, live, keeper } = deps;
  const report = (error: unknown): void => {
    if (!droppedOnClose(error, deps.late.closed === true)) {
      (setup.onError ?? throwLater)(error);
    }
  };
  return {
    workspace: setup.workspace,
    get seesImages() {
      return current().seesImages;
    },
    get judge() {
      return current().judge;
    },
    keepModel: keeper.keepRunning,
    backend: hostedBackend(
      async (email) => ({
        ...(await setup.contextOf(email)),
        ...aiOf(current(), live.catalog),
      }),
      deps.late,
    ),
    harness: harnessOf,
    stopRun: runStopper(harnessOf, setup.onError),
    report,
    inBackground: (work) => {
      work().catch(report);
    },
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
  { now, workspace }: Pick<Store, "now" | "workspace">,
): Promise<Store> {
  return {
    harness,
    ids: await knownIds(harness),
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
    workspace,
  };
}

/** What is made after what needs it. */
interface Late {
  runner?: RoutineRunner;
  spending?: Spending | undefined;
  recorder?: RunRecorder;
  closed?: boolean;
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
export async function startAgent(setup: AgentSetup): Promise<Agent> {
  const { opened, harnessOf } = openingHarness();
  const now = setup.now ?? (() => new Date());
  const onError = setup.onError ?? throwLater;
  const live = setup.live ?? fixedSettings(setup);
  const { models } = setup;
  const current = currentModels(live, models, { onAlert: setup.onAlert, report: onError });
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
  const store = await storeOver(harness, current, { now, workspace: setup.workspace });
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
  const chat = { spending, models, live, keeper, current, routingByConversation };
  return agentOver(store, runtime, {
    ...chat,
    recorder,
    onError,
    beforeRun: async (id) => {
      await prepareModel(store, chat, id);
      await before.take(id);
    },
    routines: setup.routines,
    late,
    turns: turnEnds(),
  });
}

function spendingOf(
  setup: AgentSetup,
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
interface Accounts extends ChatModels {
  readonly recorder: RunRecorder;
  readonly onError: (error: unknown) => void;
  /** Makes sure the conversation has a model and records its use before a run. */
  readonly beforeRun: (id: string) => Promise<void>;
  readonly routines: RoutineStore | undefined;
  readonly late: Late;
  /** Told as each turn that a message, an answer or a followed run started ends. */
  readonly turns: TurnEnds;
}

/** Starts following the runs the agent starts in chat (concept/chat.md#a-followed-run). */
function followFor(
  store: Store,
  contextOf: (email: string) => Promise<Context>,
  accounts: Accounts,
  open: Pick<Following, "afterRun" | "take"> & { readonly closed: () => boolean },
): () => void {
  const { spending, keeper, onError } = accounts;
  return startFollowing({
    store,
    contextOf,
    capped: async (owner, conversation) =>
      (await reachedLimit(spending, owner, await keeper.next(conversation))) !== undefined,
    canAnswer: async (conversation) => (await keeper.next(conversation)) !== undefined,
    beforeRun: accounts.beforeRun,
    afterRun: open.afterRun,
    take: open.take,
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
  { live: { hostKeys }, spending }: ChatModels,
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

async function prepareModel(store: Store, accounts: ChatModels, id: string): Promise<void> {
  const known = store.ids.get(id);
  const conversation =
    known === undefined ? undefined : await store.harness.conversation(known, context);
  if (conversation !== undefined) {
    await accounts.keeper.keep(conversation);
    await noteLetThrough(store, accounts, conversation);
  }
}

/** Once the run a message started ends: its use is recorded, and its reply waits to be read. */
function afterRunner(
  store: Store,
  { recorder, onError, routines, turns }: Accounts,
  closed: () => boolean,
): (email: string, id: string, carries?: boolean) => Promise<void> {
  return async (email, id, carries = true) => {
    // Whoever is in it now, since the sender may lose the chat before their run is booked.
    const conversation = await anyConversation(store, id);
    if (conversation === undefined) {
      return;
    }
    if (carries) {
      recorder.record(conversation, personKey(email));
    }
    // In the background, so send doesn't wait for the agent's answer. Failures go to onError.
    onceIdle(conversation, { onError, closed }, async () => {
      if ((await routines?.waiting(id)) !== true) {
        await markUnread(store, conversation.id, await finishedReply(conversation));
      }
      turns.ended(id);
    });
  };
}

async function markRead(store: Store, email: string, id: string): Promise<boolean> {
  const conversation = await findConversation(store, email, id);
  if (conversation !== undefined) {
    await markReadBy(store, conversation.id, email);
  }
  return conversation !== undefined;
}

async function pauseConversationRoutines(
  routines: RoutineStore | undefined,
  owner: string,
  conversation: string,
  now: Date,
): Promise<void> {
  if (routines === undefined) {
    return;
  }
  const at = now.toISOString();
  for (const routine of await routines.list({ owner, conversation })) {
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
  { closed, take }: Pick<RoutineRunnerParts, "closed" | "take">,
): RoutineRunner {
  const runner = createRoutineRunner({
    store,
    runtime,
    spending: accounts.spending,
    refresh: accounts.live.refresh,
    nextModel: accounts.keeper.next,
    offReason: () => accounts.live.now().off,
    beforeRun: accounts.beforeRun,
    take,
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

/** Gives the chat how an allowed write went, which is the person's answer, and starts its turn. */
function teller(store: Store, submit: Submit): ChatWork["tell"] {
  return async (person, write, ended) => {
    const id = write.conversation;
    const conversation = await findConversation(store, person, id);
    if (conversation === undefined) {
      throw new Refused("The chat was removed.");
    }
    const draft = await finishWrite(conversation, person, write, ended);
    await submit(conversation, draft).catch((error: unknown) => {
      // They lost the chat while the write ran, so trying again wouldn't help.
      const lost = error instanceof ConversationNotFound || error instanceof ReadOnly;
      throw lost ? new Refused(error.message) : error;
    });
  };
}

type Submit = Parameters<typeof answerQuestions>[3]["submit"];

type AfterRun = ReturnType<typeof afterRunner>;

/** Starts the turn of a person's answers, or has them wait while the agent works for someone else. */
function submitter(store: Store, accounts: Accounts, afterRun: AfterRun, floor: Floor): Submit {
  return async (conversation, draft) => {
    if (draft === undefined) {
      return;
    }
    const waiting = { id: draft.set, by: draft.by, at: store.now().toISOString() };
    await floor.takeOrWait(conversation, waiting, async () => {
      await startAnswers(accounts, afterRun, conversation, draft);
    });
  };
}

async function startAnswers(
  accounts: Accounts,
  afterRun: AfterRun,
  conversation: Conversation,
  draft: ReadyAnswers,
): Promise<void> {
  const id = String(conversation.id);
  await accounts.beforeRun(id);
  await submitAnswers(conversation, draft);
  await afterRun(draft.by, id);
}

/** Takes a person's answers, and carries out what they allow. */
function answerer(
  store: Store,
  runtime: Runtime,
  accounts: Accounts,
  { afterRun, submit }: { readonly afterRun: AfterRun; readonly submit: Submit },
): Pick<Agent, "answer" | "work"> {
  const run = allowedRunner(runtime, store.ids, accounts.onError);
  const tell = teller(store, submit);
  const here = approvalsHere(run, tell);
  const answer: Agent["answer"] = async (
    email,
    id,
    questionsId,
    answers,
    approvals = here,
    beforeDecision,
  ) => {
    const model = await accounts.keeper.next(await ownConversation(store, email, id));
    const as = await answererOf(store, email, id, questionsId);
    await checkLimits(accounts.spending, as.by, model);
    const outcome = await answerQuestions(store, email, id, {
      as,
      questionsId,
      answers,
      approvals,
      submit,
      readNote: noteQuestionFor(runtime.backend, as.by),
      beforeDecision,
      onGrant: async (grant) => grantOn(accounts.routines, as.by, grant, store.now()),
    });
    if (outcome.ok) {
      // Its use is recorded where the turn starts, which another person's may come before.
      await afterRun(email, id, false);
    }
    return outcome;
  };
  return { work: { run, tell }, answer };
}

/** What starts each turn: a message, answers, or either once it waited (floor.ts). */
function turnsOver(
  store: Store,
  runtime: Runtime,
  accounts: Accounts,
  { afterRun, closed }: { readonly afterRun: AfterRun; readonly closed: () => boolean },
) {
  const links: Sender["links"] = new Map();
  const floor: Floor = floorOf({
    store,
    onError: accounts.onError,
    closed,
    booked: accounts.recorder.booked,
    begin: async (conversation, waiting) => {
      if (waiting.message !== undefined) {
        await sendWaited(conversation, waiting);
        return;
      }
      if (waiting.left !== undefined) {
        // Before the limit, which its own turn may have reached.
        if (await alreadySent(conversation, againId(waiting.left))) {
          return;
        }
        const id = String(conversation.id);
        await checkLimits(accounts.spending, waiting.by, await accounts.keeper.next(conversation));
        await accounts.beforeRun(id);
        await submitLeft(conversation, waiting.left);
        await afterRun(waiting.by, id);
        return;
      }
      const draft = await deliveryOf(store.harness, conversation.id, waiting.id);
      if (draft !== undefined) {
        await startAnswers(accounts, afterRun, conversation, draft);
      }
    },
  });
  const sender: Sender = {
    store,
    runtime,
    accounts,
    floor,
    links,
    beforeRun: accounts.beforeRun,
    afterRun,
  };
  const sendWaited = waitedSender(sender);
  const submit = submitter(store, accounts, afterRun, floor);
  const sharing = sharedChats(store, { floor, closed, onError: accounts.onError });
  return { floor, sender, submit, sharing };
}

function memberCalls(
  store: Store,
  sharing: SharedChats,
  report: (error: unknown) => void,
): Pick<Agent, "invite" | "removeMember" | "leaveAll" | "sharing" | "sharingChanged"> {
  return {
    invite: async (email, id, people, before) => {
      const added = await invite(store, { email, id, before }, people);
      await sharing.shared(id);
      await noteAdded(store, { email, id, report }, added);
      return added;
    },
    removeMember: async (email, id, person, before) => {
      await removeMember(store, { email, id, before }, person);
      // First, so nothing keeps the person's open window on the chat.
      await sharing.check();
      await noteGone(store, { email, id, report }, person);
    },
    // One at a time for each person. The caller can stop waiting, and an old one still going must
    // not reach the chats someone new at the address is invited to.
    leaveAll: async (email) =>
      inTurn(`leave-chats:${personKey(email)}`, undefined, async () => {
        try {
          await leaveAll(store, email, async (id) => noteGone(store, { email, id, report }, email));
        } catch (error) {
          report(error);
          throw error;
        } finally {
          await sharing.check();
        }
      }),
    sharing: store.workspace.sharing,
    sharingChanged: sharing.changed,
  };
}

type ModelCalls = Pick<
  Agent,
  "refresh" | "available" | "offReason" | "aiCatalog" | "effectiveThinking"
>;

/** What the agent says of its models. */
function modelCalls(store: Store, { models, live }: Accounts): ModelCalls {
  return {
    refresh: live.refresh,
    available: () => live.now().off === undefined,
    offReason: () => live.now().off,
    ...(live.catalog === undefined ? {} : { aiCatalog: live.catalog }),
    effectiveThinking: () =>
      thinkingLevelsOf(models, store.model).length > 1 ? store.thinking : undefined,
  };
}

/** Following a conversation: until its reply is over, or live. */
function watchCalls(store: Store, sharing: SharedChats): Pick<Agent, "idle" | "settled" | "watch"> {
  const own = async (email: string, id: string) => ownConversation(store, email, id);
  return {
    idle: async (email, id) => (await own(email, id)).waitForIdle(context),
    settled: async (email, id, limit) =>
      settledWithin(store.harness, await own(email, id), personKey(email), limit),
    watch: async (email, id, listener) =>
      sharing.watching(
        await watchConversation(store, { email, conversation: await own(email, id) }, listener),
      ),
  };
}

function agentOver(store: Store, runtime: Runtime, accounts: Accounts): Agent {
  const { recorder, live, current, late } = accounts;
  const own = async (email: string, id: string) => ownConversation(store, email, id);
  const isClosed = (): boolean => late.closed === true;
  const afterRun = afterRunner(store, accounts, isClosed);
  const { floor, sender, submit, sharing } = turnsOver(store, runtime, accounts, {
    afterRun,
    closed: isClosed,
  });
  const approval = approvalConversations(store, () => runtime.judge !== undefined);
  const stopFollowing = followFor(store, runtime.backend.personContext, accounts, {
    afterRun,
    take: floor.take,
    closed: isClosed,
  });
  return {
    approvals: approval.approvals,
    setApproval: approval.setApproval,
    create: async (email, options = {}) => {
      await live.refresh();
      return createConversation(store, email, approval.checked(options));
    },
    get quickWriter() {
      return current().quickWriter;
    },
    get summaryWriter() {
      return current().summaryWriter;
    },
    ...modelCalls(store, accounts),
    list: async (email) => listConversations(store, email),
    get: detailReader(store, runtime, approval.setting),
    remove: removeFor(store, accounts),
    notice: notices(store),
    send: chatSender(sender),
    seesImages: () => current().seesImages,
    image: async (email, id, ref) => ownImage(store, { email, id, ref }),
    ...answerer(store, runtime, accounts, { afterRun, submit }),
    read: async (email, id) => markRead(store, email, id),
    abort: async (email, id) => stopRun(store, email, await own(email, id)),
    withdraw: async (email, id, requestId) =>
      floor.takeBack(await own(email, id), { by: personKey(email), id: requestId }, async () =>
        withdrawMessage(store, email, id, requestId),
      ),
    ...memberCalls(store, sharing, accounts.onError),
    ...watchCalls(store, sharing),
    usage: async (email, id) => usageOf(store.harness, (await own(email, id)).id),
    routineRunner: openRoutineRunner(store, runtime, accounts, {
      closed: isClosed,
      take: floor.take,
    }),
    close: async () => {
      late.closed = true;
      stopFollowing();
      sharing.stop();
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

/** An image of the person's conversation, or undefined when they have no such conversation. */
async function ownImage(
  store: Store,
  { email, id, ref }: { readonly email: string; readonly id: string; readonly ref: string },
): Promise<StoredImage | undefined> {
  const conversation = await findConversation(store, email, id);
  return conversation === undefined ? undefined : imageOf(conversation, ref);
}

function detailReader(
  store: Store,
  runtime: Runtime,
  approvalSetting: ApprovalConversations["setting"],
): Agent["get"] {
  const checkNote = noteChecks(runtime.backend);
  return async (email, id, notePreview) => {
    const detail = await detailOf(store, email, id, {
      runtime,
      approvalSetting,
      checkNote,
      notePreview,
    });
    if (!detail || typeof notePreview !== "string") {
      return detail;
    }
    // The person may have dismissed the card in another tab during the check.
    const conversation = await findConversation(store, email, id);
    if (!conversation) {
      return undefined;
    }
    const latest = await questionSnapshot(store.harness, conversation.id, context);
    const ids = new Set(latest?.open.map((set) => set.id));
    return { ...detail, questions: detail.questions.filter((set) => ids.has(set.id)) };
  };
}

async function detailOf(
  store: Store,
  email: string,
  id: string,
  {
    approvalSetting,
    runtime,
    checkNote,
    notePreview,
  }: {
    readonly checkNote: ReturnType<typeof noteChecks>;
    readonly notePreview: false | string | undefined;
    readonly approvalSetting: ApprovalConversations["setting"];
    readonly runtime: Runtime;
  },
): Promise<ConversationDetail | undefined> {
  const conversation = await findConversation(store, email, id);
  const summary =
    conversation === undefined ? undefined : await summaryWithRuns(store, conversation, email);
  if (conversation === undefined || summary === undefined) {
    return undefined;
  }
  const questions = await questionSnapshot(store.harness, conversation.id, context);
  const { open = [] } = questions ?? {};
  const info = await infoFor(store, id);
  const shared = info?.shared === true ? { owner: info.owner } : undefined;
  const looksAfter = await store.workspace.managed(personKey(email));
  const history = await historyFor(conversation, questions ?? {}, shared);
  const sharing = await sharingOf(store, { email, conversation }, info, history);
  return {
    ...summary,
    ...(await approvalSetting(conversation)),
    ...(sharing === undefined ? {} : { sharing }),
    history: await refreshKeyForms(history, async (name, input) =>
      runAs(name, input, await runtime.backend.contextOf(email)),
    ),
    questions: await Promise.all(
      open.map(async (set) =>
        displayedQuestions(set, {
          you: personKey(email),
          owner: shared?.owner,
          looksAfter,
          read:
            notePreview === undefined || notePreview === set.id
              ? checkNote(email, id, set.id)
              : undefined,
        }),
      ),
    ),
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
  return async (email: string, id: string, before: BeforeAccess) => {
    const owner = (await infoFor(store, id))?.owner ?? personKey(email);
    const removed = await deleteConversation(store, email, id, before);
    if (removed) {
      accounts.routingByConversation.delete(id);
      await pauseConversationRoutines(accounts.routines, owner, id, store.now());
    }
    return removed;
  };
}
