// dipper login, logout, hosts, and status: the Dippers this computer is signed in to.
import { setTimeout as delay } from "node:timers/promises";
import { hostname } from "node:os";
import {
  readHosts,
  removeHost,
  saveHost,
  useHost,
  version,
  type ClientSettings,
  type SavedHost,
  type SavedHosts,
} from "@dipper/core";
import type { Arguments, HostAction } from "../arguments.ts";
import {
  argumentError,
  CallError,
  messageOf,
  outputEnvelope,
  reportFailure,
  complain,
  type Output,
} from "../io.ts";
import type { Caller } from "../caller.ts";
import { originOf } from "./address.ts";
import { deviceLogin, grantedScope, type Granted } from "./device-login.ts";
import { ServerError } from "./errors.ts";
import { openPage } from "./open-page.ts";
import { serverCaller } from "./server.ts";
import { endSession, serverVersion, whoseIs } from "./session.ts";
import { addressOf, settingsOf, type RemoteHost, targetOf } from "./target.ts";

const NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

/** What the server's list of sign-ins shows for this one. Only characters a header may hold. */
const userAgent = (): string =>
  `dipper-cli/${version} (${hostname()
    .replaceAll(/[^\w.-]/g, "-")
    .slice(0, 60)})`;

function showApproval(settings: ClientSettings, io: Output) {
  return (page: string, code: string) => {
    io.err(
      `Approve this sign-in in your browser:\n  ${page}\nCheck that the page shows this code:\n  ${code}`,
    );
    if (settings.hasDisplay) {
      (io.openPage ?? openPage)(page, settings);
    }
  };
}

/** Whose sign-in it is. A connection that breaks here loses the name and keeps the sign-in. */
async function emailAt(caller: Caller, io: Output): Promise<string | undefined> {
  try {
    return (await whoseIs(caller))?.email;
  } catch (error) {
    if (!(error instanceof ServerError) || !error.passing) {
      throw error;
    }
    complain(io, `you are signed in, but Dipper didn't say as whom: ${error.message}`);
    return undefined;
  }
}

/** Ends a sign-in the CLI doesn't keep, so it doesn't live on at the server with nobody to end it. */
async function endUnkept(url: string, token: string, io: Output): Promise<void> {
  const why = await endSession(url, token).then(
    (ended) => (ended ? undefined : "the server didn't confirm that it ended"),
    messageOf,
  );
  if (why !== undefined) {
    complain(
      io,
      `couldn't end a sign-in at ${url} that this computer doesn't keep: ${why}. End it from your sign-ins in Dipper.`,
    );
  }
}

/** A sign-in with the short name and the email it has, if any. */
const named = (
  host: Omit<SavedHost, "name" | "email">,
  name: string | undefined,
  email: string | undefined,
): SavedHost => ({
  ...host,
  ...(name === undefined ? {} : { name }),
  ...(email === undefined ? {} : { email }),
});

/** Checks a new sign-in and saves it, or ends it when it can't be kept. */
async function keep(
  { url, name, asked }: { url: string; name: string | undefined; asked: SavedHost["scope"] },
  { token, said }: Granted,
  io: Output,
): Promise<SavedHost> {
  try {
    const scope = grantedScope(asked, said);
    const email = await emailAt(callerAt({ url, credential: token, via: "signin" }), io);
    const host = named({ url, token, scope, signedInAt: new Date().toISOString() }, name, email);
    await saveHost(settingsOf(io).configDir, host);
    return host;
  } catch (error) {
    await endUnkept(url, token, io);
    throw error;
  }
}

async function login({ values, positionals }: Arguments, io: Output): Promise<number> {
  const [, typed] = positionals;
  if (typed === undefined || positionals.length > 2) {
    return argumentError(io, "Name the Dipper to sign in to: dipper login <address>.");
  }
  if (values.name !== undefined && !NAME.test(values.name)) {
    return argumentError(io, "--name takes up to 40 letters, digits, hyphens and underscores.");
  }
  const settings = settingsOf(io);
  const url = originOf(typed);
  const before = (await readHosts(settings.configDir)).hosts.find((host) => host.url === url);
  const scope = values["read-only"] === true ? "read" : "write";
  const granted = await deviceLogin(
    url,
    { scope, machine: hostname() },
    {
      pause: io.pause ?? delay,
      now: Date.now,
      show: showApproval(settings, io),
      userAgent: userAgent(),
    },
  );
  const host = await keep({ url, name: values.name ?? before?.name, asked: scope }, granted, io);
  if (before !== undefined) {
    await endUnkept(url, before.token, io);
  }
  return outputEnvelope(io, { ok: true, result: { ...shown(host), current: true } });
}

