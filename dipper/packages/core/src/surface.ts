// The rules that differ by surface. They run inside the command layer, on every call, so an
// adapter only says who is calling and from where (concept/commands.md).
import type { Command, Context } from "./command.ts";
import { failure, type Envelope, type Failure } from "./calls/command.ts";
import type { McpProfile, Surface } from "./calls/caller.ts";
import { hasRole, parseAccess } from "./access/access.ts";
import { readAccessFile } from "./access/file.ts";
import { fluencyOf } from "./access/fluency.ts";
import { atLeast } from "@dipper/wording";
import { asksFirst } from "./asks.ts";
import { unattendedProblem } from "./calls/unattended.ts";
import { ifMissing } from "./errors.ts";
import { hasContactMask, maskContacts, seesContacts } from "./privacy/mask.ts";

const UNKNOWN: Readonly<Record<Surface["name"], (name: string) => string>> = {
  cli: (name) => `There is no command named ${name}. Run dipper --help.`,
  web: (name) => `The web API has no command named ${name}.`,
  mcp: (name) => `The MCP server has no command named ${name}.`,
  chat: (name) => `There is no command named ${name}. command.list lists them.`,
  schedule: (name) => `There is no command named ${name}.`,
  sandbox: (name) => `A code run has no command named ${name}.`,
};

/** The answer for a command the surface doesn't have. */
export function unknownCommand(name: string, surface: Surface): Failure {
  return failure("unknown_command", UNKNOWN[surface.name](name));
}

/**
 * Whether an MCP connection on the profile is offered the command: the analyst profile only
 * commands marked for it, and the developer profile also those marked "developer"
 * (concept/external-mcp.md#profiles).
 */
function onProfile(profile: McpProfile, command: Command): boolean {
  return command.mcp === "analyst" || command.mcp === profile;
}

/**
 * Scripts cannot start another run or bypass the question before opening a new host, and reach
 * only what the surface that started them offers. connection.request and mcp.read are for a saved
 * function's script alone, and say so to any other.
 */
function inSandbox(surface: Extract<Surface, { name: "sandbox" }>, command: Command): boolean {
  return (
    command.name === "connection.request" ||
    command.name === "mcp.read" ||
    (command.agent !== false &&
      command.chatOnly !== true &&
      command.agentsOnly !== true &&
      command.name !== "web.read" &&
      (surface.within === undefined || offers(surface.within, command)))
  );
}

/**
 * Whether the surface offers the command. The CLI has every command, since Dipper is a command
 * line with other surfaces on top (concept/commands.md#the-cli). The external MCP offers the read and write commands
 * with an MCP adapter for the connection's profile (concept/external-mcp.md), and the in-app agent
 * only commands with an agent adapter (concept/commands.md).
 */
export function offers(surface: Surface, command: Command): boolean {
  switch (surface.name) {
    case "mcp":
      return (
        command.effects !== "external" &&
        command.chatOnly !== true &&
        onProfile(surface.profile ?? "analyst", command)
      );
    case "chat":
      return command.agent !== false;
    case "sandbox":
      return inSandbox(surface, command);
    case "schedule":
      return true;
    case "cli":
      return true;
    case "web":
      return forPeople(command);
  }
}

/** Whether a person runs the command themselves. */
const forPeople = ({ chatOnly, agentsOnly }: Command): boolean =>
  chatOnly !== true && agentsOnly !== true;

/**
 * The connection a call answers for: for a script's call, the one that started the script. What
 * Dipper tells an agent it can do, such as its guides and commands, depends on this. What the call
 * itself may do depends on the surface.
 */
export function connectionOf(surface: Surface): Surface {
  return surface.name === "sandbox" ? (surface.within ?? surface) : surface;
}

/** Whether an AI model writes the surface's commands and reads their results. */
export function feedsModel(surface: Surface): boolean {
  return surface.name === "mcp" || surface.name === "chat" || surface.name === "sandbox";
}

/**
 * Whether the caller proved who they are well enough to reach tokens, sign-ins, connected apps, and source keys:
 * signed in to the web app, or on a CLI that may write. A personal token and `dipper login --read-only` only
 * read, and the web app's picker is for looking at Dipper as someone else.
 */
