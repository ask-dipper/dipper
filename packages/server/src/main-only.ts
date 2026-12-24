// What a read worker is given in place of the things only the main thread has. Using one hands the
// whole command back to the main thread. Left out instead, a command would say they aren't set up.
import {
  NeedsMain,
  type AiCatalog,
  type AiKeys,
  type Config,
  type Context,
  type HomeMirror,
  type McpServers,
  type SummaryWriter,
} from "@dipper/core";
import type { Kept } from "./command-context.ts";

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
    aiKeys: aiKeys(),
    // A server with workers has sign-in, so it draws pages with a token.
    ...(webUrl === undefined ? {} : { webUrl, renderToken: onMain("render tokens") }),
    issues: { file: onMain("feedback issues") },
    capture: onMain("the browser"),
    drawCheck: onMain("the browser"),
    ...(sandbox === undefined ? {} : { sandbox: { start: onMain("code runs") } }),
  };
}

/** Every service of the server's but its stores, which a worker opens for itself. */
export function mainOnly(): Omit<Kept, "stores"> {
  const tokens = onMain("API tokens");
  const invites = onMain("invites");
  const runner = onMain("the routine runner");
  const code = onMain("the custom code tools");
  const ports = {
    conversations: onMain("conversations"),
    summaryWriter: summaryWriter(),
    aiCatalog: aiCatalog(),
    routineRunner: { createConversation: runner, hasConversation: runner, start: runner },
  };
  return {
    agent: async () => Promise.resolve(ports),
    signIn: {
      tokens: { create: tokens, list: tokens, revoke: tokens, revokeAll: tokens },
      invites: { send: invites, signedIn: invites },
    },
    mcp: mcpServers(),
    code: { bundleCustomApp: code, checkCode: code },
  };
}
