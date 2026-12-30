// Runs a function for function.run and function.apply: which connections it may use, the commands
// that answer its reads, and what becomes of a change it asks another tool for. function.run only
// lists it, and function.apply makes it (concept/connections.md#making-changes).
import type { Context } from "../command.ts";
import { finder } from "../apps/functions.ts";
import { mayRun, type Envelope } from "../calls/command.ts";
import { changesNothing } from "../connections/apply.ts";
import { proposed, type Reached } from "../connections/propose.ts";
import { mayUse } from "../connections/rules.ts";
import type { OnChange } from "../connections/wanted.ts";
import { CODE_PUBLISHERS } from "../drafts/authored.ts";
import { CommandError } from "../errors.ts";
import { runFunction } from "../functions/run.ts";
import type { FunctionResult, FunctionRunInput } from "../functions/schema.ts";
import { appOf, type Bundle } from "../functions/shared.ts";
import { readMcpServers } from "../mcp/file.ts";
import type { Talk } from "../sandbox/converse.ts";
import { callsMcp } from "./mcp-access.ts";

export type RunCommand = (name: string, input: unknown, context: Context) => Promise<Envelope>;

/**
 * Refuses a run that would reach an outside service from an app's own function, which whoever edits
 * the app publishes, or an outside API with a draft, unless the person may publish it: a developer
 * or an admin has to have read code that uses the company's key.
 */
function checkPublished({ person }: Context, name: string, bundle: Bundle): void {
  if (bundle.connections.length === 0 && bundle.servers.length === 0) {
    return;
  }
  const own = Object.keys(bundle.sources).find((each) => appOf(each) !== undefined);
  if (own !== undefined) {
    throw new CommandError(
      "forbidden",
      `${own} is an app's own function, which can't reach an outside service. Save it for everyone with function.draft first.`,
    );
  }
  // An MCP server is read as whoever runs the function, who could make the same calls in chat, and
  // an editor sees no draft but their own. A connection's key is the company's.
  const [draft] = bundle.connections.length > 0 ? bundle.drafts : [];
  if (draft !== undefined && !mayRun(person, CODE_PUBLISHERS)) {
    throw new CommandError(
      "forbidden",
      `${name} reaches an outside API, so until ${draft} is published only a developer or an admin can run it.`,
    );
  }
}

/**
 * The tools its code names, and which of them it can change. Refuses someone who may not use one
 * of the connections. Each call of an MCP server's tool is checked as it is made (mcp-tools.ts).
 */
async function reachOf(context: Context, name: string, bundle: Bundle): Promise<Reached> {
  const { connections, person, repoDir } = context;
  const named = await Promise.all(bundle.connections.map(async (id) => connections?.get(id)));
  const found = named.filter((each) => each !== undefined);
  const changing = found.filter(({ changes }) => changes === true);
  const kept = changing.find((each) => !mayUse(each, person));
  if (kept !== undefined) {
    throw new CommandError(
      "forbidden",
      `${name} can change things in ${kept.title}, so only developers, admins and the people an admin named for ${kept.id} can run it. Ask an admin to add you with connection.share.`,
    );
  }
  const known = bundle.servers.length === 0 ? [] : await readMcpServers(repoDir);
  const servers = known.filter(({ id }) => bundle.servers.includes(id));
  const titles = servers.map(({ title }) => title);
  return {
    changing: [...changing.map(({ title }) => title), ...titles],
    all: [...found.map(({ title }) => title), ...titles],
    asYou: servers.some(({ signIn }) => signIn === "person"),
  };
}

/** Runs the reads a function makes, as the person, and hands on the changes it asks for. */
function readerFor(
  run: RunCommand,
  context: Context,
  { name, bundle, change }: RunOf & { readonly change: OnChange },
): Talk["call"] {
  const within = context.surface;
  const { connections, servers } = bundle;
  // Its run would wait for a place the script itself holds.
  if (within.name === "sandbox") {
    throw new CommandError(
      "invalid_input",
      connections.length > 0 || servers.length > 0
        ? `${name} reaches an outside service, so run it by itself with function.run, not from a script.`
        : `${name} reads through commands, so a script calls it directly: dipper.function("${name}")(...).`,
    );
  }
  if (servers.length > 0 && !callsMcp(within)) {
    throw new CommandError(
      "forbidden",
      `${name} uses an MCP server, so run it in Dipper's chat, in a routine, or on a CLI that may make changes.`,
    );
  }
  const surface = { name: "sandbox", within, readOnly: true, connections, servers } as const;
  return async (command, input, { signal }) => {
    const onChange: OnChange = async (wanted) => {
      // A line the function wrote before the run was stopped can still be read after.
      signal.throwIfAborted();
      return change(wanted);
    };
    // What it calls has limits of its own.
    const called = { ...context, surface, signal, onChange, routineRun: undefined };
    return run(command, input, called);
  };
}

interface RunOf {
  readonly name: string;
  readonly bundle: Bundle;
}

interface Live {
  /** Makes one change and gives the tool's answer. */
  readonly change: OnChange;
  /** Refuses a run that shouldn't change anything, before the function's code starts. */
  readonly before: (tablesAsOf: string | null) => void;
}

type Ran = Awaited<ReturnType<typeof runFunction>>;

async function runWith(
  run: RunCommand,
  context: Context,
  input: FunctionRunInput,
  { change, before }: { readonly change: OnChange } & Partial<Live>,
): Promise<{ readonly ran: Ran; readonly reach: Reached }> {
  let reach: Reached = { changing: [], all: [], asYou: false };
  const ran = await runFunction(context, input, {
    find: finder(context, input.draft ?? false),
    readsFor: async (name, bundle) => {
      checkPublished(context, name, bundle);
      reach = await reachOf(context, name, bundle);
      return readerFor(run, context, { name, bundle, change });
    },
    beforeChanges:
      before === undefined
        ? undefined
        : (tablesAsOf) => {
            if (reach.changing.length === 0) {
              throw changesNothing(input.name);
            }
            before(tablesAsOf);
          },
  });
  return { ran, reach };
}

/** Runs the function and gives its result, with what it would change in other tools. Sends none. */
export async function runDry(
  run: RunCommand,
  context: Context,
  input: FunctionRunInput,
): Promise<{ readonly result: FunctionResult; readonly asOf: string | null }> {
  const held: { readonly words: string }[] = [];
  let refused: CommandError | undefined;
  const change: OnChange = async ({ refusal, words }) => {
    refused ??= refusal;
    if (refused !== undefined) {
      throw refused;
    }
    held.push({ words });
    return Promise.resolve({ held: true });
  };
  const { ran, reach } = await runWith(run, context, input, { change }).catch((error: unknown) => {
    throw refused ?? error;
  });
  // Also when the function went on after it, so nobody allows a run that would stop there.
  if (refused !== undefined) {
    throw refused;
  }
  const { result, asOf, sources, waits } = ran;
  return {
    result:
      reach.changing.length > 0
        ? { ...result, changes: proposed({ held, reach, sources, waits }) }
        : result,
    asOf,
  };
}

/** Runs the function and makes each change as it asks for it. */
export const runLive = async (
  run: RunCommand,
  context: Context,
  input: FunctionRunInput,
  live: Live,
): Promise<FunctionResult> => (await runWith(run, context, input, live)).ran.result;