export function signedIn(surface: Surface): boolean {
  return surface.name === "cli"
    ? credentialAllowsWrite(surface)
    : surface.name === "web" && surface.via === "session";
}

/** Whether the catalog offers the command on this connection. */
export function browsableOn(surface: Surface, command: Command): boolean {
  return offers(surface, command) && (command.webSession !== true || signedIn(surface));
}

/** Offers load commands only when a load service is connected on this workspace. */
export function offersLoads(context: Pick<Context, "loads">): boolean {
  return context.loads !== undefined;
}

/** Whether the connection has write access, before checking the command, person, or input. */
export function credentialAllowsWrite(surface: Surface): boolean {
  if (surface.name === "web") {
    return surface.via === "picker" || surface.via === "session";
  }
  if (surface.name === "cli") {
    return surface.scope === "write" && surface.via !== "token";
  }
  if (surface.name === "sandbox") {
    return (
      surface.readOnly !== true &&
      (surface.within === undefined || credentialAllowsWrite(surface.within))
    );
  }
  return surface.name !== "mcp" || surface.scope === "write";
}

/** A code run edits drafts, unless it only reads, and never makes a change that asks first. */
function writes(surface: Surface, command: Command, input: unknown): boolean {
  if (surface.name !== "sandbox") {
    return credentialAllowsWrite(surface);
  }
  if (command.name === "run.note") {
    return surface.within === undefined || credentialAllowsWrite(surface.within);
  }
  return credentialAllowsWrite(surface) && !asksFirst(command, input);
}

const READ_ONLY: Readonly<Record<"web" | "mcp" | "sandbox" | "cli", string>> = {
  cli: "This sign-in to Dipper only reads. Run dipper login without --read-only to make changes.",
  web: "Sign in to Dipper to change anything.",
  mcp: "This connection to Dipper only reads. Connect with an app allowed to make changes, or make the change in Dipper.",
  sandbox:
    "A code run doesn't make a change that asks the person first. Make it outside the run, after the run ends.",
};

const READING_SCRIPT = "This script only reads. Edit drafts from a script that may write.";

function readOnlyFor(surface: Surface): string {
  if (surface.name === "sandbox" && !credentialAllowsWrite(surface)) {
    return READING_SCRIPT;
  }
  return READ_ONLY[surface.name === "chat" || surface.name === "schedule" ? "web" : surface.name];
}

/**
 * Commands other surfaces keep for one place, such as the token commands and code runs. A CLI
 * credential that only reads doesn't reach them either, though its help lists every command.
 */
function needsWritingCli(surface: Surface, command: Command): boolean {
  const kept = command.agentsOnly === true || command.webSession === true;
  return surface.name === "cli" && kept && !credentialAllowsWrite(surface);
}

/** Apply the same rule to execution, previews and approvals left open when a chat was shared.
 * A workspace routine can still publish its own drafts in its chat with its keepers. */
export function sharedChatProblem(name: string, routine: boolean): string | undefined {
  if (/^(memory|discovery)\./u.test(name)) {
    return "Use a private chat for personal preferences and suggestions.";
  }
  if (!routine && ["note.create", "note.revise", "note.publish"].includes(name)) {
    return "Work on your note in a private chat or What Dipper knows.";
  }
  return undefined;
}

/** Why the chat's turn can't run the command: one Dipper started, or one in a shared chat. */
function turnProblem(
  command: Command,
  origin: Context["origin"],
  routine: boolean,
): string | undefined {
  const unattended = origin?.unattended === true ? unattendedProblem(command) : undefined;
  return unattended ?? (origin?.shared ? sharedChatProblem(command.name, routine) : undefined);
}

/** Why the surface won't run the command for this person, if it won't. */
export function refusal(
  command: Command,
  { surface, origin, person }: Pick<Context, "surface" | "origin" | "person">,
  input: unknown,
): Failure | undefined {
  if (!offers(surface, command)) {
    return unknownCommand(command.name, surface);
  }
  const problem = turnProblem(command, origin, person.routine !== undefined);
  if (problem !== undefined) {
    return failure("forbidden", problem);
  }
  if (
    needsWritingCli(surface, command) ||
    (command.effects !== "read" && !writes(surface, command, input))
  ) {
    return failure("forbidden", readOnlyFor(surface));
  }
  return undefined;
}

