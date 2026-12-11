// The dipper command, apart from the process it runs in: a thin adapter that runs commands from @dipper/core and prints the envelope.
// Away from a stack it has no database, so its calls aren't recorded as usage events and it keeps
// no pins. With the stack's database set (DIPPER_AUTH_DATABASE_URL, with the other sign-in
// settings), each call is recorded there, as on the web server. `validate` and `feedback-review`
// aren't commands a client's person runs, so neither is recorded. main.ts runs it on the process's
// arguments; tests call it here, since starting a process for each test is slow.
import { readFileSync } from "node:fs";
import type { Readable, Writable } from "node:stream";
import { parseArgs } from "node:util";
import {
  commands,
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
  type Config,
  type Context,
  type Envelope,
  type McpProfile,
  type OpenStores,
} from "@dipper/core";
import { localMcp } from "@dipper/mcp-server";
import { writeExportFile } from "./export-out.ts";
import { help, USAGE } from "./help.ts";
import { allSucceeded, pauseFor, waitOnRuns } from "./wait.ts";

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
      const context = await contextFor(readConfig(io.env), email, { name: "cli" });
      scoped = commandsFor(context);
    }
  } catch (error) {
    io.err(`dipper: ${messageOf(error)}`);
    return 1;
  }
  const result = help(target, all, scoped, editHelp);
  if ("error" in result) {
    io.err(`dipper: ${result.error}`);
    return 1;
  }
  io.out(result.text);
  return 0;
}

