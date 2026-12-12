import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import * as parser from "../parse.ts";
import { readModel, runnableMemberOf } from "./model.ts";

it("prefers a public measure to a dimension and skips private measures", () => {
  expect(
    runnableMemberOf({
      name: "orders",
      measures: [{ name: "cost", public: false }, { name: "count" }],
      dimensions: [{ name: "region" }],
    }),
  ).toEqual({ measures: ["orders.count"], limit: 1 });
});

it("has no check when the cube has only a hidden measure, a public key, and a segment", () => {
  expect(
    runnableMemberOf({
      name: "lookup",
      measures: [{ name: "count", public: false }],
      dimensions: [{ name: "id", primary_key: true, public: true }],
      segments: [{ name: "active" }],
    }),
  ).toBeUndefined();
});

it("attaches the source after copying the cubes so a clone never repeats a whole file per cube", async () => {
  await using repo = await mkdtempDisposable(join(tmpdir(), "dipper-model-"));
  const file = "model/cubes/sales.yml";
  const text = "cubes: [{ name: orders }, { name: customers }]";
  await mkdir(join(repo.path, "model/cubes"), { recursive: true });
  await writeFile(join(repo.path, file), text);
  const clone = vi.spyOn(globalThis, "structuredClone");
  const first = await readModel(repo.path);
  expect(first).toEqual([
    { file, text, cube: { name: "orders" } },
    { file, text, cube: { name: "customers" } },
  ]);
  expect(await readModel(repo.path)).toEqual(first);
  expect(clone).not.toHaveBeenCalledWith(
    expect.arrayContaining([expect.objectContaining({ text })]),
  );
});

it("reuses unchanged model files without sharing mutations or draft edits", async () => {
  await using repo = await mkdtempDisposable(join(tmpdir(), "dipper-model-"));
  const file = "model/cubes/orders.yml";
  const live = "cubes: [{ name: orders }]";
  const edit = "cubes: [{ name: edited }]";
  await mkdir(join(repo.path, "model/cubes"), { recursive: true });
  await writeFile(join(repo.path, file), live);
  const parse = vi.spyOn(parser, "checkYaml");
  const [first] = await readModel(repo.path);
  if (first === undefined) {
    throw new Error("Expected one cube");
  }
  first.cube.name = "changed";
  expect(await readModel(repo.path)).toMatchObject([{ cube: { name: "orders" } }]);
  expect(parse).toHaveBeenCalledOnce();
  expect(await readModel(repo.path, new Map([[file, edit]]))).toMatchObject([
    { text: edit, cube: { name: "edited" } },
  ]);
  expect(await readModel(repo.path)).toMatchObject([{ text: live, cube: { name: "orders" } }]);
  await writeFile(join(repo.path, file), "cubes: [");
  expect(await rejectionOf(readModel(repo.path))).toMatchObject({ code: "invalid_file" });
});