/** A model may edit an older masked copy or save it in a routine that runs later. */
export function risksReplacingContacts(
  surface: Surface,
  before: string | undefined,
  next: string,
): boolean {
  return (
    (feedsModel(surface) || surface.name === "schedule") &&
    before !== undefined &&
    hasContactMask(next) &&
    maskContacts(before) !== before
  );
}

/** Whether command results on this surface have contact details masked before reaching a model. */
export const contactsMaskedFor = (context: Context): boolean =>
  feedsModel(context.surface) && !seesContacts(context.person.scopes);

/**
 * The emails access.yaml lists, in lowercase, for someone who manages access: an admin or a
 * developer. They stay unmasked so access can be managed in chat without the pii scope
 * (concept/privacy-and-retention.md#what-reaches-an-ai-model). Read after the command ran, so a
 * person it just added is among them. Nobody else keeps any.
 */
async function workspaceEmails({ person, repoDir }: Context): Promise<ReadonlySet<string>> {
  if (!person.admin && !hasRole(person, "developer")) {
    return new Set();
  }
  // With no file, nobody is listed.
  const file = await readAccessFile(repoDir).catch(ifMissing(undefined));
  const people = file === undefined ? [] : parseAccess(file).people;
  return new Set(people.map(({ email }) => email.toLowerCase()));
}

interface Mask {
  (value: string): string;
  (value: unknown): unknown;
}

/**
 * Masks what this person's model may not see, as forPerson does to every result. A command that
 * shortens someone else's text masks it first, since a cut can leave half a contact, which no
 * longer looks like one.
 */
export async function maskFor(context: Context): Promise<Mask> {
  return contactsMaskedFor(context) ? maskForModel(context) : maskKeeping(undefined);
}

/** The same for what a command itself sends to a model, whatever surface it was called on. */
export async function maskForModel(context: Context): Promise<Mask> {
  const seen = seesContacts(context.person.scopes);
  return maskKeeping(seen ? undefined : await workspaceEmails(context));
}

/** Masks every contact but these. With none given, it changes nothing. */
function maskKeeping(keep: ReadonlySet<string> | undefined): Mask {
  function mask(value: string): string;
  function mask(value: unknown): unknown;
  function mask(value: unknown): unknown {
    return keep === undefined ? value : maskContacts(value, keep);
  }
  return mask;
}

/**
 * The envelope as the person may see it. A result that goes to a model has its contact details
 * masked unless the person has the pii scope (concept/privacy-and-retention.md#what-reaches-an-ai-model),
 * apart from the workspace's own emails for someone who manages access.
 * The external MCP and the in-app agent hand results to a model.
 */
export async function forPerson(envelope: Envelope, context: Context): Promise<Envelope> {
  const mask = await maskFor(context);
  if (envelope.ok) {
    return { ...envelope, result: mask(envelope.result) };
  }
  const { code, message } = (await inTheirWords(envelope, context)).error;
  return failure(code, mask(message));
}

/** The failure in the one way of saying it that fits who reads it. */
export async function inTheirWords({ error }: Failure, context: Context): Promise<Failure> {
  const { code, message, plain } = error;
  return failure(code, plain !== undefined && (await wantsPlain(context)) ? plain : message);
}

/**
 * Whether a failure is said in everyday words: to someone reading Dipper's own pages at a level
 * below technical (concept/chat.md#how-technical-it-talks). Agents, the CLI, and programs always
 * get the exact words, since they act on them.
 */
async function wantsPlain(context: Context): Promise<boolean> {
  const { surface, person } = context;
  if (surface.name !== "web" || (surface.via !== "session" && surface.via !== "picker")) {
    return false;
  }
  // The failure may be the database's own, so without the person's choice their role decides.
  const level = await fluencyOf(context).catch(async () => fluencyOf({ person }));
  return !atLeast(level, "technical");
}
