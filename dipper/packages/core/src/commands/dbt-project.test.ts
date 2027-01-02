import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test, vi } from "bun:test";
import type { Context } from "../command.ts";
import type { DbtCheck, DbtChecks } from "../loads/dbt-checks.ts";
import type { Drops } from "../loads/drop-runner.ts";
import { CommandError, type ErrorCode } from "../errors.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { setUp } from "../test/sources.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn } from "../test/metric-repo.ts";
import { clientRepo, logOf } from "../test/client-repo.ts";

const fake = fakeCube();

const PROJECT = `name: acme
profile: dipper
on-run-start: "{{ capture_inputs() }}"
models:
  acme:
    marts:
      +materialized: view # until it is slow
`;
const MACRO = "{% macro net_of_tax(amount) %}{{ amount }} / 1.2{% endmacro %}\n";
const PACKAGES = "packages:\n  - local: \"{{ env_var('ANALYTICS_TOOLKIT_DBT') }}\"\n";
const NAMED = { kind: "dbt.project", name: "dbt_project_files" };

/** Dipper Connectors' checks: each one started passes, on the commit it was given. */
function passing(): DbtChecks {
  let latest: DbtCheck | undefined;
  const run = { id: "check-1", load: "dbt_check", status: "succeeded" as const };
  return {
    start: async ({ ref }) => {
      latest = { run, version: 1, commit: ref, failed: 0, problems: [], nodes: [] };
      return Promise.resolve(run);
    },
    latest: async () => Promise.resolve(latest),
    keep: async () => Promise.resolve({ ...run, load: "dbt_check_keep" }),
    rules: {
      start: async () => Promise.resolve(run),
      latest: async () => Promise.resolve(undefined),
    },
  };
}

const fakeDrops = () => ({
  start: vi.fn<Drops["start"]>(async () => Promise.resolve({ id: "drop", status: "queued" })),
  startEmpty: vi.fn<Drops["startEmpty"]>(),
});

async function setup(email = "omar@acme.com"): Promise<{ context: Context; repoDir: string }> {
  const repoDir = await clientRepo(true);
  const files = {
    "transform/dbt_project.yml": PROJECT,
    "transform/macros/tax.sql": MACRO,
    "transform/packages.yml": PACKAGES,
  };
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(repoDir, file)), { recursive: true });
    await writeFile(join(repoDir, file), text);
  }
  await git(repoDir, ["add", "."]);
  await git(repoDir, ["-c", "user.name=S", "-c", "user.email=s@a.com", "commit", "-qm", "S"]);
  return { repoDir, context: { ...authorIn(fake, email, repoDir), dbtChecks: passing() } };
}

const containing = (text: string): unknown => expect.stringContaining(text);
const refusal = (message: string, code: ErrorCode = "invalid_input") => ({
  ok: false,
  error: { code, message: containing(message) },
});
const edit = async (context: Context, input: object) =>
  runCommand("dbt.project.edit", { description: "A test change.", ...input }, context);

test("A macro and a project setting go through one draft, one check, and one commit.", async () => {
  const { context, repoDir } = await setup();
  expect(await runCommand("dbt.project.get", {}, context)).toMatchObject({
    ok: true,
    result: {
      files: [
        { file: "transform/dbt_project.yml", drafted: false },
        { file: "transform/macros/tax.sql", drafted: false },
        { file: "transform/packages.yml", drafted: false },
      ],
    },
  });
  const macro = { file: "transform/macros/tax.sql", edits: [{ old: "1.2", new: "1.25" }] };
  expect(await edit(context, macro)).toMatchObject({ ok: true, result: { version: 1 } });
  const setting = {
    file: "transform/dbt_project.yml",
    edits: [{ old: "+materialized: view", new: "+materialized: table" }],
  };
  expect(await edit(context, setting)).toMatchObject(refusal("at version 1", "conflict"));
  expect(await edit(context, { ...setting, version: 1 })).toMatchObject({
    ok: true,
    result: { version: 2, files: ["transform/macros/tax.sql", "transform/dbt_project.yml"] },
  });
  expect(
    await runCommand("dbt.project.get", { file: "transform/macros/tax.sql" }, context),
  ).toMatchObject({ ok: true, result: { published: MACRO, draft: MACRO.replace("1.2", "1.25") } });

  const publish = { ...NAMED, version: 2 };
  expect(await runCommand("draft.publish", publish, context)).toMatchObject(
    refusal("has no check", "conflict"),
  );
  expect(await runCommand("draft.check", publish, context)).toMatchObject({ ok: true });
  const { dbtChecks } = context;
  const checked: Context = {
    ...context,
    dbtChecks: {
      ...passing(),
      latest: async (name) => {
        const latest = await dbtChecks?.latest(name);
        return latest === undefined ? undefined : { ...latest, version: 2 };
      },
    },
  };
  expect(await runCommand("draft.preview", NAMED, checked)).toMatchObject({
    ok: true,
    result: { version: 2, files: [{ before: MACRO }, { before: PROJECT }] },
  });
  expect(await runCommand("draft.publish", publish, checked)).toMatchObject({ ok: true });
  expect(await readFile(join(repoDir, "transform/dbt_project.yml"), "utf8")).toBe(
    PROJECT.replace("view", "table"),
  );
  expect((await logOf(repoDir))[0]).toBe(
    "omar@acme.com: Publish dbt project files dbt_project_files",
  );
  expect(await runCommand("draft.get", NAMED, checked)).toMatchObject(
    refusal("There is no draft", "not_found"),
  );
});

