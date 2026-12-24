// Runs a call on a Dipper on another machine: a command, its help, or `dipper mcp`.
import type { Arguments } from "../arguments.ts";
import { runCall } from "../execute.ts";
import { argumentError, complain, reportFailure, type Output } from "../io.ts";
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
  return args.action === "mcp" ? runMcpOn(host, args, io) : runCall(args, callerAt(host), io);
}
