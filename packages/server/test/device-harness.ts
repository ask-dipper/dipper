// `dipper login` for tests, through Better Auth's real routes: the CLI asks for a code, a person
// allows it in the browser, and the CLI trades it for the credential it sends from then on.
import { expect } from "bun:test";
import { DEVICE_CLIENT, deviceScope, type DeviceRequest } from "@dipper/core";
import type { Reply } from "./http-harness.ts";
import { field } from "./oauth-harness.ts";
import { call, type Site } from "./sign-in-harness.ts";

/** A CLI isn't a page, so it names no Origin and sends no cookie. */
const NOT_A_PAGE = { origin: "" };

/** Asks for a code, as `dipper login` does first. */
export async function askForCode(site: Site, body: object = {}): Promise<Reply> {
  const asked = { client_id: DEVICE_CLIENT, scope: deviceScope({ scope: "write" }), ...body };
  return call(site.port, "/api/auth/device/code", asked, NOT_A_PAGE);
}

/** Asks whether the person has answered, as the CLI does every few seconds. */
export async function collect(site: Site, deviceCode: string): Promise<Reply> {
  const body = {
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    device_code: deviceCode,
    client_id: DEVICE_CLIENT,
  };
  return call(site.port, "/api/auth/device/token", body, NOT_A_PAGE);
}

/** Opens the approval page's request as the person, which makes it theirs to answer. */
export async function openRequest(site: Site, userCode: string, cookie: string): Promise<Reply> {
  const path = `/api/auth/device?${new URLSearchParams({ user_code: userCode }).toString()}`;
  return call(site.port, path, undefined, { cookie });
}

/** A CLI's request, both of its codes. */
export async function codesFor(
  site: Site,
  request: DeviceRequest = { scope: "write", machine: "sams-laptop" },
): Promise<{ readonly device: string; readonly user: string }> {
  const asked = await askForCode(site, { scope: deviceScope(request) });
  expect(asked.status).toBe(200);
  const reply: unknown = JSON.parse(asked.body);
  return { device: field(reply, "device_code"), user: field(reply, "user_code") };
}

/** Answers a request on the approval page. */
export async function answerCode(
  site: Site,
  user: string,
  answer: "approve" | "deny",
  headers: Record<string, string>,
): Promise<Reply> {
  return call(site.port, `/api/auth/device/${answer}`, { userCode: user }, headers);
}

/** Signs a CLI in as whoever this browser session belongs to, and returns its credential. */
export async function loginCli(
  site: Site,
  cookie: string,
  request?: DeviceRequest,
): Promise<string> {
  const { device, user } = await codesFor(site, request);
  expect((await openRequest(site, user, cookie)).status).toBe(200);
  expect((await answerCode(site, user, "approve", { cookie })).status).toBe(200);
  const collected = await collect(site, device);
  expect(collected.status).toBe(200);
  expect(collected.headers["set-cookie"]).toBeUndefined();
  return field(JSON.parse(collected.body), "access_token");
}
