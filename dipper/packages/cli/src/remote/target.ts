// Which Dipper a call goes to (concept/commands.md#the-cli): the one --host or DIPPER_HOST_URL
// names, this machine's own stack with --as or --local, or else the one last signed in to.
import { clientSettings, readHosts, type ClientSettings, type SavedHosts } from "@dipper/core";
import type { Arguments } from "../arguments.ts";
import { CallError, type Io } from "../io.ts";
import { originOf } from "./address.ts";

/** A Dipper on the network, and the credential the CLI sends it. */
export interface RemoteHost {
  readonly url: string;
  readonly credential: string;
  /** "token" for DIPPER_TOKEN, a personal token, which only reads. */
  readonly via: "signin" | "token";
  readonly email?: string | undefined;
}

export type Target =
  | { readonly kind: "local" }
  | { readonly kind: "remote"; readonly host: RemoteHost }
  /** Nothing says where to go. */
  | { readonly kind: "none" };

export const settingsOf = (io: Io): ClientSettings =>
  io.env === undefined ? clientSettings() : clientSettings(io.env);

/** The saved address with this name, or the address typed. */
export function addressOf(saved: SavedHosts, typed: string): string {
  return saved.hosts.find(({ name }) => name === typed)?.url ?? originOf(typed);
}

/** DIPPER_TOKEN, unless DIPPER_HOST_URL says it belongs to another Dipper than this one. */
function tokenFor(url: string, saved: SavedHosts, { host, token }: ClientSettings) {
  return host === undefined || addressOf(saved, host) === url ? token : undefined;
}

function hostAt(url: string, saved: SavedHosts, token: string | undefined): RemoteHost {
  if (token !== undefined) {
    // A header can't hold it. Node's own error for one names no setting.
    if (!/^[\x21-\x7e]+$/.test(token)) {
      throw new CallError(
        "invalid_input",
        "DIPPER_TOKEN holds a space or a line break, or a character no token has. Set it to the token alone.",
      );
    }
    return { url, credential: token, via: "token" };
  }
  const found = saved.hosts.find((host) => host.url === url);
  if (found === undefined) {
    throw new CallError(
      "forbidden",
      `You aren't signed in to ${url}. Run dipper login ${url}, or set DIPPER_TOKEN to a personal token.`,
    );
  }
  return { url, credential: found.token, via: "signin", email: found.email };
}

function refuseMixed({ values }: Arguments, named: string | undefined): void {
  if (values.local === true && values.host !== undefined) {
    throw new CallError("invalid_input", "Use --local or --host, not both.");
  }
  if (values.as !== undefined && values.local !== true && named !== undefined) {
    throw new CallError(
      "invalid_input",
      "--as is only for this machine's own stack. On another Dipper, your sign-in says who you are. Leave out --as, or leave out --host and unset DIPPER_HOST_URL.",
    );
  }
}

/** Where the arguments and settings send this call. Throws a CallError when they conflict. */
export async function targetOf(args: Arguments, settings: ClientSettings): Promise<Target> {
  const { values } = args;
  const named = values.host ?? settings.host;
  refuseMixed(args, named);
  if (values.local === true || values.as !== undefined) {
    return { kind: "local" };
  }
  const saved = await readHosts(settings.configDir);
  const url = named === undefined ? saved.current : addressOf(saved, named);
  if (url !== undefined) {
    return { kind: "remote", host: hostAt(url, saved, tokenFor(url, saved, settings)) };
  }
  if (saved.hosts.length > 0) {
    throw new CallError(
      "invalid_input",
      `Say which Dipper to use: dipper hosts use <address>. You are signed in to ${saved.hosts.map((host) => host.url).join(", ")}.`,
    );
  }
  return { kind: "none" };
}
