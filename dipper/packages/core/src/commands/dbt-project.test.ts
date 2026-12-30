import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test, vi } from "bun:test";
import type { Context } from "../command.ts";
import type { DbtCheck, DbtChecks } from "../loads/dbt-checks.ts";
import type { ErrorCode } from "../errors.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { scratchCommit } from "../repo/scratch.ts";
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
    rules: {
      start: async () => Promise.resolve(run),
      latest: async () => Promise.resolve(undefined),
    },
  };
}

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

test("A YAML file takes no new Jinja, second statement, or grant, which a check would run live.", async () => {
  const { context } = await setup();
  const { context: withVariable, repoDir } = await setup();
  const testOn = (folder: string, argument: string) => ({
    file: `transform/${folder}/orders.yml`,
    text: `models:\n  - name: fct_orders\n    data_tests:\n      - accepted_values:\n          arguments:\n            ${argument}\n`,
  });
  const grants = "+grants: { select: [everyone] }";
  const refused: [object, string][] = [
    ...["macros", "tests"].flatMap((folder): [object, string][] => [
      [testOn(folder, `values: ["{{ run_query('drop table x') }}"]`), "Jinja"],
      [testOn(folder, `values: ["\\x7b{ adapter.drop_schema('x') }}"]`), "Jinja"],
      [testOn(folder, `"{% do run_query('drop table x') %}": 1`), "Jinja"],
      // dbt renders text that looks like one of these calls as if it were in braces.
      [testOn(folder, `values: "env_var('SECRET')"`), "Jinja"],
      [testOn(folder, `values: "ref('a') ~ run_query('drop table x')"`), "Jinja"],
      [testOn(folder, `expression: "1); drop table x; --"`), "semicolon"],
      [
        {
          file: `transform/${folder}/orders.yml`,
          text: "models:\n  - name: fct_orders\n    config:\n      grants: { select: [everyone] }\n",
        },
        "config.grants",
      ],
    ]),
    [
      {
        file: "transform/dbt_project.yml",
        edits: [{ old: "+materialized: view", new: `+materialized: view\n      ${grants}` }],
      },
      "+grants",
    ],
    [
      {
        file: "transform/packages.yml",
        edits: [
          {
            old: "packages:\n",
            new: "packages:\n  - package: a/b\n    version: \"{{ env_var('SECRET') }}\"\n",
          },
        ],
      },
      "Jinja",
    ],
  ];
  for (const [input, message] of refused) {
    expect(await edit(context, input)).toMatchObject(refusal(message));
  }

  // One variable for another is a new one, however many there were.
  const file = "transform/dbt_project.yml";
  const vars = `${PROJECT}vars:\n  zone: "{{ env_var('ZONE') }}"\n`;
  await writeFile(join(repoDir, file), vars);
  const swap = { file, edits: [{ old: "ZONE", new: "SECRET" }] };
  expect(await edit(withVariable, swap)).toMatchObject(refusal("Jinja"));
  const other = { file, edits: [{ old: "+materialized: view", new: "+materialized: table" }] };
  expect(await edit(withVariable, other)).toMatchObject({ ok: true });
});

