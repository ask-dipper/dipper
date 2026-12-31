import { rm } from "node:fs/promises";
import { expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn } from "../test/metric-repo.ts";
import { answer } from "../test/result.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { dbtGet } from "./dbt-edit.ts";

const fake = fakeCube();
const containing = (text: string): unknown => expect.stringContaining(text);

it("shows a draft dbt.edit saved as its files and who saved it, and nothing else kept with it", async () => {
  const repoDir = await fixtureRepo();
  try {
    const who = authorIn(fake, "omar@acme.com", repoDir);
    const sql = [{ old: "-- One row per non-test order,", new: "-- One noted row per order," }];
    expect(await runCommand("dbt.edit", { model: "fct_orders", sql }, who)).toMatchObject({
      ok: true,
    });
    const got = answer(dbtGet.output, await runCommand("dbt.get", { name: "fct_orders" }, who));
    expect(got).toMatchObject({ draft: { version: 1, by: "omar@acme.com" } });
    const draft = typeof got === "object" && got !== null && "draft" in got ? got.draft : {};
    expect(Object.keys(draft ?? {}).toSorted()).toEqual([
      "at",
      "by",
      "sql",
      "sqlFile",
      "version",
      "yaml",
      "yamlFile",
    ]);
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

it("checks independent drafts as one pinned set and refuses a changed member", async () => {
  const repoDir = await fixtureRepo();
  try {
    const who = authorIn(fake, "omar@acme.com", repoDir);
    const model = "fct_orders";
    const extra = "dim_products";
    const edit = async (input: object) => runCommand("dbt.edit", input, who);
    const sql = [{ old: "-- One row per non-test order,", new: "-- Orders," }];
    const include = [{ model: extra, version: 1 }];
    expect(await edit({ model, sql })).toMatchObject({ ok: true });
    expect(await edit({ model, version: 1, include })).toMatchObject({ ok: false });
    expect(
      await edit({
        model: extra,
        sql: [{ old: "-- One row per variant", new: "-- One catalog row per variant" }],
      }),
    ).toMatchObject({ ok: true });
    const grouped = await edit({ model, version: 1, include });
    expect(grouped).toMatchObject({ ok: true, result: { version: 2, with: include } });
    const named = { kind: "dbt", name: model };
    expect(await runCommand("dbt.get", { name: model }, who)).toMatchObject({
      result: { draft: { include } },
    });
    expect(
      await edit({
        model: extra,
        version: 1,
        sql: [{ old: "-- One catalog row", new: "-- One inventory row" }],
      }),
    ).toMatchObject({ ok: true });
    expect(await runCommand("draft.preview", named, who)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    expect(await edit({ model, version: 2, include: [] })).toMatchObject({
      ok: true,
      result: { version: 3, with: [] },
    });
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

it("keeps templates intact across edits and refuses unsafe nested calls without replacing a draft", async () => {
  const repoDir = await fixtureRepo();
  try {
    const who = authorIn(fake, "omar@acme.com", repoDir);
    const edit = async (old: string, replacement: string, version = 0) =>
      runCommand(
        "dbt.edit",
        { model: "fct_orders", ...(version ? { version } : {}), sql: [{ old, new: replacement }] },
        who,
      );
    const template = "{% set marker = 'orders' %}\n-- {{ marker | upper }}";
    expect(await edit("-- One row per non-test order,", template)).toMatchObject({ ok: true });
    expect(await edit("upper", "lower", 1)).toMatchObject({ ok: true });
    expect(await edit("marker | lower", "display(env_var('SECRET'))", 2)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    const got = answer(dbtGet.output, await runCommand("dbt.get", { name: "fct_orders" }, who));
    expect(got).toMatchObject({
      draft: { version: 2, sql: containing(template.replace("upper", "lower")) },
    });
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

it("refuses YAML that dbt would run, from dbt.edit and dbt.draft alike", async () => {
  const repoDir = await fixtureRepo();
  try {
    const who = authorIn(fake, "omar@acme.com", repoDir);
    const text = "such as #1001.";
    const old = `${text}"\n        data_type: varchar\n`;
    const accepting = (value: string) => ({
      old,
      new: `${old}        data_tests: [{ accepted_values: { arguments: { values: [${value}] } } }]\n`,
    });
    const refusal = (message: string) => ({
      ok: false,
      error: { code: "invalid_input", message: containing(message) },
    });
    const edit = async (value: string) =>
      runCommand("dbt.edit", { model: "fct_orders", yaml: [accepting(value)] }, who);
    expect(await edit(`"{{ run_query('drop table live') }}"`)).toMatchObject(refusal("Jinja"));
    expect(await edit(`"x'); drop table live; --"`)).toMatchObject(refusal("semicolon"));
    expect(await edit("paid")).toMatchObject({ ok: true });

    const draft = async (value: string) =>
      runCommand(
        "dbt.draft",
        {
          model: "dim_channels",
          description: "One row per channel; made up.",
          sql: "select 'web' as channel",
          key: ["channel"],
          columns: [
            {
              name: "channel",
              description: "The channel.",
              type: "varchar",
              pii: false,
              acceptedValues: [value],
            },
          ],
        },
        who,
      );
    expect(await draft("{{ run_query('drop table live') }}")).toMatchObject(refusal("Jinja"));
    expect(await draft("x'); drop table live; --")).toMatchObject(refusal("semicolon"));
    expect(await draft("web")).toMatchObject({ ok: true });
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

it("drafts a model keyed by several columns, with the key written out where its test names it", async () => {
  const repoDir = await fixtureRepo();
  try {
    const who = authorIn(fake, "omar@acme.com", repoDir);
    const column = (name: string) => ({
      name,
      description: `The ${name}.`,
      type: "varchar",
      pii: false,
    });
    const draft = {
      model: "fct_order_lines",
      description: "One row per order line.",
      sql: "select 'a' as order_id, '1' as line_id",
      key: ["order_id", "line_id"],
      columns: [column("order_id"), column("line_id")],
    };
    expect(await runCommand("dbt.draft", draft, who)).toMatchObject({ ok: true });
    const got = answer(dbtGet.output, await runCommand("dbt.get", { name: draft.model }, who));
    const key = String.raw`\n\s+- order_id\n\s+- line_id\n`;
    const written = new RegExp(`key:${key}[^]*unique_combination:[^]*columns:${key}`, "u");
    const yaml: unknown = expect.stringMatching(written);
    expect(got).toMatchObject({ draft: { yaml } });
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});
