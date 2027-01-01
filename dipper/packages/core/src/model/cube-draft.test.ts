import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtemp, readdir, readFile, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "../command.ts";
import type { CubeConnection } from "../cube/client.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { withSavedDraft } from "./cube-draft.ts";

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
  it("runs the same draft for several callers at once", async () => {
    const ids = await Promise.all([1, 2, 3, 4].map(async () => saved("cubes: [] # same")));
    expect(new Set(ids).size).toBe(1);
    expect(await readdir(context.cubeDrafts)).toEqual([...new Set(ids)]);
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
