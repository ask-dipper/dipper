import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "../command.ts";
import type { CubeConnection } from "../cube/client.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { overlaidModel, withCubeDraft, withSavedDraft, withStandaloneCube } from "./cube-draft.ts";

const fake = fakeCube(resetCube);
const FILE = "model/cubes/orders.yml";

let context: Context & { cubeDrafts: string };

beforeEach(async () => {
  const cubeDrafts = await mkdtemp(join(tmpdir(), "dipper-cube-draft-"));
  context = {
    ...authorIn(fake, "omar@acme.com", await repoWithModel()),
    cubeDrafts,
    now: () => new Date(),
  };
});

afterEach(async () => {
  await rm(context.cubeDrafts, { recursive: true, force: true });
});

/** The id a draft of this text runs under, once Cube could read the text from its folder. */
const idOf =
  (text: string) =>
  async ({ draft = "" }: CubeConnection): Promise<string> => {
    const file = join(context.cubeDrafts, draft, "cubes/orders.yml");
    expect(await readFile(file, "utf8")).toBe(text);
    return draft;
  };

const saved = async (text: string) => withSavedDraft(context, [{ file: FILE, text }], idOf(text));

describe("a draft Cube runs", () => {
  it("keeps its id and files when a saved one is run again unchanged, so Cube needn't compile it again", async () => {
    const first = await saved("cubes: [] # one");
    const file = join(context.cubeDrafts, first, "cubes/orders.yml");
    const written = (await stat(file)).mtimeMs;
    expect(await saved("cubes: [] # one")).toBe(first);
    // Cube compiles again when a file's time changes.
    expect((await stat(file)).mtimeMs).toBe(written);
    expect(await saved("cubes: [] # two")).not.toBe(first);
  });

  it("reads the same model locally and in Cube when one draft overlays another", async () => {
    const edits = new Map([
      [FILE, "before"],
      ["model/cubes/orders_extra.yml", "extra"],
    ]);
    const over = await overlaidModel({ ...context, modelEdits: edits }, new Map([[FILE, "after"]]));
    const { draft = "" } = over.cube;
    for (const [file, text] of [
      ["orders", "after"],
      ["orders_extra", "extra"],
    ] as const) {
      const path = `cubes/${file}.yml`;
      expect(over.modelEdits?.get(`model/${path}`)).toBe(text);
      expect(await readFile(join(context.cubeDrafts, draft, path), "utf8")).toBe(text);
    }
    expect(edits.get(FILE)).toBe("before");
  });

  it("runs the same draft for several callers at once", async () => {
    const ids = await Promise.all([1, 2, 3, 4].map(async () => saved("cubes: [] # same")));
    expect(new Set(ids).size).toBe(1);
    expect(await readdir(context.cubeDrafts)).toEqual([...new Set(ids)]);
  });

  it("is removed as soon as it has run when Cube runs it once", async () => {
    const once = await withCubeDraft(context, { file: FILE, text: "cubes: []" }, idOf("cubes: []"));
    expect(existsSync(join(context.cubeDrafts, once))).toBe(false);
  });

  it("holds only its own cube, under an id Cube compiles alone, when it reads just the warehouse", async () => {
    const edited = { ...context, modelEdits: new Map([["model/cubes/refunds.yml", "cubes: []"]]) };
    const probe = { file: "model/cubes/probe.yml", text: "cubes: [] # probe" };
    const once = await withStandaloneCube(edited, probe, async ({ draft = "" }) => {
      expect(await readdir(join(context.cubeDrafts, draft, "cubes"))).toEqual(["probe.yml"]);
      return draft;
    });
    expect(once).toStartWith("standalone-");
    expect(existsSync(join(context.cubeDrafts, once))).toBe(false);
  });

  it("is removed an hour after a saved one was last used", async () => {
    const old = await saved("cubes: [] # old");
    const used = await saved("cubes: [] # used");
    const before = new Date(Date.now() - 2 * 60 * 60_000);
    await utimes(join(context.cubeDrafts, old), before, before);
    await utimes(join(context.cubeDrafts, used), before, before);
    expect(await saved("cubes: [] # used")).toBe(used);
    expect(await readdir(context.cubeDrafts)).toEqual([used]);
  });
});