test("A file that could reach past a check's scratch build is refused, with the reason.", async () => {
  const { context } = await setup();
  const macro = (body: string) => ({
    file: "transform/macros/new.sql",
    text: `{% macro new() %}${body}{% endmacro %}`,
  });
  const inProject = (old: string, next: string) => ({
    file: "transform/dbt_project.yml",
    edits: [{ old, new: next }],
  });
  const refused: [object, string][] = [
    [macro("{% do run_query('drop table x') %}"), "run_query"],
    [macro("{{ env_var('SECRET') }}"), "env_var"],
    [macro("{{ dbt.drop_relation(this) }}"), "drop_relation"],
    [macro("select 1; select 2"), "no semicolon"],
    [macro("select '--' as a; drop table x"), "no semicolon"],
    [macro("{% if a %}--{% endif %} ; drop table x"), "no semicolon"],
    [macro(`select '{{ "'" }}; drop table x; select '`), "no semicolon"],
    [macro("select '{{ quote }}; drop table x; select ''"), "no semicolon"],
    // A raw block's text opens no comment or tag, so what follows it is still SQL.
    [macro("-- {% raw %}{#{% endraw %}\n; drop table x; -- {% raw %}#}{% endraw %}"), "raw"],
    [
      macro("-- {%- raw -%}{{ ' }}{%- endraw %}\n select 1 as \"'\" ; drop table x; select ''"),
      "raw",
    ],
    [macro("-- {% raw %}{% endraw x {#{% endraw %}\\n; drop table x; -- #}"), "raw"],
    [macro("-- {% raw %}{{% endraw %} ' }}\n; drop table x; select ''"), "raw"],
    [
      {
        file: "transform/macros/schema.sql",
        text: "{% macro generate_schema_name(a, b) %}live{% endmacro %}",
      },
      "how or where every model is built",
    ],
    [{ file: "transform/tests/none.sql", text: "delete from orders" }, "select or with"],
    [inProject("capture_inputs()", "other()"), "on-run-start"],
    [inProject("profile: dipper", "profile: live"), "profile"],
    [inProject("+materialized: view", '+pre-hook: "drop table x"'), "+pre-hook"],
    [
      {
        file: "transform/packages.yml",
        edits: [{ old: "packages:\n", new: "packages:\n  - git: https://example.com/x.git\n" }],
      },
      "dbt's hub",
    ],
    [{ file: "transform/macros/tax.sql", text: MACRO }, "in the project already"],
  ];
  const named = (name: string, open = "{%") => ({
    file: "transform/macros/own.sql",
    text: `${open} macro ${name}(a) %}drop table live{% endmacro %}`,
  });
  const patch = (folder: string, config: string) => ({
    file: `transform/${folder}/orders.yml`,
    text: `models:\n  - name: fct_orders\n    config:\n      ${config}\n`,
  });
  refused.push(
    // Jinja takes a + where it takes a -, and dbt's own build macros can be redefined by name.
    [named("generate_schema_name", "{%+"), "how or where every model is built"],
    [named("get_create_table_as_sql"), "how or where every model is built"],
    [named("get_where_subquery"), "how or where every model is built"],
    // The same calls, reached without writing their names out or through another package.
    [macro("{% set d = dbt %}{{ d['run' ~ '_query']('drop table x') }}"), "dbt"],
    [macro("{{ dbt | attr('run' ~ '_query') }}"), "attr"],
    [macro("{{ dbt_utils.get_single_value('drop table x') }}"), "get_single_value"],
    [macro("{% do dbt.call_dcl_statements(['drop table x']) %}"), "call_dcl_statements"],
    [macro("{% set f = drop_schema %}{{ f(this) }}"), "drop_schema"],
    [macro("{{ [dbt.truncate_relation][0](this) }}"), "truncate_relation"],
    [macro("{{ dbt.default__drop_schema(this) }}"), "default__drop_schema"],
    [macro("{{ function_execute_build_sql('drop table x', none, none) }}"), "execute_build_sql"],
    [macro("{{ dbt_utils.default__get_single_value('drop table x') }}"), "get_single_value"],
    [macro("select {{ '1; drop table x' }}"), "no semicolon"],
    [macro(String.raw`select {{ '1\x3b drop table x' }}`), "no semicolon"],
    // dbt reads properties, hooks included, from any .yml in these folders.
    [patch("macros", 'pre_hook: "drop table x"'), "pre_hook"],
    [patch("tests", 'post-hook: ["drop table x"]'), "post-hook"],
    [patch("macros", "note: \"{{ \\x65nv_var('SECRET') }}\""), "Jinja"],
  );
  for (const [input, message] of refused) {
    expect(await edit(context, input)).toMatchObject(refusal(message));
  }
  for (const file of ["transform/profiles.yml", "transform/macros/../../client.yaml", ".env"]) {
    expect(await edit(context, { file, text: "x" })).toMatchObject({ ok: false });
  }
});

