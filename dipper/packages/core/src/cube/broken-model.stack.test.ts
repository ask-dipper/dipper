// What one cube file that isn't valid YAML does to the real Cube in the local stack: it stops every
// query, as `dipper validate` warns. The file is only in a draft, so the live model keeps running.
import { expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { contextFor } from "../context.ts";
import { withCubeDraft } from "../model/cube-draft.ts";
import { stackConfig } from "../test/stack.ts";
import { loadMembers } from "./client.ts";
import { refusesModel } from "./request.ts";

const GROUPS = ["everyone"];

it("answers for no cube while one file of the model can't be parsed", async () => {
  const context = await contextFor(stackConfig, "dev@acme.com", {
    name: "cli",
    via: "process",
    scope: "write",
  });
  const broken = { file: "model/cubes/stack_test_broken.yml", text: "cubes: [\n" };
  await withCubeDraft(context, broken, async (cube) => {
    expect(await refusesModel(cube, GROUPS)).toBe(true);
    expect((await rejectionOf(loadMembers(cube, GROUPS))).message).toContain("stack_test_broken");
  });
  expect(await refusesModel(context.cube, GROUPS)).toBe(false);
  expect((await loadMembers(context.cube, GROUPS)).has("orders.count")).toBe(true);
});
