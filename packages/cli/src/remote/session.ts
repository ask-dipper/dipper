// A saved sign-in as the server sees it: whose it is, and ending it.
import { fits, SignedInAs } from "@dipper/core/browser";
import { ServerError } from "./errors.ts";
import { jsonOf, send, textOf } from "./http.ts";

const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

/** Whose sign-in it is, or undefined when the server no longer knows it. */
export async function emailOf(origin: string, token: string): Promise<string | undefined> {
  const url = new URL("/api/auth/get-session", origin);
  const reply = await send(url, { method: "GET", headers: bearer(token) });
  const value = await jsonOf(url, reply);
  if (reply.status >= 500 || reply.status === 404) {
    throw new ServerError("unexpected", `${origin} answered ${String(reply.status)}.`);
  }
  return fits(SignedInAs, value) ? value.user.email : undefined;
}

/** Ends the sign-in on the server. Says whether the server answered that it did. */
export async function endSession(origin: string, token: string): Promise<boolean> {
  const url = new URL("/api/auth/sign-out", origin);
  // Better Auth takes a sign-out with no cookie only from its own site.
  const headers = { ...bearer(token), "content-type": "application/json", origin };
  const reply = await send(url, { method: "POST", headers, body: "{}" });
  await textOf(url, reply);
  return reply.status === 200;
}

/** The release the server runs, or undefined when it doesn't say. */
export async function serverVersion(origin: string): Promise<string | undefined> {
  const url = new URL("/version", origin);
  const reply = await send(url, { method: "GET" });
  const text = (await textOf(url, reply)).trim();
  return reply.status === 200 && /^[\w.-]{1,40}$/.test(text) ? text : undefined;
}
