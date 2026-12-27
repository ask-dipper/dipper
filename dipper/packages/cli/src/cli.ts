// The dipper command, apart from the process it runs in: it sends each command to a Dipper and
// prints the envelope. A command goes to a hosted Dipper the person signed in to (remote/), or with
// --as to this machine's own stack (local.ts). `validate` and `feedback-review` aren't commands a
// client's person runs, so neither is recorded. main.ts runs it on the process's arguments; tests
// call it here, since starting a process for each test is slow. The client people install on their
// own computers starts at remote-main.ts instead, without the command registry.
import {
  commandDefinition,
  commandsFor,
  contextFor,
  postgresStores,
  readConfig,
  reviewSince,
  reviewText,
  validateRepo,
  type AppEditHelpQuery,
  type McpProfile,
} from "@dipper/core";
import { REVIEW, type Arguments } from "./arguments.ts";
import { runCall } from "./execute.ts";
import { help } from "./help.ts";
import { argumentError, CallError, complain, reportFailure, type Io, type Output } from "./io.ts";
import { localCaller, localConfig, openStores, operationsOf } from "./local.ts";
import { runShared } from "./shared-main.ts";
import { host, type HostIo } from "./host.ts";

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
      const { config } = await localConfig(io);
      const surface = { name: "cli", via: "process", scope: "write" } as const;
      const context = await contextFor(config, email, surface);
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
    const { config } = await localConfig(io);
    await contextFor(config, email, { name: "mcp", scope, profile });
    stores = await openStores(config, io);
    const { localMcp } = await import("@dipper/mcp-server");
    const mcp = localMcp(config, connection, {
      ...io.streams,
      stores,
      operations: operationsOf(config, stores, say),
      report: say,
      logError: say,
    });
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
 * problem. Warnings alone pass, but the last line says so when one of them stops every query.
 */
async function validate(io: Io): Promise<number> {
  let reports;
  try {
    reports = await validateRepo(readConfig(io.env));
  } catch (error) {
    complain(io, error);
    return 1;
  }
  for (const { file, problems, warnings = [], stopsCube } of reports) {
    const lines = [
      ...problems.map((problem) => `  - ${problem}`),
      ...warnings.map((warning) => `  - ${stopsCube === true ? "WARNING" : "warning"}: ${warning}`),
    ];
    const heading = problems.length === 0 && stopsCube !== true ? `ok  ${file}` : file;
    io.out([heading, ...lines].join("\n"));
  }
  const failed = reports.filter((report) => report.problems.length > 0).length;
  const stopping = reports.flatMap(({ file, stopsCube }) => (stopsCube === true ? [file] : []));
  const checked =
    failed === 0
      ? `${String(reports.length)} files checked.`
      : `${String(failed)} of ${String(reports.length)} files have problems.`;
  io.out(
    stopping.length === 0
      ? checked
      : `${checked} WARNING: Cube can't answer any query until you fix ${stopping.join(", ")}.`,
  );
  return failed === 0 ? 0 : 1;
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

/** Runs a command on this machine's stack. */
async function runWorkspace(args: Arguments, io: Output): Promise<number> {
  const { values, positionals } = args;
  const [name] = positionals;
  if (name === undefined || values.as === undefined) {
    return argumentError(
      io,
      "Name a workspace command and --as <email>, or run dipper login <address> to use a Dipper on another machine.",
    );
  }
  const command = commandDefinition(name);
  if (values.wait === true && command !== undefined && command.starts !== "run") {
    return argumentError(
      io,
      `--wait is only for commands that start a run, such as load.start or draft.check. ${name} starts none.`,
    );
  }
  let caller;
  try {
    caller = await localCaller(values.as, { inProcess: values.local === true }, io);
  } catch (error) {
    if (error instanceof CallError) {
      return reportFailure(io, error.code, error.message);
    }
    throw error;
  }
  try {
    return await runCall(args, caller, io);
  } finally {
    await caller.close();
  }
}

async function helpFor({ values, positionals }: Arguments, io: Output): Promise<number> {
  const [name, text] = positionals;
  const target = name === "help" ? text : name;
  return showHelp(io, target, values.all === true, values.as, {
    op: values.op,
    component: values.component,
    dataset: values.dataset,
    input: values.input,
    schema: values.schema,
  });
}

/** Runs a call on this machine's own stack. */
async function runLocal(args: Arguments, io: Output): Promise<number> {
  const { action } = args;
  if (action === "help") {
    return helpFor(args, io);
  }
  if (action === "mcp") {
    return runMcp(args, io);
  }
  return action === "validate" || action === REVIEW
    ? runOperator(args, io)
    : runWorkspace(args, io);
}

/** Runs the CLI on its arguments, and returns its exit code. */
export async function main(args: string[], io: Io & HostIo): Promise<number> {
  if (args[0] === "host") {
    return host(args.slice(1), io);
  }
  return runShared(args, io, runLocal);
}
