// Signs in with a device code (RFC 8628) through Better Auth's device authorization: the CLI asks
// for a code, the person approves it in a browser where they are signed in, and the CLI polls until
// it is given a credential.
import { DEVICE_CLIENT } from "@dipper/core";
import {
  DeviceCode,
  DeviceError,
  DeviceToken,
  deviceScope,
  fits,
  readDeviceScope,
  type DeviceRequest,
} from "@dipper/core/browser";
import { CallError } from "../io.ts";
import { ServerError } from "./errors.ts";
import { jsonOf, send, type HttpReply } from "./http.ts";

const GRANT = "urn:ietf:params:oauth:grant-type:device_code";

/** RFC 8628's pace when the server names none, and how much slower to go each time it asks. */
const DEFAULT_INTERVAL_S = 5;
const SLOWER_S = 5;

type Scope = DeviceRequest["scope"];

export interface Granted {
  readonly token: string;
  /** What the server says it may do, for grantedScope to check. */
  readonly said: string | undefined;
}

export interface LoginSteps {
  readonly pause: (ms: number) => Promise<void>;
  readonly now: () => number;
  /** Shows the person where to approve, and the code the page must show. */
  readonly show: (page: string, code: string) => void;
  /** What names this sign-in in the person's list, such as dipper-cli/8.1.0 (sams-laptop). */
  readonly userAgent: string;
}

async function post(
  origin: string,
  path: string,
  body: Record<string, string>,
  userAgent: string,
): Promise<{ readonly reply: HttpReply; readonly value: unknown }> {
  const url = new URL(path, origin);
  const headers = { "content-type": "application/json", "user-agent": userAgent };
  const reply = await send(url, { method: "POST", headers, body: JSON.stringify(body) });
  return { reply, value: await jsonOf(url, reply) };
}

function noDeviceLogin(origin: string, { status }: HttpReply, value: unknown): CallError {
  if (status === 404) {
    return new CallError(
      "not_set_up",
      `${origin} has no sign-in for the CLI. It may run an older Dipper, or none. If you can make a personal token there, set DIPPER_TOKEN to it.`,
    );
  }
  const said = fits(DeviceError, value) ? value.error_description : undefined;
  return new CallError(
    "upstream",
    `${origin} wouldn't start a sign-in: ${said ?? `it answered ${String(status)}`}.`,
  );
}

/** The page to approve on. One on another site could be asking for something else. */
function approvalPage(origin: string, code: DeviceCode): string {
  const page = URL.parse(code.verification_uri_complete ?? code.verification_uri, origin);
  if (page?.origin !== origin) {
    throw new CallError(
      "upstream",
      `${origin} sent the CLI to approve at ${page?.origin ?? "an address it can't read"}, so it stopped. Sign in with the address you open Dipper at.`,
    );
  }
  return page.href;
}

/** What a poll means: a credential, how many seconds to add to the pace, or an error to throw. */
function pollResult(
  origin: string,
  { reply, value }: Awaited<ReturnType<typeof post>>,
):
  | { readonly granted: { token: string; scope?: string | undefined } }
  | { readonly slower: number } {
  if (reply.status === 200 && fits(DeviceToken, value)) {
    return { granted: { token: value.access_token, scope: value.scope } };
  }
  const error = fits(DeviceError, value) ? value.error : undefined;
  if (error === "authorization_pending") {
    return { slower: 0 };
  }
  if (error === "slow_down" || reply.status === 429 || reply.status >= 500) {
    return { slower: SLOWER_S };
  }
  if (error === "access_denied") {
    throw new CallError("forbidden", "The sign-in was denied in the browser.");
  }
  if (error === "expired_token") {
    throw expired(origin);
  }
  throw new CallError("upstream", `${origin} ended the sign-in. Run dipper login again.`);
}

const expired = (origin: string): CallError =>
  new CallError(
    "forbidden",
    `The code expired before it was approved. Run dipper login ${origin} again.`,
  );

/** What the server says the sign-in may do: at most what was asked. A server that says nothing gave that. */
export function grantedScope(asked: Scope, said: string | undefined): Scope {
  const given = said === undefined || said === "" ? asked : readDeviceScope(said)?.scope;
  if (given === undefined) {
    throw new CallError(
      "upstream",
      "The server didn't say what this sign-in may do, so the CLI didn't keep it.",
    );
  }
  if (asked === "read" && given === "write") {
    throw new CallError(
      "upstream",
      "The server gave a sign-in that can make changes, not the read-only one asked for, so the CLI didn't keep it.",
    );
  }
  return given;
}

/** Signs in, and gives the credential. Throws a CallError when it is denied or expires. */
export async function deviceLogin(
  origin: string,
  request: DeviceRequest,
  { pause, now, show, userAgent }: LoginSteps,
): Promise<Granted> {
  const asked = { client_id: DEVICE_CLIENT, scope: deviceScope(request) };
  const started = await post(origin, "/api/auth/device/code", asked, userAgent);
  const code = started.value;
  if (started.reply.status !== 200 || !fits(DeviceCode, code)) {
    throw noDeviceLogin(origin, started.reply, code);
  }
  show(approvalPage(origin, code), code.user_code);
  const ends = now() + code.expires_in * 1000;
  let interval = code.interval ?? DEFAULT_INTERVAL_S;
  const poll = { grant_type: GRANT, device_code: code.device_code, client_id: DEVICE_CLIENT };
  while (now() < ends) {
    await pause(interval * 1000);
    try {
      const found = pollResult(
        origin,
        await post(origin, "/api/auth/device/token", poll, userAgent),
      );
      if ("granted" in found) {
        const { token, scope: said } = found.granted;
        return { token, said };
      }
      interval += found.slower;
    } catch (error) {
      // A laptop that slept or changed networks carries on while the code lasts.
      if (!(error instanceof ServerError) || !error.passing) {
        throw error;
      }
      interval += SLOWER_S;
    }
  }
  throw expired(origin);
}
