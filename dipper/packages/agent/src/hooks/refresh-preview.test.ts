// What a person is shown before Dipper saves a refresh rule: worked out again from the stack, and
// nothing at all when it isn't what lineage.refresh.preview last said.
import { liveStack, runCommand, startFakeCube, writeRefreshRepo, type Context } from "@dipper/core";
import { RefreshPreview } from "@dipper/core/browser";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { Value } from "typebox/value";
import { writePreview } from "../write-preview.ts";

let cube: Awaited<ReturnType<typeof startFakeCube>>;
let repoDir: string;

beforeAll(async () => {
  cube = await startFakeCube();
});
afterAll(() => {
  cube.close();
});
beforeEach(async () => {
  repoDir = await writeRefreshRepo(await mkdtemp(join(tmpdir(), "dipper-rule-")));
});

const AFTER_TOUCHPOINTS = { model: "fct_attribution", rule: { after: ["touchpoints_load"] } };

async function versionOf(context: Context, request: object): Promise<string> {
  const reply = await runCommand("lineage.refresh.preview", request, context);
  return Value.Parse(RefreshPreview, reply.ok ? reply.result : undefined).version;
}

test("shows what a rule changes, who it reaches, and which would show two ages", async () => {
  const { context } = await liveStack(cube, repoDir);
  const version = await versionOf(context, AFTER_TOUCHPOINTS);
  const input = { ...AFTER_TOUCHPOINTS, version };
  const { title, summary } = await writePreview(context, "lineage.refresh.apply", input);

  expect(title).toBe("fct_attribution");
  expect(summary).toStartWith(
    "Before: Automatic, after any load it reads\nAfter: After Touchpoints succeeds\n",
  );
  expect(summary).toMatch(/Can show two ages of the same data: .*Board/u);
  expect(summary).toContain("This lists only what you can open.");
});

test("shows nothing to approve for an old version, a refused rule or a stack that can't", async () => {
  const { context } = await liveStack(cube, repoDir);
  const shown = async (as: Context, input: object) =>
    (await writePreview(as, "lineage.refresh.apply", input)).summary;
  expect(await shown(context, { ...AFTER_TOUCHPOINTS, version: "old" })).toBeUndefined();

  const view = { model: "fct_recent", rule: { at: "06:00" } };
  expect(
    await shown(context, { ...view, version: await versionOf(context, view) }),
  ).toBeUndefined();

  const { context: old } = await liveStack(cube, repoDir, { held: null });
  const version = await versionOf(old, AFTER_TOUCHPOINTS);
  expect(await shown(old, { ...AFTER_TOUCHPOINTS, version })).toBeUndefined();
});