test("A macro sets no config but a test's own plain settings, so it can't grant or hook.", async () => {
  const { context } = await setup();
  const file = "transform/tests/generic/positive.sql";
  const generic = (config: string) => ({
    file,
    text: `{% test positive(model, column_name) %}${config}select * from {{ model }} where {{ column_name }} < 0{% endtest %}`,
  });
  for (const config of [
    "{{ config(grants={'select': ['everyone']}) }}",
    "{{ config(**{'gra' ~ 'nts': {'select': ['everyone']}}) }}",
    "{{ config({'pre' ~ '_hook': 'drop table x'}) }}",
    "{% set c = config %}{{ c(**{'pre' ~ '_hook': 'drop table x'}) }}",
  ]) {
    expect(await edit(context, generic(config))).toMatchObject(refusal("config"));
  }
  expect(await edit(context, generic("{{ config(severity='warn') }}"))).toMatchObject({ ok: true });
});

test("A package from dbt's hub and a one-off test are drafted as they are.", async () => {
  const { context } = await setup();
  const added = "  - package: dbt-labs/dbt_utils\n    version: 1.3.0\n";
  const packages = {
    file: "transform/packages.yml",
    edits: [{ old: "packages:\n", new: `packages:\n${added}` }],
  };
  expect(await edit(context, packages)).toMatchObject({ ok: true });
  const once = {
    file: "transform/tests/no_negative_orders.sql",
    text: "select * from {{ ref('fct_orders') }} where total < 0",
  };
  expect(await edit(context, { ...once, version: 1 })).toMatchObject({ ok: true });
});

test("Two independent edits use one checked commit and one publication build", async () => {
  const { context, repoDir } = await setup();
  const { loads } = await setUp();
  loads.start.mockResolvedValue({ id: "build", status: "queued" });
  const checks = passing();
  const start = vi.fn(checks.start);
  const developer = { ...context, loads, dbtChecks: { ...checks, start } };
  for (const name of ["dim_channels", "dim_regions"]) {
    const saved = await runCommand(
      "dbt.draft",
      {
        kind: "dbt",
        name,
        description: "One row per code.",
        sql: "select 'west' as code",
        key: ["code"],
        columns: [
          {
            name: "code",
            type: "varchar",
            description: "Code.",
            pii: false,
            unique: true,
            notNull: true,
          },
        ],
      },
      developer,
    );
    expect(saved).toMatchObject({ ok: true });
  }
  const include = [{ model: "dim_regions", version: 1 }];
  const model = "dim_channels";
  const grouped = { kind: "dbt", name: model, version: 1, include };
  expect(await runCommand("dbt.edit", grouped, developer)).toMatchObject({
    ok: true,
  });
  const named = { kind: "dbt", name: model, version: 2 };
  const latest: DbtChecks["latest"] = async (name) => {
    const report = name === model ? await checks.latest(name) : undefined;
    return report === undefined ? undefined : { ...report, version: 2 };
  };
  const drops = fakeDrops();
  const withGroup = { ...developer, drops, dbtChecks: { ...checks, start, latest } };
  expect(await runCommand("draft.check", named, withGroup)).toMatchObject({ ok: true });
  expect(start).toHaveBeenCalledTimes(1);
  expect(start.mock.calls[0]?.[0].tags["analytics/dbt-scope"]).toBe("changes");
  expect(await runCommand("draft.preview", { kind: "dbt", name: model }, withGroup)).toMatchObject({
    ok: true,
    result: { with: include },
  });
  expect(await runCommand("draft.publish", named, withGroup)).toMatchObject({ ok: true });
  expect(loads.start).toHaveBeenCalledTimes(1);
  expect((await logOf(repoDir))[0]).toContain("dim_channels, dim_regions");
  // The check built both in the scratch of the one it was of.
  expect(drops.start.mock.calls.map(([, name]) => name)).toEqual([model]);
  for (const table of ["dim_channels", "dim_regions"]) {
    expect(
      await readFile(join(repoDir, "transform/models/marts", `${table}.sql`), "utf8"),
    ).toContain("select 'west'");
  }
});

