// Runs a function for function.run and function.apply: which connections it may use, the commands
// that answer its reads, and what becomes of a change it asks another tool for. function.run only
// lists it, and function.apply makes it (concept/connections.md#making-changes).
import type { Context } from "../command.ts";
import { finder } from "../apps/functions.ts";
import { mayRun, type Envelope } from "../calls/command.ts";
import { changesNothing } from "../connections/apply.ts";
import { proposed } from "../connections/propose.ts";
import { mayUse } from "../connections/rules.ts";
import type { ApiAnswer, ApiRequest, Connection, Held } from "../connections/schema.ts";
import { CODE_PUBLISHERS } from "../drafts/authored.ts";
import { CommandError } from "../errors.ts";
import { runFunction } from "../functions/run.ts";
import type { FunctionResult, FunctionRunInput } from "../functions/schema.ts";
import { appOf, type Bundle } from "../functions/shared.ts";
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
  // Whoever runs it reads the server as themselves, so its author could have it send that on.
  if (bundle.connections.length > 0 && bundle.servers.length > 0) {
    throw new CommandError(
      "forbidden",
      `${name} can't use both dipper.mcp and dipper.http, since it could send what a person's own sign-in reads to another service. Split it in two.`,
    );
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

/** The connections it names that can make changes. Refuses someone who may not use one of them. */
async function changersOf(context: Context, name: string, bundle: Bundle): Promise<Connection[]> {
  const named = await Promise.all(
    bundle.connections.map(async (id) => context.connections?.get(id)),
  );
  const found = named
    .filter((each) => each !== undefined)
    .filter(({ changes }) => changes === true);
  const kept = found.find((each) => !mayUse(each, context.person));
  if (kept !== undefined) {
    throw new CommandError(
      "forbidden",
      `${name} can change things in ${kept.title}, so only developers, admins and the people an admin named for ${kept.id} can run it. Ask an admin to add you with connection.share.`,
    );
  }
  return found;
}

type Change = (request: ApiRequest) => Promise<ApiAnswer | Held>;

/** Runs the reads a function makes, as the person, and hands on the changes it asks for. */
function readerFor(
  run: RunCommand,
  context: Context,
  { name, bundle, change }: RunOf & { readonly change: Change },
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
      `${name} reads through an MCP server, so run it in Dipper's chat, in a routine, or on a CLI that may make changes.`,
    );
  }
  const surface = { name: "sandbox", within, readOnly: true, connections, servers } as const;
  return async (command, input, { signal }) => {
    const onChange: Change = async (request) => {
      // A line the function wrote before the run was stopped can still be read after.
      signal.throwIfAborted();
      return change(request);
    };
    return run(command, input, { ...context, surface, signal, onChange });
  };
}

interface RunOf {
  readonly name: string;
  readonly bundle: Bundle;
}

interface Live {
  /** Makes one change and gives the tool's answer. */
  readonly change: Change;
  /** Refuses a run that shouldn't change anything, before the function's code starts. */
  readonly before: (tablesAsOf: string | null) => void;
}

type Ran = Awaited<ReturnType<typeof runFunction>>;

async function runWith(
  run: RunCommand,
  context: Context,
  input: FunctionRunInput,
  { change, before }: { readonly change: Change } & Partial<Live>,
): Promise<{ readonly ran: Ran; readonly changing: readonly Connection[] }> {
  let changing: readonly Connection[] = [];
  const ran = await runFunction(context, input, {
    find: finder(context, input.draft ?? false),
    readsFor: async (name, bundle) => {
      checkPublished(context, name, bundle);
      changing = await changersOf(context, name, bundle);
      return readerFor(run, context, { name, bundle, change });
    },
    beforeChanges:
      before === undefined
        ? undefined
        : (tablesAsOf) => {
            if (changing.length === 0) {
              throw changesNothing(input.name);
            }
            before(tablesAsOf);
          },
  });
  return { ran, changing };
}

/** Runs the function and gives its result, with what it would change in other tools. Sends none. */
export async function runDry(
  run: RunCommand,
  context: Context,
  input: FunctionRunInput,
): Promise<{ readonly result: FunctionResult; readonly asOf: string | null }> {
  const held: ApiRequest[] = [];
  const change: Change = async (request) => {
    held.push(request);
    return Promise.resolve({ held: true });
  };
  const { ran, changing } = await runWith(run, context, input, { change });
  const { result, asOf, sources, waits } = ran;
  return {
    result:
      changing.length > 0
        ? { ...result, changes: proposed({ held, changing, sources, waits }) }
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
