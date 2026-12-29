// Help for the commands of a Dipper on another machine, from that server's own catalog, so a
// newer or older Dipper than this CLI is described as it is. It lists what the person may run.
import type { Arguments } from "../arguments.ts";
import { readOf, type Caller } from "../caller.ts";
import { formatCommandHelp, helpSelectors } from "../format-help.ts";
import { argumentError, CallError, complain, outputEnvelope, type Output } from "../io.ts";
import { USAGE } from "../usage.ts";
import { RemoteCommand, RemoteCommands, RemoteGroups } from "@dipper/core/browser";

const groupsOf = async (caller: Caller) =>
  (await readOf(caller, "command.list", {}, RemoteGroups)).groups;

async function groupLines(caller: Caller, group: string): Promise<string[]> {
  const { commands } = await readOf(caller, "command.list", { group }, RemoteCommands);
  return commands.map(
    ({ name, about, effects }) =>
      `  ${name}${effects === undefined ? "" : `  (${effects})`}\n    ${about}`,
  );
}

async function index(caller: Caller, url: string): Promise<string> {
  const groups = await groupsOf(caller);
  const width = Math.max(...groups.map(({ group }) => group.length));
  const lines = groups.map(({ group, about }) => `  ${group.padEnd(width)}  ${about}`);
  return `${USAGE}\n\nCommands you can use on ${url} (dipper help <namespace> to browse):\n${lines.join("\n")}`;
}

async function everything(caller: Caller): Promise<string> {
  const lines = [];
  for (const { group } of await groupsOf(caller)) {
    lines.push(...(await groupLines(caller, group)));
  }
  return lines.join("\n");
}

async function aboutOne(caller: Caller, target: string, values: Arguments["values"]) {
  const selected = helpSelectors(values);
  try {
    const input = { name: target, ...selected };
    return formatCommandHelp(await readOf(caller, "command.describe", input, RemoteCommand));
  } catch (error) {
    // A name with no dot can be a namespace, such as app, or a command, such as discover.
    if (
      !(error instanceof CallError) ||
      error.code !== "not_found" ||
      target.includes(".") ||
      Object.keys(selected).length > 0
    ) {
      throw error;
    }
    return (await groupLines(caller, target)).join("\n");
  }
}

function reportRemoteError(error: CallError, target: string | undefined, io: Output): number {
  if (target === undefined) {
    io.out(USAGE);
  }
  if (io.json) {
    return outputEnvelope(io, { ok: false, error: { code: error.code, message: error.message } });
  }
  complain(io, error);
  return 1;
}

/** Prints help from the server's catalog. */
export async function remoteHelp(
  { values, positionals }: Arguments,
  { caller, url }: { readonly caller: Caller; readonly url: string },
  io: Output,
): Promise<number> {
  const target = positionals[0] === "help" ? positionals[1] : positionals[0];
  if (values.all === true && target !== undefined) {
    return argumentError(io, "Use --all without a namespace or command.");
  }
  if (target === undefined && Object.keys(helpSelectors(values)).length > 0) {
    return argumentError(io, "Name a command with --op, --component, or --field.");
  }
  try {
    const text =
      target !== undefined
        ? await aboutOne(caller, target, values)
        : await (values.all === true ? everything(caller) : index(caller, url));
    io.out(text);
    return 0;
  } catch (error) {
    if (!(error instanceof CallError)) {
      throw error;
    }
    return reportRemoteError(error, target, io);
  }
}
