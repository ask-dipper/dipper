import { rejects } from "node:assert/strict";
import { expect, test } from "bun:test";
import { supportTarget, verifySupport, sessionGuard } from "./site.ts";

const host = "https://acme.example.org";
const person = "support@dipper.dev";
const identity = {
  signedIn: true,
  picked: false,
  current: person,
  admin: false,
  support: true,
  role: "developer",
};
const target = { origin: host, email: person };

test("pins a single HTTPS workspace and expected email, never a picker or login link", () => {
  expect(supportTarget(`${host}/`, person.toUpperCase())).toEqual(target);
  for (const input of [
    "http://acme.example.org",
    `${host}/other`,
    `${host}?as=someone`,
    `${host}#key`,
    "https://person:pass@acme.example.org",
    "file:///tmp/test",
    "",
  ]) {
    expect(() => supportTarget(input, person)).toThrow();
  }
  expect(() => supportTarget(host, "someone")).toThrow();
});

test("requires the real developer support session and never accepts picked or rendered users", () => {
  expect(verifySupport(identity, person)).toBe(true);
  for (const facts of [
    { current: "staff@acme.com" },
    { picked: true },
    { signedIn: false },
    { role: "viewer" },
    { support: false },
    { current: null },
    { support: undefined },
  ]) {
    expect(verifySupport({ ...identity, ...facts }, person)).toBe(false);
  }
  expect(verifySupport(undefined, person)).toBe(false);
});

test("an existing developer admin can use their own Mac without adding a support flag", () => {
  const existing = { ...identity, support: false, admin: true };
  expect(verifySupport(existing, person)).toBe(true);
  expect(verifySupport({ ...existing, role: "editor" }, person)).toBe(false);
  expect(verifySupport({ ...existing, current: "another@acme.com" }, person)).toBe(false);
});

test("allows initial sign-in, then permanently closes this chat on account change", async () => {
  let session: unknown = {};
  let ended = 0;
  const check = sessionGuard(
    target,
    async () => Promise.resolve(session),
    () => {
      ended++;
    },
  );
  await rejects(check(), /Sign in|ended/);
  expect(ended).toBe(0);
  session = identity;
  await check();
  session = { ...identity, current: "other@acme.com" };
  await rejects(check(), /Sign in|ended/);
  session = identity;
  await rejects(check(), /Sign in|ended/);
  expect(ended).toBe(1);
});
