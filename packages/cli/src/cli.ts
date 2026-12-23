// The dipper command, apart from the process it runs in: a thin adapter that runs commands from @dipper/core and prints the envelope.
// Away from a stack it has no database, so its calls aren't recorded as usage events and it keeps
// no pins. With the stack's database set (DIPPER_AUTH_DATABASE_URL, with the other sign-in
// settings), each call is recorded there, as on the web server. `validate` and `feedback-review`
// aren't commands a client's person runs, so neither is recorded. main.ts runs it on the process's
// arguments; tests call it here, since starting a process for each test is slow.
import { readFileSync } from "node:fs";
import type { Readable, Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import {
  commandDefinition,
  commandsFor,
  contextFor,
  failure,
  postgresStores,
  readConfig,
  reviewSince,
  reviewText,
  runCommand,
  validateRepo,
  version,
  CommandError,
  type AppEditHelpQuery,
  type CallCommand,
  type Config,
  type Context,
  type Envelope,
  type McpProfile,
  type OpenStores,
} from "@dipper/core";
import { ask } from "./ask.ts";
import { parse, REVIEW, wantsJson, type Arguments } from "./arguments.ts";
import { writeExportFile } from "./export-out.ts";
import { help, USAGE } from "./help.ts";
import { allSucceeded, waitOnRuns } from "./wait.ts";

/** Where the CLI reads its settings and prints. */
export interface Io {
  /** The environment the settings come from. Left out, the process's. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  /** How --wait waits between reads of a run. Left out, it waits that long. */
  readonly pause?: (ms: number) => Promise<void>;
  /** Where `dipper mcp` reads and writes JSON-RPC: the process's stdin and stdout. */
  readonly streams?: { readonly input: Readable; readonly output: Writable };
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Prints an error, or a message already in words. */
const complain = (io: Io, error: unknown): void => {
  io.err(`dipper: ${messageOf(error)}`);
};

async function showHelp(
  io: Io,
  target: string | undefined,
  all: boolean,
  email?: string,
  editHelp?: AppEditHelpQuery,
): Promise<number> {
  let scoped;
  try {
    if (email !== undefined) {
      const context = await contextFor(readConfig(io.env), email, {
        name: "cli",
        via: "process",
        scope: "write",
      });
      scoped = commandsFor(context);
    }
  } catch (error) {
    complain(io, error);
    return 1;
  }
  const result = help(target, all, scoped, editHelp);
  if ("error" in result) {
    complain(io, result.error);
    return 1;
  }
  io.out(result.text);
  return 0;
}

function parseInput(
  text: string | undefined,
  json: boolean,
): { ok: true; input: unknown } | ReturnType<typeof failure> {
  if (text === undefined) {
    return { ok: true, input: {} };
  }
  try {
    const input: unknown = JSON.parse(text);
    return { ok: true, input };
  } catch (error) {
    if (error instanceof SyntaxError) {
      return failure(
        "invalid_input",
        json ? "The input isn't valid JSON." : `The input isn't valid JSON: ${error.message}`,
      );
    }
    throw error;
  }
}

/**
 * The stack's usage events and pins, when its database is set. They open without changing its
 * tables, which only the web server does as it starts. A database that can't be reached, or is
 * behind the code, is a warning: the command still runs, unrecorded.
 */
async function openStores(config: Config, io: Io): Promise<OpenStores | undefined> {
  if (config.auth === undefined) {
    return undefined;
  }
  try {
    return await postgresStores(config.auth.databaseUrl, (error) => {
      io.err(`dipper: this call wasn't recorded as usage: ${messageOf(error)}`);
    });
  } catch (error) {
    io.err(`dipper: usage and pins are off, without the database: ${messageOf(error)}`);
    return undefined;
  }
}

/** A call to run as a person. */
interface Call {
  readonly email: string;
  readonly name: string;
  readonly text: string | undefined;
  /** True with --wait: wait for the runs the command starts to end. */
  readonly wait: boolean;
  /** Output file path for export.app --out. */
  readonly out?: string | undefined;
}

type Output = Io & { readonly json: boolean };

function outputEnvelope(io: Io, envelope: Envelope): number {
  io.out(JSON.stringify(envelope, null, 2));
  return envelope.ok ? 0 : 1;
}

function reportFailure(io: Output, code: Parameters<typeof failure>[0], message: string): number {
  if (io.json) {
    return outputEnvelope(io, failure(code, message));
  }
  complain(io, message);
  return 1;
}

async function closeStores(stores: OpenStores | undefined, io: Output): Promise<void> {
  try {
    await stores?.close();
  } catch (error) {
    if (!io.json) {
      throw error;
    }
    io.err(`dipper: Couldn't close the usage database: ${messageOf(error)}`);
  }
}

/**
 * Waits on the runs a command started, then prints its envelope with how each ended. Fails unless
 * every one succeeded.
 */
async function waitAndOutput(
  input: unknown,
  envelope: Extract<Envelope, { ok: true }>,
  context: Context,
  io: Output,
): Promise<number> {
  try {
    const runs = await waitOnRuns({ input, result: envelope.result }, context, {
      pause: io.pause ?? delay,
      say: (text) => {
        complain(io, text);
      },
    });
    io.out(JSON.stringify({ ...envelope, runs }, null, 2));
    return allSucceeded(runs) ? 0 : 1;
  } catch (error) {
    if (error instanceof CommandError) {
      return reportFailure(
        io,
        error.code,
        `The command started its run, but reading how it stands failed: ${error.message}`,
      );
    }
    throw error;
  }
}

async function run({ email, name, text, wait, out }: Call, io: Output): Promise<number> {
  const parsed = parseInput(text, io.json);
  if (!parsed.ok) {
    return outputEnvelope(io, parsed);
  }
  let context;
  let stores;
  try {
    const config = readConfig(io.env);
    stores = await openStores(config, io);
    const report = (error: unknown) => {
      complain(io, error);
    };
    context = await contextFor(
      config,
      email,
      { name: "cli", via: "process", scope: "write" },
      { report, stores },
    );
  } catch (error) {
    await closeStores(stores, io);
    return reportFailure(
      io,
      error instanceof CommandError ? error.code : "not_set_up",
      messageOf(error),
    );
  }
  try {
    const envelope = await runCommand(name, parsed.input, context);
    if (!envelope.ok) {
      return outputEnvelope(io, envelope);
    }
    if (out !== undefined) {
      const saved = writeExportFile(out, envelope);
      return saved.ok
        ? outputEnvelope(io, { ok: true, result: saved.written })
        : reportFailure(io, "invalid_input", saved.message);
    }
    if (wait) {
      // Finish polling before the finally block closes the stores in this context.
      return await waitAndOutput(parsed.input, envelope, context, io);
    }
    return outputEnvelope(io, envelope);
  } catch (error) {
    if (!io.json) {
      throw error;
    }
    complain(io, error);
    return reportFailure(
      io,
      "upstream",
      "The command ended unexpectedly. A change may already have taken effect.",
    );
  } finally {
    await closeStores(stores, io);
  }
}

/** `dipper ask`: one message to Dipper as the person, and its reply (ask.ts). */
async function runAsk({ values, positionals }: Arguments, io: Output): Promise<number> {
  const [, text] = positionals;
  if (values.as === undefined || text === undefined || positionals.length > 2) {
    return argumentError(io, 'dipper ask takes --as <email> and one message in quotes, "<text>".');
  }
  const { as: email, conversation, attach } = values;
  let stores: OpenStores | undefined;
  try {
    const config = readConfig(io.env);
    stores = await openStores(config, io);
    const context = await contextFor(
      config,
      email,
      { name: "cli", via: "process", scope: "write" },
      { stores },
    );
    const call: CallCommand = async (name, input) => runCommand(name, input, context);
    return await ask({ text, conversation, attach }, { ...io, call, run: `dipper --as ${email}` });
  } catch (error) {
    const code = error instanceof CommandError ? error.code : "not_set_up";
    return reportFailure(io, code, messageOf(error));
  } finally {
    await closeStores(stores, io);
  }
}

const MCP_USAGE =
  "dipper mcp takes --as <email>, and optionally --profile analyst or developer and --read-only.";

const isProfile = (name: string): name is McpProfile => name === "analyst" || name === "developer";

/** What `dipper mcp` was asked for, or undefined when its arguments are wrong. */
function mcpConnection({ values, positionals }: Arguments) {
  const { as: email, profile = "developer" } = values;
  const extra = positionals.length > 1 || values.wait === true || values.json === true;
  if (email === undefined || extra || !isProfile(profile)) {
    return undefined;
  }
  const scope: "read" | "write" = values["read-only"] === true ? "read" : "write";
  return { email, profile, scope };
}

/**
 * Serves Dipper's MCP tools over stdio as one person, until the host closes stdin
 * (concept/external-mcp.md#local-mcp). Stdout carries only JSON-RPC, so everything else goes to
 * stderr. It checks the person first, so a wrong email fails at once instead of on the first call.
 */
async function runMcp(args: Arguments, io: Io): Promise<number> {
  const connection = mcpConnection(args);
  if (connection === undefined || io.streams === undefined) {
    complain(io, MCP_USAGE);
    return 1;
  }
  const { email, profile, scope } = connection;
  const say = (error: unknown) => {
    complain(io, error);
  };
  let stores;
  try {
    const config = readConfig(io.env);
    await contextFor(config, email, { name: "mcp", scope, profile });
    stores = await openStores(config, io);
    const { localMcp } = await import("@dipper/mcp-server");
    const mcp = localMcp(config, connection, { ...io.streams, stores, report: say, logError: say });
    io.err(`dipper: MCP is serving ${email} on the ${profile} profile over stdio.`);
    await mcp.closed;
    await mcp.close();
    return 0;
  } catch (error) {
    say(error);
    return 1;
  } finally {
    await stores?.close();
  }
}

/** The days a review covers, or undefined once it has said what is wrong. */
function daysOf(io: Io, days: string): number | undefined {
  const count = Number(days);
  if (!Number.isInteger(count) || count < 1 || count > 3650) {
    io.err("dipper: --days takes a whole number of days, from 1 to 3650.");
    return undefined;
  }
  return count;
}

/**
 * Prints the stack's review list (concept/chat.md#feedback): ratings, comments, and the gaps the
 * agent reported, from the stack's own database.
 */
async function review(io: Io, days = "30"): Promise<number> {
  const count = daysOf(io, days);
  if (count === undefined) {
    return 1;
  }
  let stores;
  try {
    const { auth } = readConfig(io.env);
    if (auth === undefined) {
      throw new Error("feedback-review reads the stack's database: set the sign-in settings.");
    }
    stores = await postgresStores(auth.databaseUrl, (error) => {
      complain(io, error);
    });
    const since = reviewSince(count, new Date());
    io.out(reviewText(await stores.feedback.review(since), since));
    return 0;
  } catch (error) {
    complain(io, error);
    return 1;
  } finally {
    await stores?.close();
  }
}

/**
 * Checks the client repo's files and prints each problem and warning. Fails when any file has a
 * problem. Warnings alone pass.
 */
async function validate(io: Io): Promise<number> {
  let reports;
  try {
    reports = await validateRepo(readConfig(io.env));
  } catch (error) {
    complain(io, error);
    return 1;
  }
  for (const { file, problems, warnings = [] } of reports) {
    const lines = [
      ...problems.map((problem) => `  - ${problem}`),
      ...warnings.map((warning) => `  - warning: ${warning}`),
    ];
    const heading = problems.length === 0 ? `ok  ${file}` : file;
    io.out([heading, ...lines].join("\n"));
  }
  const failed = reports.filter((report) => report.problems.length > 0).length;
  io.out(
    failed === 0
      ? `${String(reports.length)} files checked.`
      : `${String(failed)} of ${String(reports.length)} files have problems.`,
  );
  return failed === 0 ? 0 : 1;
}

function argumentError(io: Output, message: string): number {
  return reportFailure(io, "invalid_input", io.json ? message : `${message}\n\n${USAGE}`);
}

/** The two operator commands take neither a workspace identity nor command input. */
async function runOperator(
  { action, values, positionals }: Arguments,
  io: Output,
): Promise<number> {
  if (values.as !== undefined || values["input-file"] !== undefined || positionals.length > 1) {
    const message =
      action === REVIEW
        ? "feedback-review takes only --days."
        : "validate takes neither --as nor JSON input.";
    return argumentError(io, message);
  }
  if (values.wait === true) {
    return argumentError(io, "--wait is only for commands that start a run.");
  }
  return action === REVIEW ? review(io, values.days) : validate(io);
}

async function runWithFile(file: string, call: Call, io: Output): Promise<number> {
  if (call.text !== undefined) {
    return argumentError(io, "Use inline JSON or --input-file, not both.");
  }
  let text;
  try {
    text = readFileSync(file === "-" ? 0 : file, "utf8");
  } catch (error) {
    return reportFailure(io, "invalid_input", `Couldn't read JSON input: ${messageOf(error)}`);
  }
  return run({ ...call, text }, io);
}

function checkWorkspaceFlags(
  name: string,
  values: Arguments["values"],
  io: Output,
): number | undefined {
  if (values.profile !== undefined || values["read-only"] === true) {
    return argumentError(io, "--profile and --read-only are only for mcp.");
  }
  if (values.out !== undefined && name !== "export.app") {
    return argumentError(io, "--out is only for export.app.");
  }
  const command = commandDefinition(name);
  if (values.wait === true && command !== undefined && command.starts !== "run") {
    return argumentError(
      io,
      `--wait is only for commands that start a run, such as load.start or draft.check. ${name} starts none.`,
    );
  }
  return undefined;
}

async function runWorkspace({ values, positionals }: Arguments, io: Output): Promise<number> {
  const [name, text] = positionals;
  if (name === undefined || positionals.length > 2 || values.as === undefined) {
    return argumentError(io, "Name a workspace command and --as <email>.");
  }
  const flagError = checkWorkspaceFlags(name, values, io);
  if (flagError !== undefined) {
    return flagError;
  }
  const call = { email: values.as, name, text, wait: values.wait === true, out: values.out };
  const file = values["input-file"];
  return file === undefined ? run(call, io) : runWithFile(file, call, io);
}

/** Runs the CLI on its arguments, and returns its exit code. */
export async function main(args: string[], io: Io): Promise<number> {
  let parsed;
  try {
    parsed = parse(args);
  } catch (error) {
    if (error instanceof TypeError) {
      return argumentError({ ...io, json: wantsJson(args) }, error.message);
    }
    throw error;
  }
  return dispatch(parsed, { ...io, json: parsed.values.json === true });
}

async function helpFor({ values, positionals }: Arguments, io: Output): Promise<number> {
  const [name, text] = positionals;
  const target = name === "help" ? text : name;
  if (
    values.days !== undefined ||
    values["input-file"] !== undefined ||
    positionals.length > (name === "help" ? 2 : 1)
  ) {
    return argumentError(io, "Help takes one namespace or command and no input.");
  }
  if (values.all === true && target !== undefined) {
    return argumentError(io, "Use --all without a namespace or command.");
  }
  return showHelp(io, target, values.all === true, values.as, {
    op: values.op,
    component: values.component,
    dataset: values.dataset,
    input: values.input,
    schema: values.schema,
  });
}

function showVersion({ values, positionals }: Arguments, io: Output): number {
  if (positionals.length > 0 || Object.keys(values).length > 1) {
    return argumentError(io, "Use --version on its own.");
  }
  io.out(version);
  return 0;
}

/** Runs what acts on a workspace, once the flags every action shares are checked. */
async function runAction(args: Arguments, io: Output): Promise<number> {
  const { action, values } = args;
  if (values.days !== undefined && action !== REVIEW) {
    return argumentError(io, "--days is only for feedback-review.");
  }
  if (action === "ask") {
    return runAsk(args, io);
  }
  if (action === "validate" || action === REVIEW) {
    return runOperator(args, io);
  }
  return runWorkspace(args, io);
}

async function dispatch(args: Arguments, io: Output): Promise<number> {
  const { action, values } = args;
  if (args.unsupportedJsonFlag) {
    return argumentError(io, "--json is only for running workspace commands.");
  }
  if (action === "version") {
    return showVersion(args, io);
  }
  if (action === "help") {
    return helpFor(args, io);
  }
  if (values.all === true) {
    return argumentError(io, "--all is only for help.");
  }
  if (action === "mcp") {
    return runMcp(args, io);
  }
  if (action !== "ask" && (values.conversation ?? values.attach) !== undefined) {
    return argumentError(io, "--conversation and --attach are only for ask.");
  }
  return runAction(args, io);
}
