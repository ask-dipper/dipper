// Runs commands on this machine's own stack, as the person --as names (concept/commands.md#the-cli).
// The stack's web server runs them when it is up, so work that lives in its process, such as chat,
// sign-ins and the Home mirror, works from the CLI too. Without one, they run in this process.
import {
  contextFor,
  downloadDataset,
  downloadWarehouse,
  openSchedule,
  storeMigration,
  postgresStores,
  simClock,
  readConfig,
  readServerAddress,
  runCommand,
  signOperatorToken,
  CommandError,
  type Config,
  type Context,
  type ContextOptions,
  type OpenStores,
} from "@dipper/core";
import type { Caller, Download } from "./caller.ts";
import { CallError, complain, messageOf, type Io, type Output, type Reply } from "./io.ts";
import { ServerError } from "./remote/errors.ts";
import { isLoopback } from "./remote/http.ts";
import { serverCaller } from "./remote/server.ts";

/** This machine's stack as the CLI reads it, with the address its web server really took. */
export async function localConfig(io: Io): Promise<{
  readonly config: Config;
  /** The running web server, when one is. */
  readonly server: URL | undefined;
}> {
  const config = readConfig(io.env);
  const running = await readServerAddress(config);
  const url = running === undefined ? null : URL.parse(running);
  // The operator's credential goes only to a server on this machine.
  if (running === undefined || url === null || !isLoopback(url)) {
    return { config, server: undefined };
  }
  return { config: { ...config, webUrl: running }, server: url };
}

/**
 * The stack's usage events and pins, when its database is set. They open without changing its
 * tables, which the web server updates on start, or stack.migrate updates on request. A database that can't be reached, or is
 * behind the code, is a warning: ordinary reads still run, but audited actions fail closed.
 */
export async function openStores(
  config: Config,
  io: Io,
  command?: string,
): Promise<OpenStores | undefined> {
  if (config.databaseUrl === undefined) {
    return undefined;
  }
  try {
    const now = simClock(config);
    return await postgresStores(
      config.databaseUrl,
      (error) => {
        complain(io, `this call wasn't recorded as usage: ${messageOf(error)}`);
      },
      { ...(now === undefined ? {} : { now }) },
    );
  } catch (error) {
    if (command !== "stack.migrate") {
      complain(io, `usage and pins are off, without the database: ${messageOf(error)}`);
    }
    return undefined;
  }
}

/** Scheduled passes and database setup work even before the server has started. */
export function operationsOf(
  config: Config,
  stores: OpenStores | undefined,
  report: (error: unknown) => void,
): Pick<ContextOptions, "schedule" | "migrateStores"> {
  const schedule =
    stores === undefined
      ? undefined
      : openSchedule(config, stores, {
          report: (_pass, error) => {
            report(error);
          },
        });
  return { schedule, migrateStores: storeMigration(config, report) };
}

/** A caller that holds something open until the command is done. */
type OpenCaller = Caller & { readonly close: () => Promise<void> };

/** Runs commands in this process, opening the person's context on the first. */
function processCaller(config: Config, email: string, io: Output): OpenCaller {
  let stores: OpenStores | undefined;
  let opened: Promise<Context> | undefined;
  const open = async (command?: string): Promise<Context> => {
    stores = await openStores(config, io, command);
    const report = (error: unknown) => {
      complain(io, error);
    };
    return contextFor(
      config,
      email,
      { name: "cli", via: "process", scope: "write" },
      {
        report,
        reportAuditLoss: ({ command: name }) => {
          complain(io, `${name} went ahead, but the action log couldn't record all of it.`);
        },
        stores,
        ...operationsOf(config, stores, report),
      },
    );
  };
  const context = async (command?: string): Promise<Context> => {
    opened ??= open(command);
    try {
      return await opened;
    } catch (error) {
      const code = error instanceof CommandError ? error.code : "not_set_up";
      throw new CallError(code, messageOf(error), { cause: error });
    }
  };
  return {
    call: async (name, input) => runCommand(name, input, await context(name)),
    download: async (name, input) => {
      const download = name === "warehouse.export" ? downloadWarehouse : downloadDataset;
      const answer = await download(input, await context(), "response");
      return answer.ok ? { ok: true, ...answer.download } : answer;
    },
    close: async () => {
      try {
        await stores?.close();
      } catch (error) {
        if (!io.json) {
          throw error;
        }
        complain(io, `Couldn't close the usage database: ${messageOf(error)}`);
      }
    },
  };
}

/** Runs commands on the stack's web server, as the operator of this machine. */
function operatorCaller(config: Config, server: URL, email: string): Caller {
  const { auth } = config;
  return serverCaller({
    url: server.origin,
    ...(auth === undefined
      ? { as: email }
      : { credential: () => signOperatorToken(auth.secret, email) }),
    signInHint: `${server.origin} doesn't take commands from this CLI.`,
  });
}

/**
 * Whether the web server certainly didn't run the command, and this process can: it is down, it
 * is an older Dipper that doesn't know the operator's credential, or it runs from another checkout
 * without a command this one has.
 */
const ranNothing = (reply: Reply | Download): boolean =>
  !reply.ok && reply.error.code === "unknown_command";

/** Tries the web server first, and moves to this process once it finds the server can't. */
function withFallback(server: Caller, local: OpenCaller): OpenCaller {
  let current: Caller = server;
  const run = async <T extends Reply | Download>(
    attempt: (caller: Caller) => Promise<T>,
  ): Promise<T> => {
    if (current === local) {
      return attempt(local);
    }
    try {
      const reply = await attempt(server);
      return ranNothing(reply) ? await attempt(local) : reply;
    } catch (error) {
      if (!(error instanceof ServerError) || !error.ranNothing) {
        throw error;
      }
      current = local;
      return attempt(local);
    }
  };
  return {
    call: async (name, input) => run(async (caller) => caller.call(name, input)),
    download: async (name, input) => run(async (caller) => caller.download(name, input)),
    close: local.close,
  };
}

/** What runs a command as this person on this machine's stack. */
export async function localCaller(
  email: string,
  { inProcess }: { readonly inProcess: boolean },
  io: Output,
): Promise<OpenCaller> {
  let found;
  try {
    found = await localConfig(io);
  } catch (error) {
    throw new CallError("not_set_up", messageOf(error), { cause: error });
  }
  const { config, server } = found;
  const local = processCaller(config, email, io);
  return inProcess || server === undefined
    ? local
    : withFallback(operatorCaller(config, server, email), local);
}
