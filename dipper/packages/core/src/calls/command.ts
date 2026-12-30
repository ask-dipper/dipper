// How every command is defined and checked (concept/commands.md). Surfaces run commands only
// through here, so the role check and input check apply on every surface. Nothing here knows what
// any command reaches.
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import { hasRole, readsWarehouse, type Person, type Role } from "../access/access.ts";
import { CommandError, type ErrorCode, type Explained } from "../errors.ts";
import { describeErrors, describeKeys } from "../schema/describe.ts";
import type { CallContext, McpProfile } from "./caller.ts";
import { said } from "../failure-words.ts";

/** Read commands are safe to replay. Write and external commands never replay. */
type Effects = "read" | "write" | "external";

/**
 * What every surface gets back. `asOf` is the time up to which a data result is known to be
 * complete; null means unknown, and commands that return no data leave it out.
 */
export type Envelope =
  | { readonly ok: true; readonly result: unknown; readonly asOf?: string | null }
  | {
      readonly ok: false;
      readonly error: {
        readonly code: ErrorCode;
        readonly message: string;
        /** The message in everyday words. forPerson picks one, so no surface sees this. */
        readonly plain?: string;
      };
    };

/** What a command's run function returns. */
export interface Outcome<T> {
  readonly result: T;
  readonly asOf?: string | null;
}

/** How a command is written. C is what it reaches, so an area's commands name only their own. */
export interface CommandSpec<
  I extends TSchema,
  O extends TSchema,
  C extends CallContext = CallContext,
> {
  readonly name: string;
  readonly description: string;
  /** A single sentence about the result, used when browsing commands. */
  readonly summary?: string;
  /** An illustrative input to show in exact command help. */
  readonly example?: Static<I>;
  /**
   * When the in-app agent should reach for the command, in a sentence or two. Its prompt has this
   * line for each typed tool, and command.describe gives it for every command
   * (concept/agent-runtime.md#how-the-agent-sees-commands).
   */
  readonly guidance?: string;
  readonly input: I;
  /**
   * What the in-app agent's typed tool declares in place of input, where input spells the same
   * shape out many times. It must take everything input takes: the command still checks its input
   * against input (concept/agent-runtime.md#how-the-agent-sees-commands).
   */
  readonly toolInput?: TSchema;
  readonly output: O;
  readonly effects: Effects;
  /** The lowest role that may run the command. */
  readonly role: Role;
  /**
   * Which MCP profiles offer the command, so whether Claude, ChatGPT and other hosts can run it
   * (concept/external-mcp.md#profiles): "analyst" for both, "developer" for that one alone, and
   * false for neither. Every command says, so a new one reaches a host only when someone decides.
   */
  readonly mcp: McpProfile | false;
  /** False for a command the in-app agent leaves out, such as token.create (concept/commands.md). */
  readonly agent?: false;
  /** True for a command only the in-app agent and the CLI run, such as answer.chart. */
  readonly chatOnly?: true;
  /** True for a command only agents, in the chat or over MCP, and the CLI run, such as code.run. */
  readonly agentsOnly?: true;
  /** True for commands offered only to someone signed in to the web app, or on a CLI that may write. */
  readonly webSession?: true;
  /** True for a command only a support account may run. */
  readonly support?: true;
  /** True for a command only an admin may run. */
  readonly admin?: true;
  /** True for a command a support account may run whatever its role (concept/access.md#roles). */
  readonly orSupport?: true;
  /** True for a command an admin may run whatever their role (concept/access.md#roles). */
  readonly orAdmin?: true;
  /**
   * True for a command someone with the warehouse scope may run whatever their role
   * (concept/access.md#warehouse-access).
   */
  readonly orWarehouse?: true;
  /**
   * True for a write that changes only a draft, of an app, a hub, or a new metric, which the
   * person reviews before publishing, so the in-app agent runs it without asking (concept/agent-runtime.md, "Writes go
   * to drafts").
   */
  readonly draft?: true;
  /**
   * True for a write the in-app agent runs without asking, since nothing it does would ask, such as
   * code.run, whose scripts read and edit drafts (concept/sandbox.md).
   */
  readonly unasked?: true;
  /**
   * True for a read the web server may answer on a worker thread (packages/server's read-pool.ts).
   * It must keep nothing on the main thread, and one that sometimes needs it, such as for SQL in
   * DuckDB, says so before it asks Cube (main-thread.ts).
   */
  readonly thread?: true;
  /**
   * "run" for a command whose result is a run it started in Dagster, such as load.start, which
   * the chat follows and the CLI's --wait waits on (concept/commands.md, following.ts).
   */
  readonly starts?: "run";
  readonly run: (input: Static<I>, context: C) => Promise<Outcome<Static<O>>>;
}

