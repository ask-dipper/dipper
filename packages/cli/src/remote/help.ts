// Help for the commands of a Dipper on another machine, from that server's own catalog, so a
// newer or older Dipper than this CLI is described as it is. It lists what the person may run.
import type { Arguments } from "../arguments.ts";
import type { Caller } from "../caller.ts";
import { argumentError, CallError, outputEnvelope, type Output, type Reply } from "../io.ts";
import { USAGE } from "../usage.ts";
import { fits, RemoteCommand, RemoteCommands, RemoteGroups } from "@dipper/core/browser";

function resultOf(reply: Reply): unknown {
  if (!reply.ok) {
    throw new CallError(reply.error.code, reply.error.message);
  }
  return reply.result;
}

function unreadable(name: string): CallError {
  return new CallError("upstream", `The server's ${name} answered in a form this CLI can't read.`);
}

async function groupsOf(caller: Caller) {
  const result = resultOf(await caller.call("command.list", {}));
  if (!fits(RemoteGroups, result)) {
    throw unreadable("command.list");
  }
  return result.groups;
}

async function groupLines(caller: Caller, group: string): Promise<string[]> {
  const result = resultOf(await caller.call("command.list", { group }));
  if (!fits(RemoteCommands, result)) {
    throw unreadable("command.list");
  }
  return result.commands.map(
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

const EFFECT: Readonly<Record<string, string>> = {
  read: "Reads without changing workspace data.",
  write: "Writes when run from the CLI. See what it changes above.",
  external: "Acts outside the workspace.",
};

function described(command: RemoteCommand): string {
  const { name, description, guidance, effects, role, guides = [], input, component } = command;
  const detail = component ?? input;
  return [
    `${name}  (${effects}, ${role})`,
    description,
    ...(guidance === undefined ? [] : ["", guidance]),
    "",
    `Effect: ${EFFECT[effects] ?? effects}`,
    `Minimum role: ${role}.`,
    ...(guides.length === 0 ? [] : [`Guides, for guide.get: ${guides.join(", ")}.`]),
    "",
    `Usage: dipper ${name} [<JSON> | --input-file <path|->] [--out <path|->] [--json]`,
    "",
    component === undefined ? "Input schema:" : "Settings:",
    JSON.stringify(detail, null, 2),
  ].join("\n");
}

/** The parts of app.edit's help that command.describe takes. */
function selectors({ op, component, input, dataset, schema }: Arguments["values"]) {
  if (dataset !== undefined || schema !== undefined || input !== undefined) {
    throw new CallError(
      "invalid_input",
      "On another Dipper, app.edit's help takes --op and --component. command.describe gives any op's whole schema.",
    );
  }
  return {
    ...(op === undefined ? {} : { op }),
    ...(component === undefined ? {} : { type: component, op: op ?? "component.add" }),
  };
}

async function aboutOne(caller: Caller, target: string, values: Arguments["values"]) {
  const selected = selectors(values);
  const answer = await caller.call("command.describe", { name: target, ...selected });
  if (answer.ok && fits(RemoteCommand, answer.result)) {
    return described(answer.result);
  }
  // A name with no dot can be a namespace, such as app, or a command, such as discover.
  if (!answer.ok && answer.error.code === "not_found" && !target.includes(".")) {
    return (await groupLines(caller, target)).join("\n");
  }
  resultOf(answer);
  throw unreadable("command.describe");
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
  try {
    if (target !== undefined) {
      io.out(await aboutOne(caller, target, values));
    } else {
      io.out(await (values.all === true ? everything(caller) : index(caller, url)));
    }
    return 0;
  } catch (error) {
    if (!(error instanceof CallError)) {
      throw error;
    }
    if (target === undefined) {
      io.out(USAGE);
    }
    if (io.json) {
      return outputEnvelope(io, { ok: false, error: { code: error.code, message: error.message } });
    }
    io.err(`dipper: ${error.message}`);
    return 1;
  }
}
