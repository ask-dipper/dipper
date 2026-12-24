// Pi uses the same chat catalog as hosted Ask. The signed-in workspace checks
// each command again on its chat surface, with its own current permissions.
import {
  asksFirst,
  CodeResult,
  type Context,
  commandsOn,
  failure,
  maskContacts,
  type Command,
  type Envelope,
  ScriptCall,
  fieldsOf,
} from "@dipper/core";
import { CommandEnvelope } from "@dipper/core/browser";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

export interface CommandOptions {
  readonly conversation?: string | undefined;
  readonly chart?: unknown;
  readonly confirmed?: boolean;
}

export interface Workspace {
  /** Verify the signed-in browser is still on the expected support account. */
  readonly check: () => Promise<void>;
  readonly post: (name: string, input: object, options?: CommandOptions) => Promise<unknown>;
}

// Only hosted chat can show and bind the workspace identity and destination before filing.
const supportCommands = commandsOn({ name: "chat" }).filter(
  // An MCP server's tools are of no use there without mcp.call, which is external.
  (command) => command.effects !== "external" && !command.name.startsWith("mcp.tool."),
);
const byName = new Map(supportCommands.map((command) => [command.name, command]));

function refused(code: string, message: string): Envelope {
  switch (code) {
    case "invalid_input":
    case "forbidden":
    case "restricted":
    case "not_found":
    case "not_set_up":
    case "invalid_file":
    case "archived":
    case "conflict":
    case "unknown_command":
      return failure(code, message);
    default:
      return failure("upstream", message);
  }
}

/** What an older workspace leaves out: the calls its script made that worked. */
const Scripted = Type.Object({ scriptCalls: Type.Array(ScriptCall) });

/** How a failed script's error lists the calls that worked (core's commands/code.ts). */
const WORKED = /^Calls that worked before that: (.+)\.$/mu;

/** The calls that worked in an older workspace's script, by name alone: it sends no results. */
function namedCalls(answered: Static<typeof CommandEnvelope>): ScriptCall[] {
  const named = answered.ok
    ? Value.Check(CodeResult, answered.result)
      ? answered.result.calls.flatMap(({ command, ok }) => (ok ? [command] : []))
      : []
    : (WORKED.exec(answered.error.message)?.[1]?.split(", ") ?? []);
  // A change that waits for the person is among them, though it hasn't run.
  return named.flatMap((command) => {
    const definition = byName.get(command);
    return definition === undefined || asksFirst(definition, {})
      ? []
      : [{ command, input: null, result: null }];
  });
}

type Keep = Pick<Context, "onCodeAsks" | "onScriptCall">;

const Approval = Type.Object({ codeAsks: Type.Array(CodeResult.properties.asks.items) });

/** Older workspaces only return the masked copy. Never turn it into an approval. */
function collectAsks(reply: unknown, result: unknown, keep: Context["onCodeAsks"]): boolean {
  if (!Value.Check(CodeResult, result)) {
    return false;
  }
  if (result.asks === undefined || result.asks.length === 0) {
    return true;
  }
  if (!Value.Check(Approval, reply) || reply.codeAsks.length !== result.asks.length) {
    return false;
  }
  if (result.asks.some(({ command }, index) => reply.codeAsks[index]?.command !== command)) {
    return false;
  }
  keep?.(reply.codeAsks);
  return true;
}

/** Hands on what a script's calls returned, with contact details masked. */
async function handOn(answered: Static<typeof CommandEnvelope>, keep: Keep): Promise<void> {
  const calls = Value.Check(Scripted, answered) ? answered.scriptCalls : namedCalls(answered);
  for (const call of calls) {
    await keep.onScriptCall?.({ ...call, result: maskContacts(call.result) });
  }
}

/** Keep the Mac’s extra contact masking, even for a developer with access to contact details. */
async function answer(name: string, value: unknown, keep: Keep): Promise<Envelope> {
  if (!Value.Check(CommandEnvelope, value)) {
    return failure("upstream", "The workspace returned an unreadable answer.");
  }
  if (name === "code.run") {
    await handOn(value, keep);
  }
  if (!value.ok) {
    return refused(value.error.code, maskContacts(value.error.message));
  }
  const { result, asOf } = value;
  if (JSON.stringify(result).length > 16_000_000) {
    return failure(
      "invalid_input",
      "The result is too large. Ask for fewer rows or a narrower range.",
    );
  }
  if (name === "code.run" && !collectAsks(value, result, keep.onCodeAsks)) {
    return failure(
      "upstream",
      "The workspace didn't return the exact changes for approval. Check the script's work before retrying.",
    );
  }
  return { ok: true, result: maskContacts(result), ...(asOf === undefined ? {} : { asOf }) };
}

export function offered(name: string, input: object): Command | undefined {
  if (name === "command.describe") {
    const target = "name" in input ? input.name : undefined;
    if (typeof target !== "string" || !byName.has(target)) {
      return undefined;
    }
  }
  return byName.get(name);
}

/** A Mac conversation exists only in memory and cannot receive a scheduled message. */
export function workspaceRefusal(name: string, input: unknown): string | undefined {
  return name === "routine.create" && fieldsOf(input).get("conversation") === "current"
    ? "Routines can't run in this developer chat. Omit conversation to start a new chat in the workspace."
    : undefined;
}

export async function supportCommand(
  workspace: Workspace,
  name: string,
  input: unknown,
  options: CommandOptions = {},
  keep: Keep = {},
): Promise<Envelope> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return failure("invalid_input", "Expected a JSON object.");
  }
  const command = offered(name, input);
  if (!command) {
    return failure("forbidden", "This command is unavailable in developer chat.");
  }
  if (!Value.Check(command.input, input)) {
    return failure("invalid_input", "Check the input with command.describe.");
  }
  const refusal = workspaceRefusal(name, input);
  return refusal === undefined
    ? sendCommand(workspace, command, input, options, keep)
    : failure("invalid_input", refusal);
}

async function sendCommand(
  workspace: Workspace,
  command: Command,
  input: object,
  options: CommandOptions,
  keep: Keep,
): Promise<Envelope> {
  const { name } = command;
  const asks = asksFirst(command, input) || name === "web.read";
  if (asks && options.confirmed !== true) {
    return failure("forbidden", "This command needs the person's confirmation in Ask.");
  }
  try {
    const copy = structuredClone(input);
    await workspace.check();
    // The Mac redeems draft tickets automatically. Only Ask permissions need a person.
    const needsTicket = command.draft === true || asks;
    const result = await workspace.post(name, copy, { ...options, confirmed: needsTicket });
    await workspace.check();
    return await answer(name, result, keep);
  } catch {
    return failure(
      "upstream",
      "Could not verify the workspace response. Check the session and any drafts before retrying.",
    );
  }
}