/** A defined command. Its input is checked against the schema before it runs. */
export interface Command<C extends CallContext = CallContext> extends Omit<
  CommandSpec<TSchema, TSchema>,
  "run"
> {
  /** The registry may guard an effect after role and schema checks, but before run. */
  readonly execute: (
    input: unknown,
    context: C,
    guard?: (run: () => Promise<Envelope>) => Promise<Envelope>,
  ) => Promise<Envelope>;
}

/** Runs a command by name with unchecked input, as every surface does. */
type RunCommand<C> = (name: string, input: unknown, context: C) => Promise<Envelope>;

/** Registry access for a command that runs other checked commands. */
export interface Commands<C extends CallContext = CallContext> {
  readonly run: RunCommand<C>;
  readonly find: (name: string) => Command<C> | undefined;
}

export type Failure = Extract<Envelope, { ok: false }>;

/** The result a command gave, or the refusal it answered with, thrown. */
export function resultOf(envelope: Envelope): unknown {
  if (!envelope.ok) {
    const { code, message, plain } = envelope.error;
    throw new CommandError(code, plain === undefined ? message : { message, plain });
  }
  return envelope.result;
}

export function failure(code: ErrorCode, why: string | Explained): Failure {
  return {
    ok: false,
    error: typeof why === "string" ? { code, message: why } : { code, ...why },
  };
}

/** The failure an expected error is, with its plain words where it has them. */
function failureOf({ code, message, plain }: CommandError): Failure {
  return failure(code, plain === undefined ? message : { message, plain });
}

/** What decides who may run a command. */
type Gate = Pick<Command, "role" | "support" | "admin" | "orSupport" | "orAdmin" | "orWarehouse">;

/**
 * Whether the person's role is high enough, or they are a support account, an admin, or someone
 * with the warehouse scope and the command lets those in.
 */
function hasRoleFor(person: Person, command: Gate): boolean {
  return (
    hasRole(person, command.role) ||
    (command.orSupport === true && person.support) ||
    (command.orAdmin === true && person.admin) ||
    (command.orWarehouse === true && readsWarehouse(person))
  );
}

/**
 * Whether the person meets the command's role and any required account flags.
 */
export function mayRun(person: Person, command: Gate): boolean {
  return (
    hasRoleFor(person, command) &&
    (command.support !== true || person.support) &&
    (command.admin !== true || person.admin)
  );
}

/** What someone keeps for themselves: a routine the workspace owns has no use for any of it. */
const KEPT_BY_PEOPLE = /^(conversation|discovery|home|inbox|memory|person|pin|routine|token)\./;

/** Commands that make something the caller then owns, or that only a person can answer for. */
const MADE_BY_PEOPLE = new Set([
  "app.copy",
  "app.create",
  "app.custom.create",
  "app.workbook.create",
  "function.apply",
  "function.approval.revoke",
  "mcp.choice.set",
  "skill.copy",
  "skill.create",
  "skill.delete",
  "skill.edit",
  "skill.share",
  "skill.switch",
]);

/**
 * Whether only a person may run the command, and never a routine the workspace owns: it would keep
 * things nobody sees, or leave an app with no owner who can be asked about it.
 */
const forPeople = ({ name, effects }: Pick<Command, "name" | "effects">): boolean =>
  effects !== "read" && (KEPT_BY_PEOPLE.test(name) || MADE_BY_PEOPLE.has(name));

