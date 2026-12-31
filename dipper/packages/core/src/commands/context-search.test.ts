import { expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { commitAll } from "../test/client-repo.ts";
import { startFakeCube } from "../cube/fake.ts";
import { memoryStores } from "../stores.ts";
import { runCommand } from "../registry.ts";
import {
  CONTEXT_CASES,
  publishEvents,
  search,
  writeBrief,
  writeContext,
} from "../test/context-cases.ts";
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

it("runs grep on readable Markdown, keeping line numbers and context local to each document", async () => {
  const space = await ready();
  const sam = await space.as(SAM);
  const first = await publish(sam, {
    title: "Launch plan",
    text: "Before\nDrop 12\nAfter\n\nLaunch 5\nNext",
  });
  await publish(sam, { title: "Other", text: "DO NOT INCLUDE" });
  const find = async (...grep: string[]) => (await search(sam, { type: "note", grep })).items;
  expect(await find("-inE", "-C1", "^(drop|launch) [[:digit:]]+$")).toMatchObject([
    {
      id: `note:${first.id}`,
      revision: first.revision,
      excerpt: "5-Before\n6:Drop 12\n7-After\n8-\n9:Launch 5\n10-Next",
    },
  ]);
  expect(await find("-E", "^drop [0-9]+$")).toEqual([]);
  expect(await find("^title: Launch")).toMatchObject([{ excerpt: "title: Launch plan" }]);
  expect(await find("-m", "1", "-e", "^Drop", "-e", "^Launch")).toMatchObject([
    { excerpt: "Drop 12" },
  ]);
  expect(await find("-wo", "[0-9][0-9]*")).toMatchObject([{ excerpt: "12\n5" }]);
  expect(await find("-Fi", "Drop .*")).toEqual([]);
  expect(await find("--ignore-case", "-x", "drop 12")).toMatchObject([{ excerpt: "Drop 12" }]);
  expect(await find("-n", "-A", "4", "^Next$")).toMatchObject([{ excerpt: "10:Next" }]);
});

it("keeps grep filters and document identities when paging, counting and listing", async () => {
  const sam = await (await ready()).as(SAM);
  const one = await publish(sam, { title: "First", text: "foo\nfoobar\nfoo", aliases: ["label"] });
  const two = await publish(sam, { title: "Second", text: "bar" });
  const query = { type: "note", grep: ["-n", "^[fb]"], limit: 1 };
  const page = await search(sam, query);
  expect(page.next).toBeDefined();
  const rest = await search(sam, { ...query, after: page.next });
  expect([...page.items, ...rest.items].map((i) => i.id).sort()).toEqual(
    [`note:${one.id}`, `note:${two.id}`].sort(),
  );
  expect(
    await runCommand("context.search", { ...query, grep: ["-n", "foo"], after: page.next }, sam),
  ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  const find = async (...grep: string[]) => (await search(sam, { type: "note", grep })).items;
  expect(await find("-rl", "label", ".")).toMatchObject([{ excerpt: `note:${one.id}` }]);
  expect(await find("-L", "foo")).toMatchObject([{ excerpt: `note:${two.id}` }]);
  expect((await find("-cw", "foo")).map((i) => i.excerpt).sort()).toEqual(["0", "2"]);
  expect((await find("-v", "^foo")).find((i) => i.title === "First")?.excerpt).not.toContain("foo");
  expect(await find("--", "--no-such-option")).toEqual([]);
  const matches = await find("-Hno", "fo");
  expect(matches).toMatchObject([
    { excerpt: `note:${one.id}:7:fo\nnote:${one.id}:8:fo\nnote:${one.id}:9:fo` },
  ]);
});

it("refuses grep file access, invalid patterns and mixed search modes", async () => {
  const sam = await (await ready()).as(SAM);
  for (const grep of [
    ["-f", "file"],
    ["-inf/path"],
    ["--file=path"],
    ["-R", "foo", ".."],
    ["-e", "foo", "other"],
    ["--include=*", "foo"],
    ["-e"],
    ["["],
    ["-m-1", "foo"],
    ["--", "hi", "file"],
    ["bad\u0000value"],
  ]) {
    expect(await runCommand("context.search", { grep }, sam)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  }
  expect(await runCommand("context.search", { grep: ["bar"], contains: "ab" }, sam)).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
});

it("goes on without a slow or failing Cube, saying the same whatever it hides", async () => {
  const workspace = await ready();
  const sam = await workspace.as(SAM);
  const plain = await publish(sam, { title: "Observation", text: "The drop is on Thursdays." });
  const hung = Promise.withResolvers<undefined>();
  const slow = await startFakeCube({ beforeMeta: async () => hung.promise });
  const down = { ...fake.cube, apiUrl: "http://127.0.0.1:1/cubejs-api/v1" };
  const ana = await workspace.as(ANA);
  const input = { type: "note" };
  const read = async (cube: typeof down) =>
    search({ ...ana, cube: { ...cube, metas: new Map() } }, input);
  try {
    for (const cube of [down, slow.cube]) {
      const start = performance.now();
      const before = await read(cube);
      expect(performance.now() - start).toBeLessThan(4000);
      expect(before.items).toMatchObject([{ id: `note:${plain.id}` }]);
      expect(before.unavailable.join(" ")).toMatch(/metric/iu);
      await publish(sam, {
        title: "Observation",
        text: "Orders exclude returns.",
        subjects: [COUNT],
      });
      await publish(sam, { title: "Observation", text: "Costs rose.", subjects: [COGS] });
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
  await publish(sam, { title: "Observation", text: "The drop is on Thursdays." });
  const hung = Promise.withResolvers<never[]>();
  for (const find of [
    async () => hung.promise,
    async () => Promise.reject(new Error("password for db.internal refused")),
  ]) {
    const start = performance.now();
    const read = await search({ ...sam, notes: { ...memoryNotes(), find } });
    expect(performance.now() - start).toBeLessThan(4000);
    expect(read.items.map((item) => item.type).toSorted()).toEqual(["event", "event"]);
    expect(read.unavailable.join(" ")).toMatch(/notes/iu);
    expect(JSON.stringify(read)).not.toContain("db.internal");
  }
}, 10_000);

it("goes on when apps can't be read, saying the same whatever it hides", async () => {
  const workspace = await ready();
  const { repoDir } = workspace;
  const APP = { kind: "app", name: "sales" };
  const sam = await workspace.as(SAM);
  const plain = await publish(sam, { title: "Observation", text: "The drop is on Thursdays." });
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
  const input = { type: "note" };
  let before: Awaited<ReturnType<typeof search>> | undefined;
  for (const breaks of [loop, pipe]) {
    await rm(file);
    await writeFile(file, text);
    await publish(sam, { title: "Observation", text: "Kept small.", subjects: [APP] });
    await breaks();
    const start = performance.now();
    const read = await search(ana, input);
    const took = performance.now() - start;
    if (breaks === pipe) {
      // Opening it to write, then closing it, ends every read that waits on it.
      execFileSync("sh", ["-c", 'exec 3<>"$0"; sleep 0.2', idFile]);
    }
    expect(took).toBeLessThan(4000);
    expect(took > 1500).toBe(breaks === pipe);
    expect(read.items).toMatchObject([{ id: `note:${plain.id}` }]);
    expect(read.unavailable.join(" ")).toMatch(/apps/iu);
    before ??= read;
    expect(read).toEqual(before);
  }
}, 15_000);

it("filters database events by explicit overlap with no nearby-event heuristic", async () => {
  const workspace = await ready();
  const event = (id: string, dates: { start: string; end?: string }) => ({
    id,
    title: id,
    dates,
    type: "other" as const,
  });
  await publishEvents(workspace, [
    event("just-before", { start: "2026-10-18" }),
    event("ends-on-first-day", { start: "2026-10-18", end: "2026-10-19" }),
    event("starts-on-last-day", { start: "2026-12-18" }),
    event("just-after", { start: "2026-12-19" }),
  ]);
  const maya = await workspace.as("maya@acme.com");
  const { events } = maya;
  if (events === undefined) {
    throw new Error("Expected an event store.");
  }
  const reads: unknown[] = [];
  const viewer = {
    ...maya,
    events: {
      ...events,
      list: async (which?: Parameters<typeof events.list>[0]) => {
        reads.push(which);
        return events.list(which);
      },
    },
  };
  const result = await search(viewer, { type: "event", from: "2026-10-19", to: "2026-12-18" });
  expect(result.items.map((item) => item.title).toSorted()).toEqual([
    "Autumn sale, call 212-555-0188",
    "ends-on-first-day",
    "starts-on-last-day",
  ]);
  expect(reads).toEqual([{ window: { from: "2026-10-19", to: "2026-12-18" } }]);
});

it("keeps formatting revisions open without calling them a change in understanding", async () => {
  const workspace = await ready();
  const maya = await workspace.as("maya@acme.com");
  const path = await writeInstruction(workspace.repoDir);
  const before = await search(maya, { type: "instruction" });
  await writeFile(
    path,
    (await readFile(path, "utf8")).replace("type: instruction", "type: 'instruction'"),
  );
  await commitAll(workspace.repoDir, "Quote a YAML value");
  expect((await search(maya, { type: "instruction" })).items[0]?.revision).not.toEqual(
    before.items[0]?.revision,
  );
  const { revision, id } = before.items[0] ?? {};
  expect(await runCommand("context.get", { id, revision }, maya)).toMatchObject({
    ok: true,
    result: { revision },
  });
  expect(await runCommand("context.changes", { type: "instruction" }, maya)).toMatchObject({
    ok: true,
    result: { items: [{ revision, action: "added" }] },
  });
});

it("names a file it can't read without saying what is in it", async () => {
  const workspace = await ready();
  await writeBrief(workspace);
  await writeFile(await writeInstruction(workspace.repoDir), "secret-rule: [\n");
  const read = await search(await workspace.as(SAM));
  expect(read.items.map(({ type }) => type).toSorted()).toEqual(["event", "event", "note"]);
  expect(read.unavailable.join(" ")).toMatch(/instruction/iu);
  expect(JSON.stringify(read)).not.toContain("secret-rule");
});

async function writeInstruction(dir: string) {
  const folder = join(dir, "skills/weekly-sales");
  await mkdir(folder, { recursive: true });
  const file = join(folder, "SKILL.md");
  await writeFile(
    file,
    "---\ntype: instruction\nname: weekly-sales\ntitle: Weekly sales\ndescription: How to report sales.\nactivation: automatic\n---\n\nCheck returns.\n",
  );
  await commitAll(dir, "Weekly sales");
  return file;
}

it("still gives instructions and events where notes have no sign-in", async () => {
  const workspace = workspaceOf(await noteRepo(), fake, { stores: storesOf(), signIn: false });
  await writeContext(workspace);
  await writeInstruction(workspace.repoDir);
  const context = await workspace.as(SAM);
  const all = await search(context);
  expect(all.items.map((item) => item.type).toSorted()).toEqual(["event", "event", "instruction"]);
  expect(all.unavailable.join(" ")).toContain("sign-in");
  const id = "instruction:weekly-sales";
  const rules = await search(context, { grep: ["-il", "returns"], type: "instruction" });
  expect(rules.items).toMatchObject([{ id, excerpt: id }]);
  for (const contains of ["returns", "WEEKLY SALES"]) {
    expect((await search(context, { contains })).items).toMatchObject([{ id }]);
  }
});
