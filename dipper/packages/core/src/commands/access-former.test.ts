// What becomes of what someone leaves when access.edit takes them off: it stays, under a name nobody
// signs in with, and works on for whoever else it was for (concept/access.md#changing-people-and-groups).
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";
import { identityIn } from "../access/access.ts";
import type { Context } from "../command.ts";
import { lineOf, newRun } from "../kernel/moves.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { commitAll } from "../test/client-repo.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { fakeRunner } from "../test/routines.ts";
import type { LedgerRun } from "../usage/ledger.ts";
import { UsageStatus } from "../usage/status.ts";

const fake = salesCube();
const MAYA = "maya@acme.com";
const LI = "li@acme.com";
const SAM = "sam@acme.com";
const OMAR = "omar@acme.com";
const FORMER = "li@acme.com (former, 2026-11-18 14:00:00.000)";
const Made = Type.Object({ id: Type.String() });

let repo: DraftsRepo;
let stores: ReturnType<typeof memoryStores>;
let shared: Partial<Context>;

const inRepo = async (file: string) => readFile(join(repo.repoDir, file), "utf8");

async function run(email: string, name: string, input: unknown) {
  const { person, principalId } = identityIn(await inRepo("access.yaml"), email);
  return runCommand(name, input, { ...repo.as(email), ...shared, person, principalId });
}

async function works(email: string, name: string, input: unknown): Promise<unknown> {
  const reply = await run(email, name, input);
  expect(reply).toMatchObject({ ok: true });
  return reply.ok ? reply.result : undefined;
}

const remove = async (email: string) =>
  works(MAYA, "access.edit", { ops: [{ op: "person.remove", email }] });
const add = async (email: string, role = "editor") =>
  works(MAYA, "access.edit", { ops: [{ op: "person.add", email, role }] });

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  stores = memoryStores((error) => {
    throw error;
  });
  const { work, routines, fluency, customState, ledger } = stores;
  shared = {
    ...{ work, routines, fluency, customState, ledger },
    ...{ libraryDir: await tempFolder(), timezone: "America/New_York" },
  };
});

it("keeps their work and unpublished app, and only admins open the app", async () => {
  const by = { person: LI, askedBy: LI, via: "person" } as const;
  const work = newRun(
    { id: "r_plan", task: "command:chat.call", input: {}, ...by },
    "2026-11-18T10:00:00.000Z",
  );
  await stores.work.add(work, [lineOf(work, "started", work.created)]);
  await works(LI, "app.create", { app: "pay-review", title: "Pay review" });
  await remove(LI);
  await add(LI);

  expect(await stores.work.read(work.id)).toMatchObject({ person: FORMER });
  expect(await stores.work.lines(work.id)).not.toHaveLength(0);
  expect(await works(MAYA, "app.draft.get", { app: "pay-review" })).toMatchObject({
    createdBy: FORMER,
    app: { title: "Pay review" },
  });
  expect(await run(OMAR, "app.draft.get", { app: "pay-review" })).toMatchObject({ ok: false });
  // Nobody can take its place by making another of the same name.
  expect(await run(LI, "app.create", { app: "pay-review", title: "Mine" })).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
});

it("leaves a skill they shared working for the people it was for, whom nobody can change it for", async () => {
  const { id } = Value.Parse(
    Made,
    await works(LI, "skill.create", {
      title: "Launch list",
      description: "How a launch runs.",
      instructions: "1. Start from the brief.",
      intendedAudience: "Sam",
    }),
  );
  const audience = { people: [SAM], groups: ["finance"], workspace: false };
  await works(LI, "skill.share", { id, version: 1, audience });
  await remove(LI);
  await add(LI);

  expect(await works(SAM, "skill.inspect", { id })).toMatchObject({
    ...{ author: FORMER, canRun: true, canCopy: true, canEdit: false },
  });
  await works(MAYA, "access.edit", {
    ops: [{ op: "group.add_people", group: "finance", people: [LI] }],
  });
  expect(await works(LI, "skill.inspect", { id })).toMatchObject({ canEdit: false });
});