/** Whether this caller may run the command: by their role, and as the person or routine they are. */
export const mayCall = (
  person: Person,
  command: Gate & Pick<Command, "name" | "effects">,
): boolean => mayRun(person, command) && !(person.routine !== undefined && forPeople(command));

/** What the checks read of a command. */
export type Checks<I extends TSchema> = Pick<
  CommandSpec<I, TSchema>,
  "name" | "effects" | keyof Gate | "input"
>;

/** The role a command needs, and who else it lets in. */
function whoRuns({ role, orAdmin, orSupport, orWarehouse }: Gate, warehouse: string): string {
  const others = [
    ...(orAdmin === true ? ["an admin"] : []),
    ...(orSupport === true ? ["Dipper's support account"] : []),
    ...(orWarehouse === true ? [warehouse] : []),
  ];
  const last = others.pop();
  const listed = others.map((each) => `, ${each}`).join("");
  return `the ${role} role or higher${listed}${last === undefined ? "" : `, or ${last}`}`;
}

/** Why this caller may not run the command, as running it says, or undefined when they may. */
export function whyNotTheirs(
  person: Person,
  spec: Gate & Pick<Command, "name" | "effects">,
): Failure | undefined {
  if (person.routine !== undefined && forPeople(spec)) {
    return failure(
      "forbidden",
      `${spec.name} is for people, and this is a routine the workspace owns.`,
    );
  }
  if (!hasRoleFor(person, spec)) {
    return failure(
      "forbidden",
      said("roleTooLow", {
        command: spec.name,
        needs: whoRuns(spec, "the warehouse scope"),
        needed: whoRuns(spec, "access to the original data"),
      }),
    );
  }
  if (!mayRun(person, spec)) {
    const who = spec.admin === true && !person.admin ? "admins only" : "Dipper's support account";
    return failure("forbidden", said("notForThem", { command: spec.name, who }));
  }
  return undefined;
}

/**
 * The checks every command runs first: the caller's role and required account flags, then the
 * input.
 */
function checkCall<I extends TSchema>(
  spec: Checks<I>,
  input: unknown,
  { person }: Pick<CallContext, "person">,
): { readonly ok: true; readonly input: Static<I> } | Failure {
  const notTheirs = whyNotTheirs(person, spec);
  if (notTheirs !== undefined) {
    return notTheirs;
  }
  if (!Value.Check(spec.input, input)) {
    // The schema's own words can name a wrong key without naming the right one, so the keys follow.
    const keys = describeKeys(spec.input, input);
    const takes = keys === undefined ? "" : `. ${spec.name}'s input takes ${keys}.`;
    const problems = describeErrors(spec.input, input);
    return failure("invalid_input", said("wrongInput", { problems, takes }));
  }
  return { ok: true, input };
}

/**
 * Checks the call, then runs it with the checked input. A CommandError thrown on the way is the
 * failure it names. defineCommand runs every command this way, and so does a surface that sends
 * a command's answer in pieces.
 */
export async function checkedCall<I extends TSchema, T>(
  spec: Checks<I>,
  call: { readonly input: unknown; readonly context: Pick<CallContext, "person"> },
  run: (input: Static<I>) => Promise<T>,
): Promise<T | Failure> {
  const checked = checkCall(spec, call.input, call.context);
  if (!checked.ok) {
    return checked;
  }
  try {
    return await run(checked.input);
  } catch (error) {
    if (error instanceof CommandError) {
      return failureOf(error);
    }
    throw error;
  }
}

export function defineCommand<
  const I extends TSchema,
  const O extends TSchema,
  C extends CallContext,
>(spec: CommandSpec<I, O, C>): Command<C> {
  const { run, ...info } = spec;
  return {
    ...info,
    execute: async (raw, context, guard) =>
      checkedCall(spec, { input: raw, context }, async (input) => {
        const execute = async (): Promise<Envelope> => {
          const { result, asOf } = await run(input, context);
          return asOf === undefined ? { ok: true, result } : { ok: true, result, asOf };
        };
        return guard === undefined ? execute() : guard(execute);
      }),
  };
}