function parseInput(
  text: string | undefined,
  json: boolean,
): { ok: true; input: unknown } | Envelope {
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

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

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
  io.err(`dipper: ${message}`);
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
  call: { readonly input: unknown; readonly envelope: Envelope },
  context: Context,
  io: Output,
): Promise<number> {
  const { envelope } = call;
  if (!envelope.ok) {
    return outputEnvelope(io, envelope);
  }
  const say = (text: string) => {
    io.err(`dipper: ${text}`);
  };
  try {
    const runs = await waitOnRuns({ input: call.input, result: envelope.result }, context, {
      pause: io.pause ?? pauseFor,
      say,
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
  if (!("input" in parsed)) {
    return outputEnvelope(io, parsed);
  }
  let context;
  let stores;
  try {
    const config = readConfig(io.env);
    stores = await openStores(config, io);
    const report = (error: unknown) => {
      io.err(`dipper: ${messageOf(error)}`);
    };
    context = await contextFor(config, email, { name: "cli" }, { report, stores });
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
    if (out !== undefined) {
      if (!envelope.ok) {
        return outputEnvelope(io, envelope);
      }
      const saved = writeExportFile(out, envelope);
      if (!saved.ok) {
        return reportFailure(io, "invalid_input", saved.message);
      }
      return outputEnvelope(io, { ok: true, result: saved.written });
    }
    return wait
      ? await waitAndOutput({ input: parsed.input, envelope }, context, io)
      : outputEnvelope(io, envelope);
  } catch (error) {
    if (!io.json) {
      throw error;
    }
    io.err(`dipper: ${messageOf(error)}`);
    return reportFailure(
      io,
      "upstream",
      "The command ended unexpectedly. A change may already have taken effect.",
    );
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
    io.err(`dipper: ${MCP_USAGE}`);
    return 1;
  }
  const { email, profile, scope } = connection;
  const say = (error: unknown) => {
    io.err(`dipper: ${messageOf(error)}`);
  };
  let stores;
  try {
    const config = readConfig(io.env);
    await contextFor(config, email, { name: "mcp", scope, profile });
    stores = await openStores(config, io);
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
      io.err(`dipper: ${messageOf(error)}`);
    });
    const since = reviewSince(count, new Date());
    io.out(reviewText(await stores.feedback.review(since), since));
    return 0;
  } catch (error) {
    io.err(`dipper: ${messageOf(error)}`);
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
    io.err(`dipper: ${messageOf(error)}`);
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

const REVIEW = "feedback-review";

function argumentError(io: Output, message: string): number {
  return reportFailure(io, "invalid_input", io.json ? message : `${message}\n\n${USAGE}`);
}

async function runReview({ values, positionals }: Arguments, io: Output): Promise<number> {
  if (values.as !== undefined || values["input-file"] !== undefined || positionals.length > 1) {
    return argumentError(io, "feedback-review takes only --days.");
  }
  if (values.wait === true) {
    return argumentError(io, "--wait is only for commands that start a run.");
  }
  return review(io, values.days);
}

async function runValidation({ values, positionals }: Arguments, io: Output): Promise<number> {
  if (values.as !== undefined || values["input-file"] !== undefined || positionals.length > 1) {
    return argumentError(io, "validate takes neither --as nor JSON input.");
  }
  if (values.wait === true) {
    return argumentError(io, "--wait is only for commands that start a run.");
  }
  return validate(io);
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
  if (
    values.wait === true &&
    commands.some((command) => command.name === name && command.starts !== "run")
  ) {
    return argumentError(
      io,
      `--wait is only for commands that start a run, such as load.start or draft.check. ${name} starts none.`,
    );
  }
  return undefined;
}

async function runWorkspace(args: Arguments, io: Output): Promise<number> {
  const { values, positionals } = args;
  if (values.days !== undefined) {
    return argumentError(io, "--days is only for feedback-review.");
  }
  const [name, text] = positionals;
  if (name === "validate") {
    return runValidation(args, io);
  }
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

function parse(args: string[]) {
  return parseArgs({
    args,
    allowPositionals: true,
    options: {
      all: { type: "boolean" },
      as: { type: "string" },
      component: { type: "string" },
      dataset: { type: "string" },
      days: { type: "string" },
      help: { type: "boolean", short: "h" },
      input: { type: "string" },
      "input-file": { type: "string" },
      json: { type: "boolean" },
      op: { type: "string" },
      out: { type: "string" },
      profile: { type: "string" },
      "read-only": { type: "boolean" },
      schema: { type: "boolean" },
      version: { type: "boolean" },
      wait: { type: "boolean" },
    },
  });
}

type Arguments = ReturnType<typeof parse>;

/** Report parse errors and anonymous help before the local stack launcher reads its settings. */
export function needsStack(args: string[]): boolean {
  try {
    const parsed = parse(args);
    const {
      values,
      positionals: [name],
    } = parsed;
    if (values.version === true || (values.json === true && isSpecial(parsed))) {
      return false;
    }
    if (name === "help" || values.help === true) {
      return values.as !== undefined;
    }
    return name !== undefined;
  } catch (error) {
    if (error instanceof TypeError) {
      return false;
    }
    throw error;
  }
}

/** Whether --json is present, even if the arguments otherwise don't parse. */
export function wantsJson(args: string[]): boolean {
  const end = args.indexOf("--");
  return args.slice(0, end === -1 ? args.length : end).includes("--json");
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
  if (args.length === 0) {
    return showHelp(io, undefined, false);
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

function isSpecial({ values, positionals: [name = ""] }: Arguments): boolean {
  return (
    values.help === true ||
    values.version === true ||
    name === "help" ||
    name === "validate" ||
    name === REVIEW
  );
}

function showVersion({ values, positionals }: Arguments, io: Output): number {
  if (positionals.length > 0 || Object.keys(values).length > 1) {
    return argumentError(io, "Use --version on its own.");
  }
  io.out(version);
  return 0;
}

async function dispatch(args: Arguments, io: Output): Promise<number> {
  if (io.json && isSpecial(args)) {
    return argumentError(io, "--json is only for running workspace commands.");
  }
  const {
    values,
    positionals: [name = ""],
  } = args;
  if (values.version === true) {
    return showVersion(args, io);
  }
  if (name === "help" || values.help === true) {
    return helpFor(args, io);
  }
  if (values.all === true) {
    return argumentError(io, "--all is only for help.");
  }
  if (name === REVIEW) {
    return runReview(args, io);
  }
  return name === "mcp" ? runMcp(args, io) : runWorkspace(args, io);
}
