import { expect, it } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { startFakeCube } from "../cube/fake.ts";
import { memoryStores } from "../stores.ts";
import { runCommand } from "../registry.ts";
import { assemble, CONTEXT_CASES, writeContext } from "../test/context-cases.ts";
import { fail } from "../test/databases.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { memoryNotes } from "../test/memory-notes.ts";
import { resetCube } from "../test/metric-repo.ts";
import { ANA, noteCases, noteRepo, publish, SAM, workspaceOf } from "../test/note-cases.ts";

const fake = fakeCube(resetCube);
const COGS = { kind: "member", name: "orders.cogs" };
const COUNT = { kind: "member", name: "orders.count" };

const storesOf = (notes = memoryNotes()) => ({
  ...memoryStores(fail, { testAudit: true }),
  notes,
});

noteCases(fake, async () => Promise.resolve(storesOf()), CONTEXT_CASES);

async function ready(stores = storesOf()) {
  const workspace = workspaceOf(await noteRepo(), fake, { stores });
  await writeContext(workspace);
  const maya = await workspace.as("maya@acme.com");
  expect(await runCommand("subject.initialize", {}, maya)).toMatchObject({ ok: true });
  return workspace;
}

it("goes on without a slow or failing Cube, saying the same whatever it hides", async () => {
  const workspace = await ready();
  const sam = await workspace.as(SAM);
  const plain = await publish(sam, { text: "The drop is on Thursdays." });
  const hung = Promise.withResolvers<undefined>();
  const slow = await startFakeCube({ beforeMeta: async () => hung.promise });
  const down = { ...fake.cube, apiUrl: "http://127.0.0.1:1/cubejs-api/v1" };
  const ana = await workspace.as(ANA);
  const input = { task: "Why did orders fall?", subjects: [COUNT] };
  const read = async (cube: typeof down) =>
    assemble({ ...ana, cube: { ...cube, metas: new Map() } }, input);
  try {
    for (const cube of [down, slow.cube]) {
      const start = performance.now();
      const before = await read(cube);
      expect(performance.now() - start).toBeLessThan(4000);
      expect(before.sources.map(({ id }) => id)).toEqual(["context.md", "autumn-sale", plain.id]);
      expect(before.unavailable.map(({ source }) => source)).toEqual(["metrics"]);
      expect(before.subjects).toEqual([]);
      await publish(sam, { text: "Orders exclude returns.", subjects: [COUNT] });
      await publish(sam, { text: "Costs rose.", subjects: [COGS] });
      expect(await read(cube)).toEqual(before);
    }
  } finally {
    hung.resolve(undefined);
    slow.close();
  }
}, 15_000);

it("goes on without a slow or failing note database", async () => {
  const workspace = await ready();
  const sam = await workspace.as(SAM);
  await publish(sam, { text: "The drop is on Thursdays." });
  const hung = Promise.withResolvers<never[]>();
  for (const find of [
    async () => hung.promise,
    async () => Promise.reject(new Error("password for db.internal refused")),
  ]) {
    const start = performance.now();
    const read = await assemble({ ...sam, notes: { ...memoryNotes(), find } });
    expect(performance.now() - start).toBeLessThan(4000);
    expect(read.sources.map(({ kind }) => kind)).toEqual(["brief", "event"]);
    expect(read.unavailable).toEqual([
      { source: "notes", reason: "Notes can't be read right now." },
    ]);
  }
}, 10_000);

it("names a file it can't read without saying what is in it", async () => {
  const workspace = await ready();
  await writeFile(join(workspace.repoDir, "events.yaml"), "- id: secret-launch\n");
  const read = await assemble(await workspace.as(SAM));
  expect(read.sources.map(({ kind }) => kind)).toEqual(["brief"]);
  expect(read.unavailable.map(({ source }) => source)).toEqual(["events"]);
  expect(JSON.stringify(read)).not.toContain("secret-launch");
});

it("still gives the brief, terms and events where notes have no sign-in", async () => {
  const stores = storesOf();
  const repoDir = await noteRepo();
  await writeContext({ repoDir });
  const context = await workspaceOf(repoDir, fake, { stores, signIn: false }).as(SAM);
  // A term is found by its id, title or alias, given or in the question.
  for (const input of [
    { task: "Which stockists ordered?" },
    { subjects: [{ kind: "term", name: "wholesale accounts" }] },
  ]) {
    const read = await assemble(context, input);
    expect(read.sources.map(({ kind }) => kind)).toEqual(["brief", "term", "event"]);
    expect(read.unavailable).toMatchObject([{ source: "notes" }]);
    expect(read.unavailable[0]?.reason).toContain("sign-in");
  }
});
