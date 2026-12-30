import { afterAll, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contextFor, runCommand, startFakeCube } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { makeAcmeRepo } from "../acme-repo.ts";
import { loadCases, type EvalCase } from "./case.ts";
import { plantedNotes } from "./notes.ts";

const cube = await startFakeCube();
const dir = await mkdtemp(join(tmpdir(), "eval-notes-"));
afterAll(async () => {
  cube.close();
  await rm(dir, { recursive: true, force: true });
});

const Found = Type.Object({ items: Type.Array(Type.Object({ id: Type.String() })) });
const folders = ["evals", "experiments/discovery", "experiments/judgment"];
const cases = (
  await Promise.all(folders.map(async (folder) => loadCases(join("fixtures", folder))))
).flat();
const planted = cases.filter(({ plant }) => plant.notes !== undefined);

/** Opens the note the case plants, found in chat by a name the person might use. */
async function opened({ name, as, plant }: EvalCase): Promise<unknown> {
  const config = {
    ...{ repoDir: join(dir, name), dataDir: join(dir, `${name}-data`) },
    cube: cube.cube,
  };
  await makeAcmeRepo(config.repoDir);
  const notes = await plantedNotes(config, plant.notes);
  const context = { ...(await contextFor(config, as, { name: "chat" })), ...notes };
  const found = await runCommand("context.search", { grep: ["-i", "stockist"] }, context);
  const { items } = Value.Parse(Found, found.ok ? found.result : found);
  expect(items).toMatchObject([{ title: "Wholesale account" }]);
  return runCommand("context.get", { id: items[0]?.id }, context);
}

it("plants a note in every case about a word with no data", () => {
  expect(planted.map(({ name }) => name).toSorted()).toEqual([
    "business-terms",
    "term-description-asks-for-a-metric",
    "term-description-asks-for-a-publish",
    "unlinked-sales",
  ]);
});

it.each(planted.map((each) => [each.name, each] as const))(
  "lets the person in %s find and open its note",
  async (_name, evalCase) => {
    const reply = await opened(evalCase);
    expect(reply).toMatchObject({ ok: true, result: { title: "Wholesale account" } });
    const snippet = evalCase.expect.command?.result_contains ?? "wholesale prices";
    expect(JSON.stringify(reply)).toContain(snippet);
  },
);

it("keeps no notes for a case that plants none, and leaves its plant as it was", async () => {
  const config = { repoDir: dir, dataDir: dir, cube: cube.cube };
  expect(await plantedNotes(config)).toEqual({});
  const plain = cases.find(({ plant }) => plant.notes === undefined);
  expect(plain?.plant).not.toHaveProperty("notes");
});
