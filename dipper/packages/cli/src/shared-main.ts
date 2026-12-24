// What the CLI does with its arguments wherever it runs, on a stack's own machine or installed on
// a person's computer: sign-ins, and choosing the Dipper a call goes to. The full CLI adds the way
// to run on this machine's stack (cli.ts).
import { version } from "@dipper/core";
import { parse, REVIEW, wantsJson, type Arguments, type HostAction } from "./arguments.ts";
import { argumentError, CallError, messageOf, reportFailure, type Io, type Output } from "./io.ts";
import { runHostAction } from "./remote/host-commands.ts";
import { runRemote } from "./remote/run-remote.ts";
import { settingsOf, targetOf, type Target } from "./remote/target.ts";
import { ASK, USAGE } from "./usage.ts";

/** Runs a call on this machine's own stack. */
type RunLocal = (args: Arguments, io: Output) => Promise<number>;

const HOST_ACTIONS = new Set<Arguments["action"]>(["login", "logout", "hosts", "status"]);

const isHostAction = (action: Arguments["action"]): action is HostAction =>
  HOST_ACTIONS.has(action);

function showVersion({ values, positionals }: Arguments, io: Output): number {
  if (positionals.length > 0 || Object.keys(values).length > 1) {
    return argumentError(io, "Use --version on its own.");
  }
  io.out(version);
  return 0;
}

/** What is wrong with a request for help, if anything. */
function helpProblem({ values, positionals }: Arguments): string | undefined {
  const [name] = positionals;
  const most = name === "help" ? 2 : 1;
  if (values["input-file"] !== undefined || positionals.length > most) {
    return "Help takes one namespace or command and no input.";
  }
  return values.all === true && positionals.length === most
    ? "Use --all without a namespace or command."
    : undefined;
}

const hasAskOptions = (values: Arguments["values"]) =>
  (values.conversation ?? values.attach) !== undefined;
const confirmsTool = (args: Arguments) =>
  args.action === "workspace" && args.positionals[0] === "mcp.call";

/** What is wrong with the options, whatever the call goes to. */
function optionProblem(args: Arguments): string | undefined {
  const { action, values } = args;
  if (values.confirm === true && !confirmsTool(args)) {
    return "--confirm is only for mcp.call.";
  }
  if (args.unsupportedJsonFlag) {
    return "--json is only for running workspace commands.";
  }
  if (action !== "ask" && hasAskOptions(values)) {
    return "--conversation and --attach are only for ask.";
  }
  if (values.days !== undefined && action !== REVIEW) {
    return "--days is only for feedback-review.";
  }
  if (action === "help") {
    return helpProblem(args);
  }
  return values.all === true ? "--all is only for help." : undefined;
}

async function chosenTarget(args: Arguments, io: Output): Promise<Target | { failed: number }> {
  if (args.action === "validate" || args.action === REVIEW) {
    return { kind: "local" };
  }
  try {
    return await targetOf(args, settingsOf(io));
  } catch (error) {
    const code = error instanceof CallError ? error.code : "not_set_up";
    return { failed: reportFailure(io, code, messageOf(error)) };
  }
}

const NO_STACK =
  "This is the CLI for a Dipper on another machine, so it takes no --as, --local, validate or feedback-review. Run dipper login <address>, then dipper <command>.";

/** The installed client, which has no stack to run on. */
async function withoutStack(target: Target, args: Arguments, io: Output): Promise<number> {
  if (args.action === "help" && target.kind === "none") {
    io.out(`${USAGE}\n\nRun dipper login <address> to see the commands you can use there.`);
    return Promise.resolve(0);
  }
  return Promise.resolve(
    target.kind === "none"
      ? reportFailure(
          io,
          "forbidden",
          "You aren't signed in to a Dipper. Run dipper login <address>, the address you open Dipper at.",
        )
      : reportFailure(io, "invalid_input", NO_STACK),
  );
}

async function dispatch(args: Arguments, io: Output, runLocal: RunLocal | undefined) {
  const problem = optionProblem(args);
  if (problem !== undefined) {
    return argumentError(io, problem);
  }
  if (args.action === "help" && args.positionals.includes("ask")) {
    io.out(ASK);
    return 0;
  }
  if (args.action === "version") {
    return showVersion(args, io);
  }
  if (isHostAction(args.action)) {
    return runHostAction(args.action, args, io);
  }
  const target = await chosenTarget(args, io);
  if ("failed" in target) {
    return target.failed;
  }
  if (target.kind === "remote") {
    return runRemote(target.host, args, io);
  }
  return runLocal === undefined ? withoutStack(target, args, io) : runLocal(args, io);
}

/** Runs the CLI on its arguments, and returns its exit code. */
export async function runShared(args: string[], io: Io, runLocal?: RunLocal): Promise<number> {
  let parsed;
  try {
    parsed = parse(args);
  } catch (error) {
    if (error instanceof TypeError) {
      return argumentError({ ...io, json: wantsJson(args) }, error.message);
    }
    throw error;
  }
  return dispatch(parsed, { ...io, json: parsed.values.json === true }, runLocal);
}
