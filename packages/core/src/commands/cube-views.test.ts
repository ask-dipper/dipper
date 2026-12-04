import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { viewDraftSummary } from "../cubes/summary.ts";
import { contextFor } from "../context.ts";
import { renameViewSources } from "../metrics/view-rename.ts";
import { viewReports } from "../model/view-check.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { cubeRuns, repoWithModel, resetCube } from "../test/metric-repo.ts";

const fake = fakeCube(resetCube);
const VIEW = {
  name: "orders_analysis",
  title: "Order analysis",
  description: "A selection of order measures.",
  groups: ["finance"],
  paths: [{ path: "orders", fields: [{ name: "count", alias: "order_count" }] }],
};
const NAMED = { view: VIEW.name };
const KEPT = { kind: "cube.view", name: VIEW.name };
const MULTI = {
  ...VIEW,
  paths: [
    ...VIEW.paths,
    { path: "visits", fields: [{ name: "sessions", alias: "visits_count" }] },
    { path: "products", fields: [{ name: "category" }] },
  ],
  multi_fact: {
    measures: [
      {
        name: "conversion_rate",
        description: "Orders divided by visits in the period.",
        sql: "1.0 * COALESCE({order_count}, 0) / NULLIF({visits_count}, 0)",
        format: "percent",
      },
    ],
  },
};
const [RATE] = MULTI.multi_fact.measures;

async function setup() {
  const repoDir = await repoWithModel();
  await writeFile(join(repoDir, "dipper.config.yaml"), "timezone: UTC\n");
  const context = await contextFor(
    { repoDir, cube: fake.cube, dataDir: join(repoDir, ".dipper") },
    "omar@acme.com",
    { name: "cli" },
  );
  return { repoDir, context, file: join(repoDir, "model/views/orders_analysis.yml") };
}

function shownInCube(): void {
  const name = "orders_analysis.order_count";
  cubeRuns(fake, name);
  fake.members.set(
    "everyone",
    (fake.members.get("everyone") ?? []).filter((member) => member.name !== name),
  );
  fake.members.set("finance", [{ name, kind: "measure" }]);
}

async function sharedModel(repoDir: string) {
  const visits = "model/cubes/visits.yml";
  const products = "model/cubes/products.yml";
  const original = await readFile(join(repoDir, visits), "utf8");
  await writeFile(
    join(repoDir, visits),
    `${original}    joins:\n      - { name: products, relationship: many_to_one }\n`,
  );
  const existing = await readFile(join(repoDir, products), "utf8");
  await writeFile(
    join(repoDir, products),
    `${existing}    dimensions:\n      - { name: category, type: string, sql: category }\n`,
  );
  return { visits, original };
}

const ViewFile = Type.Object({
  views: Type.Tuple([
    Type.Object({
      meta: Type.Record(Type.String(), Type.Unknown()),
      cubes: Type.Array(
        Type.Object({ join_path: Type.String(), includes: Type.Array(Type.Unknown()) }),
      ),
      measures: Type.Optional(Type.Array(Type.Record(Type.String(), Type.Unknown()))),
    }),
  ]),
});

/** The one view a managed view file defines. */
const viewIn = (text: string) => Value.Parse(ViewFile, parse(text)).views[0];

/** A drafted multi-fact view over visits and orders, and where its file goes. */
async function draftedMulti() {
  const { context, repoDir } = await setup();
  const { visits, original } = await sharedModel(repoDir);
  const draft = await runCommand("cube.view.draft", MULTI, context);
  if (!draft.ok) {
    throw new Error(draft.error.message);
  }
  const { definition } = Value.Parse(Type.Object({ definition: Type.String() }), draft.result);
  const file = `model/views/${VIEW.name}.yml`;
  return { context, repoDir, visits, original, draft: draft.result, definition, file };
}

