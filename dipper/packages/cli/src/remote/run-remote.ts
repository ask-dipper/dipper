// Runs a call on a Dipper on another machine: a command, its help, or `dipper mcp`.
import { RemoteCommand } from "@dipper/core/browser";
import { readOf } from "../caller.ts";
import type { Arguments } from "../arguments.ts";
import { runCall } from "../execute.ts";
import { argumentError, CallError, complain, reportFailure, type Output } from "../io.ts";
import { callerAt } from "./host-commands.ts";
import { remoteHelp } from "./help.ts";
import { bridgeMcp } from "./mcp.ts";
import type { RemoteHost } from "./target.ts";

async function runMcpOn(host: RemoteHost, { values, positionals }: Arguments, io: Output) {
  if (values.profile !== undefined || values["read-only"] === true) {
    return argumentError(
      io,
      "On another Dipper, dipper mcp has what your sign-in allows. For one that only reads, sign in with dipper login --read-only.",
    );
  }
  if (positionals.length > 1 || values.wait === true || values.json === true) {
    io.err("dipper: dipper mcp takes only --host.");
    return 1;
  }
  if (io.streams === undefined) {
    return reportFailure(io, "not_set_up", "dipper mcp needs stdin and stdout.");
  }
  complain(io, `MCP is connected to ${host.url}.`);
  const { credential, url } = host;
  await bridgeMcp({
    ...io.streams,
    server: {
      url,
      credential: () => credential,
      signInHint: `Your sign-in to ${url} has ended or can't be used here. Run dipper login ${url}.`,
    },
    say: (text) => {
      complain(io, text);
    },
  });
  return 0;
}

export async function runRemote(host: RemoteHost, args: Arguments, io: Output): Promise<number> {
  if (args.action === "help") {
    return remoteHelp(args, { caller: callerAt(host), url: host.url }, io);
  }
  if (args.action === "mcp") {
    return runMcpOn(host, args, io);
  }
  const caller = callerAt(host);
  if (args.action === "workspace" && args.values.wait === true) {
    const [name] = args.positionals;
    try {
      const command = await readOf(caller, "command.describe", { name }, RemoteCommand);
      if (command.name !== name || command.starts !== "run") {
        return argumentError(
          io,
          `--wait is only for commands that start a run. ${command.name} starts none.`,
        );
      }
    } catch (error) {
      if (error instanceof CallError) {
        return reportFailure(io, error.code, error.message);
      }
      throw error;
    }
  }
  // Pin advice printed by ask to this origin even when the person chose it by default or alias.
  return runCall({ ...args, values: { ...args.values, host: host.url } }, caller, io);
}
