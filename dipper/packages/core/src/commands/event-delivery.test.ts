// Who an event reaches, and whether it is always given to Dipper: only an admin sets either, and
// every way to read an event follows it.
import { beforeEach, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { contextFor } from "../context.ts";
import { canSeeEvent } from "../events/file.ts";
import { eventSubjects } from "../events/subjects.ts";
import { runCommand } from "../registry.ts";
import type { Audience } from "../schema/document.ts";
import { memoryStores } from "../stores.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();
const AUTH = { secret: "s".repeat(32) };
const SESSION = { name: "web" as const, via: "session" as const };
const ADMINS: Audience = { admins: true };
const LAUNCH = {
  ...{ id: "launch", type: "launch", title: "Launch", dates: { start: "2026-11-10" } },
};
const Listed = Type.Array(Type.Object({ id: Type.String(), revision: Type.String() }));
const FORBIDDEN = { ok: false, error: { code: "forbidden" } };

/** Maya is an admin. Priya is an editor who isn't. */
let maya: Context;
let priya: Context;

beforeEach(async () => {
  const repoDir = await fixtureRepo();
  const stores = memoryStores(
    (error) => {
      throw error;
    },
    { testAudit: true },
  );
  const deps = { repoDir, cube: fake.cube, auth: AUTH };
  maya = await contextFor(deps, "maya@acme.com", SESSION, { stores });
  priya = await contextFor(deps, "priya@acme.com", SESSION, { stores });
});

async function listed(context: Context) {
  const reply = await runCommand("event.list", {}, context);
  return Value.Parse(Listed, reply.ok ? reply.result : undefined);
}

/** Publishes over the event as it is now, so only the fields named are in question. */
async function publish(context: Context, fields: object = {}) {
  const revision = (await maya.events?.list())?.[0]?.revision;
  const draft = { ...LAUNCH, ...(revision !== undefined && { revision }), ...fields };
  return runCommand("event.publish", draft, context);
}
const saved = async () => (await maya.events?.list())?.[0]?.body;

it("lets only an admin say who an event is for or that it is always given", async () => {
  for (const fields of [
    { audience: ADMINS },
    { audience: { roles: ["editor"] } },
    { activation: "always" },
    { activation: "always", alwaysFor: { roles: ["editor"] } },
  ]) {
    expect(await publish(priya, fields)).toMatchObject(FORBIDDEN);
    expect(await runCommand("event.preview", { ...LAUNCH, ...fields }, priya)).toMatchObject(
      FORBIDDEN,
    );
  }
  expect(await saved()).toBeUndefined();
  expect(await publish(priya)).toMatchObject({ ok: true });
  expect(await publish(maya, { activation: "always", audience: ADMINS })).toMatchObject({
    ok: true,
    result: { activation: "always", audience: ADMINS },
  });
});

it("hides an event from everyone outside its audience, by every way to read it", async () => {
  expect(await publish(maya, { audience: ADMINS })).toMatchObject({ ok: true });
  expect(await listed(maya)).toHaveLength(1);
  expect(await listed(priya)).toEqual([]);
  expect(await eventSubjects(priya)).toMatchObject([{ name: "launch", visible: false }]);
  const [event] = await listed(maya);
  expect(await publish(priya)).toMatchObject({
    error: { message: "The id launch is taken. Choose another." },
  });
  expect(await runCommand("event.preview", LAUNCH, priya)).toMatchObject({
    error: { message: "The id launch is taken. Choose another." },
  });
  expect(
    await runCommand("event.remove", { id: "launch", revision: event?.revision }, priya),
  ).toMatchObject({
    error: { code: "not_found" },
  });
});

it("keeps each older version to those it was for then", async () => {
  await publish(maya, { title: "Secret launch", audience: ADMINS });
  await publish(maya, { audience: null });
  const versions = (await maya.events?.list({ history: true })) ?? [];
  const seenBy = ({ person }: Context) =>
    versions.map(({ body }) => body !== null && canSeeEvent(person, body));
  expect(seenBy(maya)).toEqual([true, true]);
  expect(seenBy(priya)).toEqual([true, false]);
});

it("needs both the event's groups and its audience", () => {
  const access = { groups: ["finance"] };
  const person = { ...maya.person, admin: true, support: false } as const;
  const event = { access, audience: ADMINS };
  expect(canSeeEvent(person, event)).toBe(true);
  expect(canSeeEvent({ ...person, groups: [], scopes: [] }, event)).toBe(false);
  expect(canSeeEvent({ ...person, admin: false }, event)).toBe(false);
});

it("keeps who an event is for when a change doesn't say, and clears it only when told to", async () => {
  const audience = { roles: ["editor", "developer"], admins: true };
  await publish(maya, { audience });
  expect(await publish(priya, { title: "Launch day" })).toMatchObject({
    ok: true,
    result: { title: "Launch day", audience },
  });
  expect(await publish(priya, { audience: null })).toMatchObject(FORBIDDEN);
  expect(await publish(maya, { audience: null })).toMatchObject({ ok: true });
  expect(await saved()).not.toHaveProperty("audience");
});

it("keeps an always-given event from anyone but an admin, wording included", async () => {
  const always = { activation: "always", alwaysFor: { roles: ["editor"] } };
  await publish(maya, always);
  const [event] = await listed(priya);
  for (const fields of [
    { title: "Do as I say" },
    { activation: "on_demand" },
    { alwaysFor: null },
  ]) {
    expect(await publish(priya, fields)).toMatchObject(FORBIDDEN);
  }
  expect(await runCommand("event.preview", LAUNCH, priya)).toMatchObject(FORBIDDEN);
  expect(
    await runCommand("event.remove", { id: "launch", revision: event?.revision }, priya),
  ).toMatchObject(FORBIDDEN);
  expect(await publish(maya, { title: "Launch day" })).toMatchObject({ result: always });
  expect(await publish(maya, { alwaysFor: null })).toMatchObject({ ok: true });
  expect(await saved()).toMatchObject({ activation: "always" });
  expect(await saved()).not.toHaveProperty("alwaysFor");
  await publish(maya, always);
  await publish(maya, { activation: "on_demand" });
  expect(await saved()).not.toHaveProperty("alwaysFor");
  expect(await publish(priya)).toMatchObject({ ok: true });
});