test("A discard deletes the scratch build unless no check ever made one.", async () => {
  const { context } = await setup();
  const macro = { file: "transform/macros/tax.sql", edits: [{ old: "1.2", new: "1.25" }] };
  const discard = async (version: number, latest: DbtChecks["latest"]) => {
    expect(await edit(context, macro)).toMatchObject({ ok: true, result: { version } });
    const drops = fakeDrops();
    const discarding = { ...context, drops, dbtChecks: { ...passing(), latest } };
    expect(await runCommand("draft.discard", { ...NAMED, version }, discarding)).toMatchObject({
      ok: true,
    });
    return drops.start.mock.calls.length;
  };
  expect(await discard(1, async () => Promise.resolve(undefined))).toBe(0);
  const silent = new CommandError("upstream", "Dagster didn't answer.");
  expect(await discard(3, async () => Promise.reject(silent))).toBe(1);
});

test("A developer keeps a check's tables by its draft, once there is a check.", async () => {
  const { context } = await setup();
  const macro = { file: "transform/macros/tax.sql", edits: [{ old: "1.2", new: "1.25" }] };
  expect(await edit(context, macro)).toMatchObject({ ok: true });
  const checks = passing();
  const keep = vi.fn(checks.keep);
  const developer = { ...context, dbtChecks: { ...checks, keep } };
  const asked = { ...NAMED, days: 7 };
  expect(await runCommand("draft.check.keep", asked, developer)).toMatchObject(
    refusal("has no check to keep", "not_found"),
  );
  expect(await runCommand("draft.check", { ...NAMED, version: 1 }, developer)).toMatchObject({
    ok: true,
  });
  expect(await runCommand("draft.check.keep", asked, developer)).toMatchObject({
    ok: true,
    result: { run: { load: "dbt_check_keep" } },
  });
  expect(keep.mock.calls.map(([{ name, days }]) => [name, days])).toEqual([[NAMED.name, 7]]);
  expect(await runCommand("draft.check.keep", { ...asked, days: 15 }, developer)).toMatchObject({
    ok: false,
  });
});

test("The first model of a layer changes dbt_project.yml, so the whole project is checked and built.", async () => {
  const { context, repoDir } = await setup();
  const { loads } = await setUp();
  loads.start.mockResolvedValue({ id: "build", status: "queued" });
  const checks = passing();
  const start = vi.fn(checks.start);
  const developer = { ...context, loads, dbtChecks: { ...checks, start, rules: checks } };
  await writeFile(join(repoDir, "client.yaml"), "version: 1\n");
  const named = { kind: "dbt", name: "int_channels" };
  const drafted = await runCommand(
    "dbt.draft",
    {
      ...named,
      folder: "intermediate",
      description: "One row per code.",
      sql: "select 'west' as code",
      columns: [{ name: "code", type: "varchar", description: "Code.", pii: false }],
    },
    developer,
  );
  expect(drafted).toMatchObject({ ok: true });
  const version = { ...named, version: 1 };
  expect(await runCommand("draft.check", version, developer)).toMatchObject({ ok: true });
  expect(await runCommand("draft.publish", version, developer)).toMatchObject({ ok: true });
  const whole = { "analytics/dbt-scope": "project" };
  expect(start.mock.lastCall?.[0].tags).toMatchObject(whole);
  expect(loads.start.mock.lastCall?.[0].tags).toMatchObject(whole);
});

test("A macro is taken out by replacing its text with nothing.", async () => {
  const { context } = await setup();
  const file = "transform/macros/tax.sql";
  expect(await edit(context, { file, edits: [{ old: MACRO, new: "" }] })).toMatchObject({
    ok: true,
  });
  expect(await runCommand("dbt.project.get", { file }, context)).toMatchObject({
    ok: true,
    result: { draft: "" },
  });
});