describe("managed multi-fact views", () => {
  it("drafts a native ratio across the two facts", async () => {
    const { context, draft, definition } = await draftedMulti();
    expect(draft).toMatchObject({ multi_fact: MULTI.multi_fact });
    expect(viewIn(definition).measures).toEqual([
      {
        name: "conversion_rate",
        description: "Orders divided by visits in the period.",
        type: "number",
        multi_stage: true,
        format: "percent",
        sql: "1.0 * COALESCE({CUBE.order_count}, 0) / NULLIF({CUBE.visits_count}, 0)",
      },
    ]);
    await expect(viewDraftSummary(context, VIEW.name, 1)).resolves.toContain(
      "conversion_rate: 1.0 * COALESCE({order_count}, 0) / NULLIF({visits_count}, 0)",
    );
  });

  it("checks a drafted definition clean, and refuses a managed view that lost its shape", async () => {
    const { repoDir, definition, file } = await draftedMulti();
    expect(await viewReports(repoDir, new Map([[file, definition]]))).toEqual([
      { file, problems: [] },
    ]);
    const view = viewIn(definition);
    const malformed = stringify({
      views: [{ ...view, meta: { ...view.meta, dipper_multi_fact: false } }],
    });
    const report = await viewReports(repoDir, new Map([[file, malformed]]));
    expect(report[0]?.problems[0]).toContain("Invalid managed Cube view");
  });

  it("flags a source that no longer joins a shared dimension, or that narrows its access", async () => {
    const { repoDir, visits, original, definition, file } = await draftedMulti();
    const pathReports = await viewReports(
      repoDir,
      new Map([
        [file, definition],
        [visits, original],
      ]),
    );
    expect(pathReports[0]?.problems).toContain(
      `View ${VIEW.name}: visits no longer joins products as many-to-one or one-to-one.`,
    );
    const restricted = `${await readFile(join(repoDir, visits), "utf8")}    access_policy:\n      - { group: other, member_level: { includes: '*' } }\n`;
    const accessReports = await viewReports(
      repoDir,
      new Map([
        [file, definition],
        [visits, restricted],
      ]),
    );
    expect(accessReports[0]?.problems).toContain(
      `View ${VIEW.name}: finance can't query visits.sessions on its source cube.`,
    );
  });

  it("follows a source field's rename and keeps the view's public names", async () => {
    const { repoDir, definition, file } = await draftedMulti();
    await mkdir(join(repoDir, "model/views"), { recursive: true });
    await writeFile(join(repoDir, file), definition);
    const renamed = await renameViewSources(repoDir, {
      cube: "visits",
      member: "sessions",
      to: "visits",
    });
    const before = viewIn(definition);
    const after = viewIn(renamed[0]?.text ?? "");
    expect(after.cubes.find(({ join_path }) => join_path === "visits")?.includes).toEqual([
      { name: "visits", alias: "visits_count" },
    ]);
    expect(after.measures).toEqual(before.measures);
  });

  it("refuses to drop a measure that an app uses", async () => {
    const { context, repoDir, definition, file } = await draftedMulti();
    await mkdir(join(repoDir, "model/views"), { recursive: true });
    await writeFile(join(repoDir, file), definition);
    const app = join(repoDir, "apps/sales/app.yaml");
    await writeFile(
      app,
      (await readFile(app, "utf8")).replaceAll("orders.count", "orders_analysis.conversion_rate"),
    );
    const edit = await runCommand("cube.view.draft", { ...MULTI, multi_fact: {} }, context);
    expect(edit.ok ? "" : edit.error.message).toContain("the app sales");
  });

  it.each([
    [
      { ...RATE, sql: "{order_count} / NULLIF({category}, 0)" },
      "must calculate from the facts' selected measures",
    ],
    [{ ...RATE, sql: "{order_count} / NULLIF(cost, 0)" }, "conversion_rate reads cost."],
    [{ ...RATE, sql: "{order_count} || 'x'" }, "must calculate from the facts' selected measures"],
  ])(
    "refuses a view measure that reads more than the facts' measures: %j",
    async (measure, why) => {
      const { context, repoDir } = await setup();
      await sharedModel(repoDir);
      const draft = await runCommand(
        "cube.view.draft",
        { ...MULTI, multi_fact: { measures: [measure] } },
        context,
      );
      expect(draft.ok ? "" : draft.error.message).toContain(why);
    },
  );

  it("calculates several measures in any format, across more than two facts", async () => {
    const { context, repoDir } = await setup();
    await sharedModel(repoDir);
    await writeFile(
      join(repoDir, "model/cubes/refunds.yml"),
      [
        "cubes:",
        "  - name: refunds",
        "    sql_table: lake.marts.fct_refunds",
        "    joins:",
        "      - { name: products, relationship: one_to_one }",
        "    measures:",
        "      - { name: count, type: count }",
        "",
      ].join("\n"),
    );
    const [orders, visits, products] = MULTI.paths;
    const draft = await runCommand(
      "cube.view.draft",
      {
        ...MULTI,
        paths: [
          orders,
          visits,
          { path: "refunds", fields: [{ name: "count", alias: "refund_count" }] },
          products,
        ],
        multi_fact: {
          facts: 3,
          measures: [
            RATE,
            {
              name: "kept_orders",
              description: "Orders less refunds.",
              sql: "{order_count} - {refund_count}",
            },
            {
              name: "refunds_per_visit",
              description: "Refunds for each visit.",
              sql: "ROUND({refund_count} / NULLIF({visits_count}, 0), 2)",
              format: "currency",
            },
          ],
        },
      },
      context,
    );
    if (!draft.ok) {
      throw new Error(draft.error.message);
    }
    const { definition } = Value.Parse(Type.Object({ definition: Type.String() }), draft.result);
    const view = viewIn(definition);
    expect(view.meta).toMatchObject({ dipper_multi_fact: 3 });
    expect(view.measures?.map(({ name, format }) => [name, format])).toEqual([
      ["conversion_rate", "percent"],
      ["kept_orders", undefined],
      ["refunds_per_visit", "currency"],
    ]);
  });

  it("refuses a dimension selected directly on a fact cube and saves no draft", async () => {
    const { context, repoDir } = await setup();
    await sharedModel(repoDir);
    const visits = join(repoDir, "model/cubes/visits.yml");
    await writeFile(
      visits,
      `${await readFile(visits, "utf8")}    dimensions:\n      - { name: channel, type: string, sql: channel }\n`,
    );
    const draft = await runCommand(
      "cube.view.draft",
      {
        ...MULTI,
        paths: [
          MULTI.paths[0],
          {
            path: "visits",
            fields: [{ name: "sessions", alias: "visits_count" }, { name: "channel" }],
          },
          MULTI.paths[2],
        ],
      },
      context,
    );
    expect(draft).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    const message = draft.ok ? "" : draft.error.message;
    expect(message).toContain("visits.channel is a dimension on visits only.");
    expect(message).toContain("shared dimension cubes that every fact joins");
    await expect(runCommand("draft.list", { kind: "cube.view" }, context)).resolves.toMatchObject({
      ok: true,
      result: [],
    });
  });

  it("refuses a dimension cube that not every included fact joins and saves no draft", async () => {
    const { context, repoDir } = await setup();
    const products = join(repoDir, "model/cubes/products.yml");
    await writeFile(
      products,
      `${await readFile(products, "utf8")}    dimensions:\n      - { name: category, type: string, sql: category }\n`,
    );
    // orders joins products, visits does not.
    const draft = await runCommand("cube.view.draft", MULTI, context);
    expect(draft).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(draft.ok ? "" : draft.error.message).toContain(
      "visits no longer joins products as many-to-one or one-to-one.",
    );
    await expect(runCommand("draft.list", { kind: "cube.view" }, context)).resolves.toMatchObject({
      ok: true,
      result: [],
    });
  });

  it("refuses a dotted dimension path from one fact cube", async () => {
    const { context, repoDir } = await setup();
    await sharedModel(repoDir);
    const draft = await runCommand(
      "cube.view.draft",
      {
        ...MULTI,
        paths: [
          MULTI.paths[0],
          MULTI.paths[1],
          { path: "orders.products", fields: [{ name: "category" }] },
        ],
      },
      context,
    );
    expect(draft).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(draft.ok ? "" : draft.error.message).toContain(
      "Use standalone cube names for facts and shared dimensions.",
    );
  });

  it("flags a hand-edited managed multi-fact view that adds a dimension onto a fact cube", async () => {
    const { repoDir, definition, file } = await draftedMulti();
    const view = viewIn(definition);
    const edited = stringify({
      views: [
        {
          ...view,
          cubes: view.cubes.map((entry) =>
            entry.join_path === "orders"
              ? { ...entry, includes: [...entry.includes, { name: "email", meta: { pii: true } }] }
              : entry,
          ),
          access_policy: [
            {
              group: "finance",
              member_level: {
                includes: ["order_count", "visits_count", "category", "conversion_rate", "email"],
              },
            },
          ],
        },
      ],
    });
    const report = await viewReports(repoDir, new Map([[file, edited]]));
    expect(report[0]?.problems[0]).toContain("orders.email is a dimension on orders only.");
  });
});