/** A saved sign-in without its credential. */
const shown = ({ url, name, email, scope, signedInAt }: SavedHost) => ({
  url,
  ...(name === undefined ? {} : { name }),
  ...(email === undefined ? {} : { email }),
  scope,
  signedInAt,
});

function savedAt(saved: SavedHosts, typed: string | undefined): SavedHost {
  const url = typed === undefined ? saved.current : addressOf(saved, typed);
  const found = saved.hosts.find((host) => host.url === url);
  if (found === undefined) {
    throw new CallError(
      "not_found",
      url === undefined ? "You aren't signed in to a Dipper." : `You aren't signed in to ${url}.`,
    );
  }
  return found;
}

async function logout({ values, positionals }: Arguments, io: Output): Promise<number> {
  if (positionals.length + (values.host === undefined ? 0 : 1) > 2) {
    return argumentError(io, "dipper logout takes one address or name.");
  }
  const { configDir, host } = settingsOf(io);
  const { url, token } = savedAt(await readHosts(configDir), positionals[1] ?? values.host ?? host);
  let ended = false;
  try {
    ended = await endSession(url, token);
  } catch (error) {
    if (!(error instanceof ServerError)) {
      throw error;
    }
    complain(io, error.message);
  }
  await removeHost(configDir, url);
  if (!ended) {
    complain(
      io,
      `this computer forgot its sign-in to ${url}, but the server didn't confirm that it ended. End it from your sign-ins in Dipper.`,
    );
  }
  return outputEnvelope(io, { ok: true, result: { url, signedOut: true, endedOnServer: ended } });
}

async function hosts({ positionals }: Arguments, io: Output): Promise<number> {
  const [, verb = "list", typed] = positionals;
  const { configDir } = settingsOf(io);
  if (verb === "use" && typed !== undefined && positionals.length === 3) {
    await useHost(configDir, savedAt(await readHosts(configDir), typed).url);
  } else if (verb !== "list" || positionals.length > 2) {
    return argumentError(io, "Use dipper hosts list, or dipper hosts use <address or name>.");
  }
  const saved = await readHosts(configDir);
  const list = saved.hosts.map((host) => ({ ...shown(host), current: host.url === saved.current }));
  return outputEnvelope(io, { ok: true, result: { hosts: list } });
}

/** Commands on the host, with a hint that says how to sign in there again. */
export const callerAt = ({ url, credential, via }: RemoteHost): Caller =>
  serverCaller({
    url,
    credential: () => credential,
    signInHint:
      via === "token"
        ? `${url} doesn't accept the token in DIPPER_TOKEN. It may have expired or been revoked.`
        : `Your sign-in to ${url} has ended. Run dipper login ${url}.`,
  });

/** Whether the server accepts the credential, and its release beside this CLI's. */
async function status(args: Arguments, io: Output): Promise<number> {
  if (args.positionals.length > 1) {
    return argumentError(io, "dipper status takes only --host.");
  }
  const target = await targetOf(args, settingsOf(io));
  if (target.kind !== "remote") {
    throw new CallError(
      "forbidden",
      "You aren't signed in to a Dipper. Run dipper login <address>.",
    );
  }
  const { host } = target;
  const server = await serverVersion(host.url);
  // Any read proves the credential, and every server has this one.
  const caller = callerAt(host);
  const answer = await caller.call("command.list", {});
  if (!answer.ok) {
    return outputEnvelope(io, answer);
  }
  const whose = await whoseIs(caller);
  const email = whose?.email ?? host.email;
  return outputEnvelope(io, {
    ok: true,
    result: {
      url: host.url,
      via: host.via,
      ...(email === undefined ? {} : { email }),
      scope: await scopeOf(host, whose?.connection, io),
      ...(server === undefined ? {} : { serverVersion: server }),
      cliVersion: version,
    },
  });
}

/** Whether the credential only reads: as the server says, or on an older one as it was at sign-in. */
async function scopeOf(
  { url, via }: RemoteHost,
  said: { readonly write: boolean } | undefined,
  io: Output,
): Promise<"read" | "write"> {
  if (said !== undefined) {
    return said.write ? "write" : "read";
  }
  const { hosts: saved } = await readHosts(settingsOf(io).configDir);
  return via === "token" ? "read" : (saved.find((each) => each.url === url)?.scope ?? "read");
}

const RUN: Readonly<Record<HostAction, (args: Arguments, io: Output) => Promise<number>>> = {
  login,
  logout,
  hosts,
  status,
};

/** Runs one of them, and prints an envelope that never holds a credential. */
export async function runHostAction(
  action: HostAction,
  args: Arguments,
  io: Output,
): Promise<number> {
  try {
    return await RUN[action](args, io);
  } catch (error) {
    if (error instanceof CallError) {
      return reportFailure(io, error.code, error.message);
    }
    return reportFailure(io, "not_set_up", messageOf(error));
  }
}
