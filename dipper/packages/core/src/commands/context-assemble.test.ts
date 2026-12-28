import { expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import { readFile, rm, symlink, writeFile } from "node:fs/promises";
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
      expect(before.sources.map(({ id }) => id)).toEqual(["brand", "autumn-sale", plain.id]);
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

it("goes on when apps can't be read, saying the same whatever it hides", async () => {
  const workspace = await ready();
  const { repoDir } = workspace;
  const APP = { kind: "app", name: "sales" };
  const sam = await workspace.as(SAM);
  const plain = await publish(sam, { text: "The drop is on Thursdays." });
  const file = join(repoDir, "apps/sales/app.yaml");
  const text = await readFile(file, "utf8");
  // Reading a pipe nobody writes to never ends.
  const idFile = join(repoDir, "apps/sales/subject.id");
  const pipe = async () => {
    await rm(idFile);
    execFileSync("sh", ["-c", 'mkfifo "$0"', idFile]);
  };
  // A file that links to itself fails at once.
  const loop = async () => {
    await rm(file);
    await symlink(file, file);
  };
  const ana = await workspace.as(ANA);
  const input = { task: "How are weekly sales?", subjects: [APP, COUNT] };
  let before: Awaited<ReturnType<typeof assemble>> | undefined;
  for (const breaks of [loop, pipe]) {
    await rm(file);
    await writeFile(file, text);
    await publish(sam, { text: "Kept small.", subjects: [APP] });
    await breaks();
    const start = performance.now();
    const read = await assemble(ana, input);
    const took = performance.now() - start;
    if (breaks === pipe) {
      // Opening it to write, then closing it, ends every read that waits on it.
      execFileSync("sh", ["-c", 'exec 3<>"$0"; sleep 0.2', idFile]);
    }
    expect(took).toBeLessThan(4000);
    expect(took > 1500).toBe(breaks === pipe);
    expect(read.sources.map(({ id }) => id)).toEqual(["brand", "autumn-sale", plain.id]);
    expect(read.subjects).toMatchObject([COUNT]);
    expect(read.unavailable.map(({ source }) => source)).toEqual(["apps"]);
    before ??= read;
    expect(read).toEqual(before);
  }
}, 15_000);

it("chooses named and nearby events from the same list, before and after import", async () => {
  const workspace = await ready();
  const event = (id: string, dates: string) => `- id: ${id}
  title: ${id}
  dates: { ${dates} }
  type: other
  added: { by: sam@acme.com, at: 2026-10-01 }
`;
  await writeContext(
    workspace,
    event("just-before", "start: 2026-10-18") +
      event("ends-on-first-day", "start: 2026-10-18, end: 2026-10-19") +
      event("starts-on-last-day", "start: 2026-12-18") +
      event("just-after", "start: 2026-12-19"),
  );
  const maya = await workspace.as("maya@acme.com");
  const { events } = maya;
  if (events === undefined) {
    throw new Error("Expected an event store.");
  }
  let reads = 0;
  const viewer = {
    ...maya,
    events: {
      ...events,
      list: async (id: string) => {
        reads += 1;
        return events.list(id);
      },
    },
  };
  const chosen = async () => {
    const result = await assemble(viewer, { task: "Spring launch", brief: false });
    return result.sources.map(({ id }) => id);
  };
  const expected = ["spring-launch", "ends-on-first-day", "autumn-sale", "starts-on-last-day"];
  expect(await chosen()).toEqual(expected);
  expect(reads).toBe(0);
  expect(await runCommand("event.import", { confirm: true }, maya)).toMatchObject({ ok: true });
  expect(await chosen()).toEqual(expected);
  // One for today's visible events, one for the resolver (including hidden names).
  expect(reads).toBe(2);
});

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
  const workspace = workspaceOf(repoDir, fake, { stores, signIn: false });
  await writeContext(workspace);
  const context = await workspace.as(SAM);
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
