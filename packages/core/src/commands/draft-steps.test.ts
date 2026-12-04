// draft.preview and draft.publish, which serve every kind of versioned draft in place of each
// kind's own preview and publish commands, over a made-up client repo and a fake Cube. Each kind's
// own tests cover what its preview returns and what its publish does.
import { describe, expect, it } from "vitest";
import type { Context } from "../command.ts";
import { commands, runCommand } from "../registry.ts";
import { authorIn, BIG, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube(resetCube);

/** Omar, a developer, and Nia, an admin with the viewer role, sharing a new repo's drafts. */
async function people(): Promise<{ omar: Context; nia: Context }> {
  const repoDir = await repoWithModel();
  return {
    omar: authorIn(fake, "omar@acme.com", repoDir),
    nia: authorIn(fake, "nia@acme.com", repoDir),
  };
}

/** Cube, once it can run the cube's first metric. */
function cubeRuns(): void {
  fake.replies.push({
    annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
    data: [{ "orders.count": 1 }],
  });
}

describe("draft.preview and draft.publish", () => {
  it("take the place of each kind's own preview and publish commands", () => {
    const names = commands.map(({ name }) => name);
    expect(names).toEqual(expect.arrayContaining(["draft.preview", "draft.publish"]));
    const kinds = ["metric", "segment", "dimension", "cube", "cube.access", "cube.view", "dbt"];
    const removed = [...kinds, "source.pipe"].flatMap((kind) => [
      `${kind}.preview`,
      `${kind}.publish`,
    ]);
    expect(names.filter((name) => removed.includes(name))).toEqual([]);
  });

  it("let an admin preview and publish who sees a cube, and nothing else", async () => {
    const { omar, nia } = await people();
    await runCommand("cube.access.draft", { cube: "orders", groups: ["finance"] }, nia);
    const named = { kind: "cube.access", name: "orders" };
    await expect(runCommand("draft.preview", named, nia)).resolves.toMatchObject({
      ok: true,
      result: { groups: ["finance"], loses: ["everyone"], version: 1 },
    });
    cubeRuns();
    await expect(runCommand("draft.publish", { ...named, version: 1 }, nia)).resolves.toMatchObject(
      { ok: true, result: { groups: ["finance"] } },
    );
    await runCommand("metric.draft", BIG, omar);
    const metric = { kind: "metric", name: "orders.big_orders" };
    for (const command of ["draft.preview", "draft.publish"]) {
      await expect(runCommand(command, metric, nia)).resolves.toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
    }
  });

  it("refuses a preview of a kind that has none, saying what shows it instead", async () => {
    const { omar } = await people();
    await expect(
      runCommand("draft.preview", { kind: "source.pipe", name: "helpdesk" }, omar),
    ).resolves.toEqual({
      ok: false,
      error: {
        code: "invalid_input",
        message: "A source.pipe draft has no preview: draft.check.get shows what its check loaded.",
      },
    });
    await expect(
      runCommand("draft.preview", { kind: "dimension", name: "orders.channel" }, omar),
    ).resolves.toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("refuses a field the kind doesn't take", async () => {
    const { omar } = await people();
    await expect(
      runCommand(
        "draft.preview",
        { kind: "cube", name: "refunds", compare: ["orders.count"] },
        omar,
      ),
    ).resolves.toEqual({
      ok: false,
      error: { code: "invalid_input", message: "compare is for a metric draft only." },
    });
    await expect(
      runCommand(
        "draft.publish",
        { kind: "metric", name: "orders.big_orders", version: 1, pii: {} },
        omar,
      ),
    ).resolves.toEqual({
      ok: false,
      error: { code: "invalid_input", message: "pii is for a source.pipe draft only." },
    });
  });

  it("publishes a dbt model or a pipe only at a version named, and a pipe only with pii", async () => {
    const { omar } = await people();
    for (const input of [
      { kind: "dbt", name: "fct_refunds" },
      { kind: "source.pipe", name: "helpdesk", pii: {} },
      { kind: "source.pipe", name: "helpdesk", version: 1 },
    ]) {
      await expect(runCommand("draft.publish", input, omar)).resolves.toMatchObject({
        ok: false,
        error: { code: "invalid_input" },
      });
    }
  });
});

describe("draft.check and draft.check.get", () => {
  it("take the place of each kind's own check commands", () => {
    const names = commands.map(({ name }) => name);
    expect(names).toEqual(expect.arrayContaining(["draft.check", "draft.check.get"]));
    const removed = ["dbt", "dbt.snapshot", "dbt.seed", "source.pipe"].flatMap((kind) => [
      `${kind}.check`,
      `${kind}.check.get`,
    ]);
    expect(names.filter((name) => removed.includes(name))).toEqual([]);
  });

  it("say what each checked kind's check does", () => {
    const check = commands.find(({ name }) => name === "draft.check")?.description;
    for (const said of ["A dbt model's", "A dbt snapshot", "A dbt seed", "A pipe loads"]) {
      expect(check).toContain(said);
    }
  });

  it("refuse a kind Pipelines doesn't check", async () => {
    const { omar } = await people();
    await runCommand("metric.draft", BIG, omar);
    const named = { kind: "metric", name: "orders.big_orders" };
    const refused = {
      ok: false,
      error: {
        code: "invalid_input",
        message: "A metric draft has no check: Cube runs it when it is previewed or published.",
      },
    };
    await expect(runCommand("draft.check", { ...named, version: 1 }, omar)).resolves.toEqual(
      refused,
    );
    await expect(runCommand("draft.check.get", named, omar)).resolves.toEqual(refused);
  });
});