test("A test's properties name a model with ref, and keep the Jinja and grants they had.", async () => {
  const { context, repoDir } = await setup();
  const properties = `models:
  - name: fct_orders
    description: Paid orders; refunds are apart.
    data_tests:
      - relationships:
          arguments:
            to: ref('dim_customers')
            field: id
`;
  const file = "transform/tests/orders.yml";
  expect(await edit(context, { file, text: properties })).toMatchObject({ ok: true });

  const published = "transform/macros/orders.yml";
  const had = `models:
  - name: fct_orders
    config: { grants: { select: [analyst] } }
    data_tests:
      - in_zone: { zone: "{{ env_var('ZONE') }}" }
`;
  await writeFile(join(repoDir, published), had);
  expect(await runCommand("dbt.project.get", { file: published }, context)).toMatchObject({
    ok: true,
    result: { published: had },
  });
  // A test added above it moves the old one down, which changes nothing in it.
  const above = { old: "      - in_zone", new: "      - has_rows\n      - in_zone" };
  expect(await edit(context, { file: published, edits: [above], version: 1 })).toMatchObject({
    ok: true,
  });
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

test("A draft doesn't publish over a file that changed on main, and only developers have it.", async () => {
  const { context, repoDir } = await setup();
  const macro = { file: "transform/macros/tax.sql", edits: [{ old: "1.2", new: "1.25" }] };
  expect(await edit(context, macro)).toMatchObject({ ok: true });
  await writeFile(join(repoDir, macro.file), MACRO.replace("1.2", "1.3"));
  expect(await runCommand("draft.preview", NAMED, context)).toMatchObject(
    refusal("changed after the draft", "conflict"),
  );
  const viewer = { ...context, person: authorIn(fake, "sam@acme.com", repoDir).person };
  expect(await edit(viewer, macro)).toMatchObject(refusal("developer", "forbidden"));
});

test("Two independent edits use one checked commit and one publication build", async () => {
  const { context, repoDir } = await setup();
  const { loads } = await setUp();
  loads.start.mockResolvedValue({ id: "build", status: "queued" });
  const checks = passing();
  const start = vi.fn(checks.start);
  const developer = { ...context, loads, dbtChecks: { ...checks, start } };
  for (const model of ["dim_channels", "dim_regions"]) {
    const saved = await runCommand(
      "dbt.draft",
      {
        model,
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
  expect(await runCommand("dbt.edit", { model, version: 1, include }, developer)).toMatchObject({
    ok: true,
  });
  const named = { kind: "dbt", name: model, version: 2 };
  const latest: DbtChecks["latest"] = async (name) => {
    const report = await checks.latest(name);
    return report === undefined ? undefined : { ...report, version: 2 };
  };
  const withGroup = { ...developer, dbtChecks: { ...checks, start, latest } };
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
  for (const table of ["dim_channels", "dim_regions"]) {
    expect(
      await readFile(join(repoDir, "transform/models/marts", `${table}.sql`), "utf8"),
    ).toContain("select 'west'");
  }
});

test("Checking and publishing a seed both request only affected models", async () => {
  const { context } = await setup();
  const { loads } = await setUp();
  loads.start.mockResolvedValue({ id: "build", status: "queued" });
  const checks = passing();
  const start = vi.fn(checks.start);
  const developer = { ...context, loads, dbtChecks: { ...checks, start } };
  const named = { kind: "dbt.seed", name: "regions", version: 1 };
  expect(
    await runCommand(
      "dbt.seed.draft",
      {
        seed: "regions",
        description: "One row per region.",
        csv: "region\nwest\n",
        columns: [{ name: "region", type: "varchar", description: "Region.", pii: false }],
      },
      developer,
    ),
  ).toMatchObject({ ok: true });
  expect(await runCommand("draft.check", named, developer)).toMatchObject({ ok: true });
  expect(start.mock.calls[0]?.[0].tags["analytics/dbt-scope"]).toBe("changes");
  expect(await runCommand("draft.publish", named, developer)).toMatchObject({ ok: true });
  expect(loads.start.mock.calls[0]?.[0]).toMatchObject({
    load: "dbt_build",
    tags: { "analytics/dbt-scope": "changes" },
  });
});

test("Only a developer can check the prepared project, pinned to the commit they saw.", async () => {
  const { repoDir, loads, context } = await setUp();
  const build = {
    name: "dbt_build",
    title: "Build models",
    location: "dbt",
    schedules: [],
    settings: [],
  };
  loads.list.mockReset().mockResolvedValue([build]);
  const start = vi.fn<DbtChecks["start"]>().mockResolvedValue({ id: "trial", status: "queued" });
  const developer = { ...context, dbtChecks: { ...passing(), start } };
  const viewer = { ...developer, person: authorIn(fake, "sam@acme.com", repoDir).person };
  const list = async (as: Context) => runCommand("load.list", {}, as);
  const check = async (as: Context, commit: string) =>
    runCommand("dbt.project.check", { commit }, as);
  const before = await logOf(repoDir);
  const prepare = async (name: string) =>
    scratchCommit(repoDir, {
      files: [{ file: "transform/dbt_project.yml", text: `name: ${name}\n` }],
      branch: "dipper/project-check",
      message: "Check project",
      author: context.person.email,
    });

  expect(JSON.stringify(await list(developer))).not.toContain("projectCommit");
  const first = await prepare("first");
  expect(await list(developer)).toMatchObject({
    ok: true,
    result: { loads: [{ name: build.name, projectCommit: first }] },
  });
  expect(JSON.stringify(await list(viewer))).not.toContain(first);
  expect(await check(viewer, first)).toMatchObject(refusal("developer", "forbidden"));
  expect(
    await runCommand("dbt.project.publish", { commit: first, check: "run" }, viewer),
  ).toMatchObject(refusal("developer", "forbidden"));
  expect(await check(developer, "HEAD")).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
  const commit = await prepare("second");
  expect(await check(developer, first)).toMatchObject(refusal("load.list", "conflict"));
  expect(start).not.toHaveBeenCalled();
  const name = `project_${commit.slice(0, 20)}`;
  expect(await check(developer, commit)).toMatchObject({
    ok: true,
    result: { run: { id: "trial" }, commit, name },
  });
  expect(start).toHaveBeenCalledTimes(1);
  expect(start.mock.calls[0]?.[0]).toEqual({
    ref: commit,
    name,
    tags: {
      "dipper/started-by": context.person.email,
      "dipper/surface": "web",
      "dipper/dbt-draft": `project/${commit}`,
      "analytics/dbt-scope": "project",
    },
  });
  expect(loads.start).not.toHaveBeenCalled();
  expect(await logOf(repoDir)).toEqual(before);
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