describe("personal data in a view", () => {
  it("carries a source field's pii flag onto the view, so it stays masked there", async () => {
    const { context } = await setup();
    const draft = await runCommand(
      "cube.view.draft",
      { ...VIEW, paths: [{ path: "orders", fields: [{ name: "count" }, { name: "email" }] }] },
      context,
    );
    if (!draft.ok) {
      throw new Error(draft.error.message);
    }
    const { definition } = Value.Parse(Type.Object({ definition: Type.String() }), draft.result);
    expect(viewIn(definition).cubes[0]?.includes).toEqual([
      "count",
      { name: "email", meta: { pii: true } },
    ]);
  });

  it("refuses a hand-edited managed view that drops the flag", async () => {
    const { context, repoDir } = await setup();
    const draft = await runCommand(
      "cube.view.draft",
      { ...VIEW, paths: [{ path: "orders", fields: [{ name: "count" }, { name: "email" }] }] },
      context,
    );
    const { definition } = Value.Parse(
      Type.Object({ definition: Type.String() }),
      draft.ok ? draft.result : {},
    );
    const file = `model/views/${VIEW.name}.yml`;
    const unflagged = definition.replace(/\n\s+meta:\n\s+pii: true/, "");
    const report = await viewReports(repoDir, new Map([[file, unflagged]]));
    expect(report[0]?.problems).toContain(
      `View ${VIEW.name}: orders.email is personal data, so the view must flag it with meta: { pii: true }.`,
    );
  });
});