const spent = (person: string, costUsd: number): LedgerRun => ({
  ...{ at: "2026-11-18T09:00:00.000Z", month: "2026-11", person, costUsd },
  ...{ surface: "chat", conversation: "c", model: "anthropic/claude-5", hostKey: false },
  ...{ inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
});

it("starts the address at nothing spent and the usual limit, and counts what was spent", async () => {
  await writeFile(
    join(repo.repoDir, "dipper.config.yaml"),
    `# Ours.\ntimezone: America/New_York\nusage:\n  per_person: 20\n  people:\n    Li@acme.com: 90 # a big month\n    ${SAM}: 30\n`,
  );
  await commitAll(repo.repoDir, "Set limits");
  await stores.ledger.add(spent(LI, 12));
  await remove(LI);

  expect(await inRepo("dipper.config.yaml")).toBe(
    `# Ours.\ntimezone: America/New_York\nusage:\n  per_person: 20\n  people:\n    ${SAM}: 30\n`,
  );
  await add(LI);
  expect(await works(LI, "usage.status", {})).toMatchObject({ spentUsd: 0, yourLimitUsd: 20 });
  const status = Value.Parse(UsageStatus, await works(MAYA, "usage.status", {}));
  expect(status.spentUsd).toBe(12);
  const rowOf = (name: string) => status.people?.find(({ person }) => person === name);
  expect(rowOf(FORMER)).toMatchObject({ costUsd: 12, listed: false });
  expect(rowOf(LI)).toMatchObject({ costUsd: 0, ownLimit: false });
});

it("never holds up a removal for a mistake in dipper.config.yaml", async () => {
  await writeFile(join(repo.repoDir, "dipper.config.yaml"), "usage: { people: { a: 1 \n");
  await commitAll(repo.repoDir, "Break the config");
  await remove(LI);
  expect(await inRepo("access.yaml")).not.toContain(LI);
});

it("no longer counts a sign-in they lent as the new person's", async () => {
  shared = {
    ...shared,
    routineRunner: fakeRunner({ createConversation: async () => Promise.resolve("chat-1") }),
  };
  const routine = { name: "Weekly check", schedule: "0 9 * * 1", prompt: "Check sales." };
  const { id } = Value.Parse(Made, await works(OMAR, "routine.create", routine));
  await works(OMAR, "routine.transfer", { id, role: "viewer", groups: [] });
  const held = await stores.routines.get(id);
  if (!held?.workspace) {
    throw new Error("The routine isn't the workspace's.");
  }
  await stores.routines.setHolding(
    id,
    { ...held, workspace: { ...held.workspace, lent: { gmail: OMAR, drive: LI } } },
    held.updatedAt,
  );
  await remove(OMAR);
  const former = FORMER.replace("li@", "omar@");
  expect((await stores.routines.get(id))?.workspace).toEqual({
    by: former,
    lent: { gmail: former, drive: LI },
  });
});

it("clears what a removal by hand in Git left once the address is added again", async () => {
  await works(SAM, "person.fluency.set", { fluency: "engineer" });
  const before = await inRepo("access.yaml");
  const without = before.split("\n").filter((line) => !line.includes(SAM));
  await writeFile(join(repo.repoDir, "access.yaml"), without.join("\n"));
  await commitAll(repo.repoDir, "Remove Sam by hand");
  expect(await stores.fluency.get(SAM)).toBe("engineer");
  await add(SAM, "viewer");
  expect(await stores.fluency.get(SAM)).toBeUndefined();
});

it("lists nobody new when what the last person left can't be cleared", async () => {
  await remove(LI);
  const down = {
    ...stores.fluency,
    forgetPerson: async () => Promise.reject(new Error("The database is down.")),
  };
  shared = { ...shared, fluency: down };
  const ops = [{ op: "person.add", email: LI, role: "editor" }];
  expect(await run(MAYA, "access.edit", { ops })).toMatchObject({
    ok: false,
    error: { code: "upstream" },
  });
  expect(await inRepo("access.yaml")).not.toContain(LI);
});
