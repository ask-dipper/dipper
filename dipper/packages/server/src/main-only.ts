// What a read worker is given in place of the things only the main thread has. Using one hands the
// whole command back to the main thread. Left out instead, a command would say they aren't set up.
import {
  NeedsMain,
  type AiCatalog,
  type AiKeys,
  type Config,
  type Context,
  type ContextOptions,
  type HomeMirror,
  type McpServers,
  type SummaryWriter,
} from "@dipper/core";

/** Stands in for any function of `what`. */
const onMain = (what: string) => (): never => {
  throw new NeedsMain(what);
};

function mcpServers(): McpServers {
  const use = onMain("the MCP servers");
  return {
    get reachable() {
      return use();
    },
    get redirectUrl() {
      return use();
    },
    get signInClientId() {
      return use();
    },
    status: use,
    icon: use,
    secret: use,
    tools: use,
    call: use,
    provider: use,
    saveSecret: use,
    removeSecret: use,
    removeUnused: use,
    endSignIns: use,
    startSignIn: use,
    finishSignIn: use,
    signOut: use,
    forgetPerson: use,
    forgetServer: use,
  };
}

/** Opening a saved AI key takes the sign-in secret, which stays on the main thread. */
function aiKeys(): AiKeys {
  const use = onMain("the AI keys");
  return {
    get canSave() {
      return use();
    },
    hasServerKey: use,
    status: use,
    open: use,
    openFrom: use,
    save: use,
    heldLimit: { read: use, keep: use, forget: use },
    remove: use,
  };
}

function aiCatalog(): AiCatalog {
  const use = onMain("the AI models");
  return {
    known: use,
    find: use,
    test: use,
    get pinnedModel() {
      return use();
    },
  };
}

function summaryWriter(): SummaryWriter {
  const use = onMain("the summary writer");
  return {
    get model() {
      return use();
    },
    get supportsImages() {
      return use();
    },
    generate: use,
  };
}

export function mainOnlyMirror(): HomeMirror {
  const use = onMain("the Home mirror");
  return { get: use, put: use, prune: use, refreshedAt: use, markRefreshed: use, close: use };
}

/**
 * What contextFor makes from the config that needs a secret only the main thread has, or that
 * starts a browser or a container, whose limits hold for the whole server.
 */
export function mainOnlyContext({
  sandbox,
  webUrl,
}: Pick<Config, "sandbox" | "webUrl">): Partial<Context> {
  return {
    // Workers run only where people sign in, but don't get its settings.
    signsIn: true,
    features: onMain("the server's settings"),
    aiKeys: aiKeys(),
    // A server with workers has sign-in, so it draws pages with a token.
    ...(webUrl === undefined ? {} : { webUrl, renderToken: onMain("render tokens") }),
    issues: { file: onMain("feedback issues") },
    capture: onMain("the browser"),
    drawCheck: onMain("the browser"),
    ...(sandbox === undefined ? {} : { sandbox: { start: onMain("code runs") } }),
  };
}

function connections(): NonNullable<Context["connections"]> {
  const use = onMain("connections");
  return { list: use, get: use, save: use, share: use, remove: use, read: use, change: use };
}

function conversations(): NonNullable<Context["conversations"]> {
  const use = onMain("conversations");
  return {
    offReason: use,
    list: use,
    get: use,
    create: use,
    send: use,
    settled: use,
    answer: use,
    withdraw: use,
    abort: use,
    read: use,
    remove: use,
    invite: use,
    removeMember: use,
    leaveAll: use,
    sharing: use,
    sharingChanged: use,
    setApproval: use,
    image: use,
    approvals: use,
    seesImages: use,
  };
}

/** What sign-in keeps, whose secret stays on the main thread. */
function signInServices() {
  const tokens = onMain("API tokens");
  const accounts = onMain("people's accounts");
  const invites = onMain("invites");
  return {
    tokens: { create: tokens, list: tokens, revoke: tokens, revokeAll: tokens },
    accounts: {
      profile: accounts,
      rename: accounts,
      connections: accounts,
      disconnect: accounts,
      sessions: accounts,
      endSession: accounts,
    },
    invites: { send: invites, signedIn: invites },
    currentSession: onMain("sign-ins"),
  };
}

/** What a worker opens for itself, or mainOnlyContext stands in for. */
type Elsewhere = "stores" | "report" | "web" | "capture" | "sandbox";

/** Every other service of the server's (services.ts). Leaving a new one out is a type error. */
export function mainOnly(): Required<Omit<ContextOptions, Elsewhere>> {
  const runner = onMain("the routine runner");
  const code = onMain("the custom code tools");
  const feedback = onMain("ratings");
  const schedule = onMain("the schedule");
  return {
    ...signInServices(),
    served: true,
    readOnlyHome: false, // Workers only run with Postgres.
    mcp: mcpServers(),
    connections: connections(),
    conversations: conversations(),
    quickWriter: { model: "", ask: onMain("the quick writer") },
    summaryWriter: summaryWriter(),
    aiCatalog: aiCatalog(),
    routineRunner: {
      createConversation: runner,
      hasConversation: runner,
      off: runner,
      start: runner,
      look: runner,
      turnEnds: runner,
    },
    heldAnswers: { hold: onMain("held answers") },
    feedback: { rate: feedback, rated: feedback },
    code: { bundleCustomApp: code, checkCode: code },
    schedule: { status: schedule, run: schedule, checkNow: schedule },
    migrateStores: onMain("database updates"),
    // No note command runs on a worker. One that did would hand back to the main thread to log.
    reportNoteAccess: onMain("the note access log"),
    reportAuditLoss: onMain("the audit loss log"),
  };
}