describe("managed Cube views", () => {
  it("keeps a private, versioned draft and publishes it only once checked", async () => {
    const { context, file } = await setup();
    await expect(runCommand("cube.view.draft", VIEW, context)).resolves.toMatchObject({
      ok: true,
      result: { version: 1, groups: ["finance"], changes: false },
    });
    await expect(readFile(file, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(runCommand("draft.get", KEPT, context)).resolves.toMatchObject({
      ok: true,
      result: { definition: VIEW, version: 1 },
    });
    await expect(runCommand("draft.list", { kind: "cube.view" }, context)).resolves.toMatchObject({
      ok: true,
      result: [{ name: VIEW.name, version: 1 }],
    });
    await expect(
      runCommand("draft.publish", { ...KEPT, version: 2 }, context),
    ).resolves.toMatchObject({ ok: false, error: { code: "conflict" } });
    shownInCube();
    await expect(runCommand("draft.preview", KEPT, context)).resolves.toMatchObject({
      ok: true,
      result: { name: VIEW.name, version: 1 },
    });
    await expect(readFile(file, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    shownInCube();
    await expect(
      runCommand("draft.publish", { ...KEPT, version: 1 }, context),
    ).resolves.toMatchObject({ ok: true, result: { name: VIEW.name, changes: false } });
    expect(viewIn(await readFile(file, "utf8")).cubes[0]?.includes).toEqual([
      { name: "count", alias: "order_count" },
    ]);
    await expect(runCommand("draft.list", { kind: "cube.view" }, context)).resolves.toMatchObject({
      ok: true,
      result: [],
    });
    await expect(
      runCommand("cube.view.draft", { ...VIEW, title: "New title" }, context),
    ).resolves.toMatchObject({ ok: true, result: { changes: true } });
    await expect(runCommand("draft.discard", KEPT, context)).resolves.toMatchObject({
      ok: true,
    });
    expect(parse(await readFile(file, "utf8"))).toMatchObject({
      views: [{ title: "Order analysis" }],
    });
  });

  it("refuses a view with broader access than its source, and does not save its draft", async () => {
    const { context } = await setup();
    const input = {
      ...VIEW,
      groups: ["everyone"],
      paths: [{ path: "orders", fields: [{ name: "cogs" }] }],
    };
    const drafted = await runCommand("cube.view.draft", input, context);
    expect(drafted.ok ? "" : drafted.error.message).toContain("everyone can't query orders.cogs");
    await expect(runCommand("draft.list", { kind: "cube.view" }, context)).resolves.toMatchObject({
      ok: true,
      result: [],
    });
  });

  it("keeps a draft when Cube exposes it to a group outside the view's audience", async () => {
    const { context, file } = await setup();
    await runCommand("cube.view.draft", VIEW, context);
    shownInCube();
    fake.members.get("everyone")?.push({ name: "orders_analysis.order_count", kind: "measure" });
    const published = await runCommand("draft.publish", { ...KEPT, version: 1 }, context);
    expect(published.ok ? "" : published.error.message).toContain("unexpectedly shows");
    await expect(readFile(file, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(runCommand("draft.get", KEPT, context)).resolves.toMatchObject({
      ok: true,
      result: { version: 1 },
    });
  });

  it("refuses to replace a measure an app uses with a dimension under the same name", async () => {
    const { context, repoDir } = await setup();
    await sharedModel(repoDir);
    await runCommand("cube.view.draft", VIEW, context);
    shownInCube();
    await expect(runCommand("draft.publish", KEPT, context)).resolves.toMatchObject({
      ok: true,
    });
    const app = join(repoDir, "apps/sales/app.yaml");
    await writeFile(
      app,
      (await readFile(app, "utf8")).replaceAll("orders.count", "orders_analysis.order_count"),
    );
    const replacement = {
      ...VIEW,
      paths: [
        { path: "orders", fields: [{ name: "count" }] },
        { path: "orders.products", fields: [{ name: "category", alias: "order_count" }] },
      ],
    };
    const edit = await runCommand("cube.view.draft", replacement, context);
    expect(edit).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(edit.ok ? "" : edit.error.message).toContain("the app sales");
  });

  it("refuses to drop a view or field when an app uses it", async () => {
    const { context, repoDir } = await setup();
    await runCommand("cube.view.draft", VIEW, context);
    shownInCube();
    await expect(runCommand("draft.publish", KEPT, context)).resolves.toMatchObject({
      ok: true,
    });
    const app = join(repoDir, "apps/sales/app.yaml");
    const before = await readFile(app, "utf8");
    await writeFile(app, before.replaceAll("orders.count", "orders_analysis.order_count"));
    const removed = await runCommand("cube.view.remove", NAMED, context);
    expect(removed.ok ? "" : removed.error.message).toContain("the app sales");
    const edit = await runCommand(
      "cube.view.draft",
      { ...VIEW, paths: [{ path: "orders", fields: [{ name: "count" }] }] },
      context,
    );
    expect(edit.ok ? "" : edit.error.message).toContain("the app sales");
  });
});
