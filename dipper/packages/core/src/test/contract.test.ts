// A workspace can pin the connector library separately, so Dipper reads each contract from
// OLDEST_TOOLKIT to NEWEST_CHECKED, and refuses an older one with the way to fix it.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { OLDEST_TOOLKIT } from "../toolkit/releases.ts";
import { contractProblems, JOBS_SINCE } from "./contract.ts";
import { releasedVersions, sortReleases, takeOutContract } from "./released-contracts.ts";

const ROOT = fileURLToPath(new URL("../../../..", import.meta.url));
/** A release whose contract the tests below change. */
const KNOWN = "8.1.0";

let work: string;
let checked: readonly string[];
let tooOld: string;

const contractOf = (version: string): string => join(work, version, "contract.json");

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "dipper-contracts-"));
  ({ checked, tooOld } = sortReleases(await releasedVersions()));
  for (const version of [tooOld, ...checked]) {
    takeOutContract(version, work);
  }
}, 60_000);

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

test("every release Dipper supports has all it uses", async () => {
  const problems = await Promise.all(
    checked.map(async (version) => [version, await contractProblems(contractOf(version), version)]),
  );
  expect(problems).toEqual(checked.map((version) => [version, []]));
}, 30_000);

describe("the releases these tests cover", () => {
  const RELEASES = ["7.2.0", "7.3.0", "8.0.0", "10.0.0", "9.0.0"];

  test("end at the newest one checked, so a new release can't fail them", () => {
    expect(sortReleases(RELEASES, "7.3.0", "8.0.0")).toEqual({
      tooOld: "7.2.0",
      checked: ["7.3.0", "8.0.0"],
      newer: ["9.0.0", "10.0.0"],
    });
  });

  test("need this clone's tags", () => {
    expect(() => sortReleases(["7.2.0", "7.3.0"], "7.3.0", "8.0.0")).toThrow(
      "lacks Dipper Connectors'",
    );
    expect(() => sortReleases([], "7.3.0", "8.0.0")).toThrow("lacks Dipper Connectors'");
  });

  test("start at a release", () => {
    expect(() => sortReleases(RELEASES, "7.4.0", "8.0.0")).toThrow(
      "OLDEST_TOOLKIT is 7.4.0, which Dipper Connectors hasn't released.",
    );
    expect(() => sortReleases(RELEASES, "11.0.0", "10.0.0")).toThrow(
      "OLDEST_TOOLKIT is 11.0.0, which Dipper Connectors hasn't released.",
    );
  });
});

test("only a toolkit from before a job was added may lack it", async () => {
  const path = join(work, "without-job.json");
  const text = readFileSync(contractOf(KNOWN), "utf8");
  writeFileSync(path, text.replaceAll('"source_drop": {', '"source_remove": {'));
  const since = { ...JOBS_SINCE, source_drop: "8.3.0" };
  const missing = "It has no source_drop job.";
  expect(await contractProblems(path, "8.2.0", since)).toEqual([]);
  expect(await contractProblems(path, "8.3.0", since)).toContain(missing);
  expect(await contractProblems(path, undefined, since)).toContain(missing);
});

test("the release before it is refused, naming the client's version and the oldest that works", async () => {
  const contract = contractOf(tooOld);
  writeFileSync(join(dirname(contract), "toolkit.env"), `TOOLKIT_VERSION=${tooOld}\n`);
  expect((await contractProblems(contract)).join("\n")).toContain(
    `Dipper Connectors ${tooOld}, and Dipper's source and load commands need ${OLDEST_TOOLKIT} or later`,
  );
});

describe("the lookup of a spreadsheet's tabs", () => {
  /** The contract of KNOWN with the lookup where later toolkits publish it, changed if asked. */
  const moved = (change: (text: string) => string = (text) => text): string => {
    const { google_sheets_tabs: lookup, ...rest } = Value.Parse(
      Type.Object(
        {
          google_sheets_tabs: Type.Object({ name: Type.String() }, { additionalProperties: true }),
        },
        { additionalProperties: true },
      ),
      JSON.parse(readFileSync(contractOf(KNOWN), "utf8")),
    );
    const { name, ...job } = lookup;
    const path = join(work, "source-jobs.json");
    const contract = { ...rest, source_jobs: { [name]: { source: "google_sheets", ...job } } };
    writeFileSync(path, change(JSON.stringify(contract)));
    return path;
  };

  test("is read from its own key, as released toolkits publish it", async () => {
    expect(readFileSync(contractOf(KNOWN), "utf8")).toContain('"google_sheets_tabs": {');
    expect(await contractProblems(contractOf(KNOWN), KNOWN)).toEqual([]);
  });

  test("is read from source_jobs", async () => {
    expect(await contractProblems(moved(), KNOWN)).toEqual([]);
  });

  test("is missed where neither has it", async () => {
    const path = moved((text) => text.replace('"google_sheets_tabs":', '"sheet_lookup":'));
    expect(await contractProblems(path)).toContain("It has no google_sheets_tabs job.");
  });

  test("is held to the settings Dipper gives it in source_jobs too", async () => {
    const path = moved((text) => text.replaceAll('"spreadsheet_id":{', '"sheet":{'));
    expect(await contractProblems(path, KNOWN)).toEqual([
      "google_sheets_tabs takes no setting named spreadsheet_id.",
      "google_sheets_tabs requires sheet, which Dipper doesn't give.",
    ]);
  });

  const withItems = (items: string): string =>
    moved((text) => text.replace('"source":"google_sheets"', `$&,"items":${items}`));

  test("is held to the fields it reports, where source_jobs lists them", async () => {
    const problem = "Dipper can't read the tabs google_sheets_tabs reports.";
    expect(await contractProblems(withItems('{"tabs":["tab_id","title"]}'), KNOWN)).toEqual([]);
    expect(await contractProblems(withItems('{"tabs":["id","title"]}'), KNOWN)).toEqual([problem]);
    expect(await contractProblems(withItems('{"sheets":["tab_id","title"]}'), KNOWN)).toEqual([
      problem,
    ]);
  });
});

test("a pipe's check is held to the fields of its tables, where the contract lists them", async () => {
  const withFields = (fields: string): string => {
    const path = join(work, "pipe-check-items.json");
    const text = readFileSync(contractOf(KNOWN), "utf8");
    const changed = text.replace(
      '"dataset": "check_<pipe>",',
      `$& "items": {"tables": ${fields}},`,
    );
    expect(changed).not.toBe(text);
    writeFileSync(path, changed);
    return path;
  };
  expect(
    await contractProblems(withFields('["name", "rows", "columns", "sample"]'), KNOWN),
  ).toEqual([]);
  expect(
    await contractProblems(withFields('["name", "rows", "columns", "examples"]'), KNOWN),
  ).toEqual(["Dipper finds no tables in what source_check reports."]);
});

describe("what a build says it did to each model", () => {
  const RESULTS = {
    label: "model_results",
    format: 1,
    statuses: ["built", "failed", "skipped"],
    stored_kinds: ["table", "incremental", "seed", "snapshot"],
  };
  const problemsWith = async (more: object): Promise<string[]> => {
    const path = join(work, "model-results.json");
    const Open = Type.Object({}, { additionalProperties: true });
    const contract = Value.Parse(
      Type.Object({ dbt_jobs: Open }, { additionalProperties: true }),
      JSON.parse(readFileSync(contractOf(KNOWN), "utf8")),
    );
    const { metadata } = Value.Parse(
      Type.Object({ metadata: Type.Optional(Open) }),
      contract.dbt_jobs,
    );
    const jobs = {
      ...contract.dbt_jobs,
      metadata: { ...metadata, dbt_build: ["model_results"] },
      model_results: { ...RESULTS, ...more },
    };
    writeFileSync(path, JSON.stringify({ ...contract, dbt_jobs: jobs }));
    // KNOWN lists no metadata, so the checks of dbt_check's have nothing to find here.
    return (await contractProblems(path, KNOWN)).filter((each) => each.includes("dbt_build"));
  };

  test.each([
    ["as Dipper reads it", {}, []],
    ["in a newer form", { format: 2 }, ["Dipper can't read the model results dbt_build reports."]],
    [
      "with a status it doesn't know",
      { statuses: [...RESULTS.statuses, "waiting"] },
      ["Dipper doesn't know every status dbt_build gives a model."],
    ],
    [
      "with another stored kind",
      { stored_kinds: ["table"] },
      ["Dipper doesn't know every kind of model dbt_build says holds rows."],
    ],
  ])("%s", async (_, more, problems) => {
    expect(await problemsWith(more)).toEqual(problems);
  });
});

describe("the names Dipper uses", () => {
  test.each([
    ["a removed job", '"source_drop": {', '"source_remove": {', "It has no source_drop job."],
    [
      "a renamed setting",
      '"spreadsheet_id": {',
      '"sheet": {',
      "google_sheets_tabs takes no setting named spreadsheet_id.",
    ],
    [
      "a renamed startable tag",
      '"analytics/startable"',
      '"analytics/start"',
      "Dipper doesn't know the tag of a startable job, analytics/start.",
    ],
    ...["dataset", "schedule-role", "time-setting", "calendar"].map(
      (tag) =>
        [
          `a renamed ${tag} tag`,
          `"analytics/${tag}"`,
          `"analytics/new"`,
          "Dipper doesn't know the tag analytics/new.",
        ] as const,
    ),
    [
      "a renamed cadence tag",
      '"analytics/cadences"',
      '"analytics/new"',
      "Dipper doesn't know the tag analytics/cadence-setting or analytics/new.",
    ],
    [
      "a renamed load of a pipe",
      '"pipe_<pipe>_load"',
      '"<pipe>_load"',
      "It says <pipe>_load where Dipper says pipe_<pipe>_load.",
    ],
    [
      "a renamed role tag",
      '"analytics/job-role"',
      '"analytics/new"',
      "Dipper Connectors' contract.json lacks the sources Dipper reads.",
    ],
    [
      "a renamed job role",
      '"role_tag": "analytics/job-role",',
      '"role_tag": "analytics/job-role", "role_values": ["ingest", "build"],',
      "Dipper Connectors' contract.json lacks the sources Dipper reads.",
    ],
    [
      "a renamed schedule role",
      '"role": "analytics/schedule-role",',
      '"role": "analytics/schedule-role", "role_values": ["refresh", "daily", "weekly_audit"],',
      "It has no schedule role daily_audit.",
    ],
    [
      "a renamed label in a check's report",
      '"dbt_jobs": {',
      '"dbt_jobs": { "metadata": { "dbt_check": ["errors"], "dbt_rules": [] },',
      "Dipper finds no failed in what dbt_check reports.",
    ],
    [
      "a renamed dataset in a pipe check's report",
      '"dataset",',
      '"new",',
      "Dipper finds no dataset in what source_check reports.",
    ],
    ...["commit", "hosts", "tables"].map(
      (label) =>
        [
          `a renamed ${label} in a pipe check's report`,
          `"${label}"`,
          `"new"`,
          `Dipper finds no ${label} in what source_check reports.`,
        ] as const,
    ),
    ...["cutoff", "reporting_time_zone", "receipt_run", "build_revision"].map(
      (label) =>
        [
          `a renamed ${label} in a trim's report`,
          `"${label}"`,
          `"new"`,
          `source_history_trim doesn't report ${label}.`,
        ] as const,
    ),
    [
      "a renamed reason for a refused trim",
      '"refusal_kind"',
      '"new"',
      "source_history_trim doesn't report refusal_kind when it fails.",
    ],
    [
      "a renamed step of a trim",
      '"trim_history": {',
      '"trim_source": {',
      "source_history_trim has no step named trim_history.",
    ],
    [
      "a renamed step of a trim's check",
      '"check_history_trim_project": {',
      '"check_project": {',
      "dbt_history_trim_check has no step named check_history_trim_project.",
    ],
    [
      "a renamed coverage relation",
      '"relation": "coverage"',
      '"relation": "source_coverage"',
      "It publishes coverage as pipelines.source_coverage where Dipper reads pipelines.coverage.",
    ],
    [
      "a renamed coverage column",
      '"complete_until"',
      '"known_until"',
      "Its coverage has no column complete_until.",
    ],
    [
      "a connector with no logo",
      '"klaviyo": "klaviyo"',
      '"klaviyo": "new_tool"',
      "new_tool has no logo in packages/ui/public/logos.",
    ],
    ...["fortnightly", "every_7_minutes", "every_90_minutes"].map(
      (cadence) =>
        [
          `the cadence ${cadence}`,
          '"weekly"',
          `"${cadence}"`,
          `Dipper can't time the cadence ${cadence}.`,
        ] as const,
    ),
  ])("differ from a contract with %s", async (_, from, to, problem) => {
    const text = readFileSync(contractOf(KNOWN), "utf8");
    expect(text).toContain(from);
    const path = join(work, "changed.json");
    writeFileSync(path, text.replaceAll(from, to));
    expect(await contractProblems(path)).toContain(problem);
  });
});

test("a source whose schedule publishes no cadence is a problem", async () => {
  const text = readFileSync(contractOf(KNOWN), "utf8");
  const path = join(work, "no-cadences.json");
  writeFileSync(path, text.replaceAll('"enum"', '"anything"'));
  expect(await contractProblems(path, KNOWN)).toEqual([
    "Dipper's parser doesn't find a cadence for every source with a schedule.",
  ]);
});

test("the job that records copied history is held to the settings and labels Dipper uses", async () => {
  const path = join(work, "adoption.json");
  const released = Value.Parse(
    Type.Record(Type.String(), Type.Unknown()),
    JSON.parse(readFileSync(contractOf(KNOWN), "utf8")),
  );
  const problems = async (leaveOut: string, count: string) => {
    const settings = {
      source: { required: true },
      tables: { required: false },
      first_day: { required: true },
      last_day: { required: true },
      [leaveOut]: { required: false },
      mode: { required: true },
      preview_run_id: { required: false },
    };
    const adoption = {
      name: "source_history_adopt",
      settings: { adopt_history: settings },
      metadata: ["source", "tables", "days", "mode", "rows", "absent_tables"],
      metadata_by_table: ["rows", count, "empty_days", "unchecked", "recorded"],
    };
    writeFileSync(path, JSON.stringify({ ...released, history_adoption: adoption }));
    return contractProblems(path, KNOWN);
  };
  expect(await problems("leave_out", "empty_day_count")).toEqual([]);
  expect(await problems("skip", "empty_count")).toEqual([
    "source_history_adopt takes no setting named leave_out.",
    "source_history_adopt doesn't report empty_day_count by table.",
  ]);
});

/** What the checkers import that names nothing of Dipper Connectors'. */
const NAMELESS = [
  "packages/core/src/config.ts",
  "packages/core/src/errors.ts",
  "packages/core/src/repo/git.ts",
];

test("contract.yml runs for each module the check reads names from", () => {
  const checkers = ["contract", "contract-published", "contract-reports", "released-contracts"].map(
    (name) => `packages/core/src/test/${name}.ts`,
  );
  const modules = checkers
    .flatMap((path) => [...readFileSync(join(ROOT, path), "utf8").matchAll(/from "\.\.\/(.+)";/g)])
    .map(([, path]) => `packages/core/src/${path ?? ""}`)
    .filter((path) => !NAMELESS.includes(path));
  const { on } = Value.Parse(
    Type.Object({ on: Type.Object({ push: Type.Object({ paths: Type.Array(Type.String()) }) }) }),
    parse(readFileSync(join(ROOT, "../.github/workflows/contract.yml"), "utf8")),
  );
  const missing = [...checkers, ...modules].filter(
    (path) => !on.push.paths.includes(`dipper/${path}`),
  );
  expect(missing).toEqual([]);
});

describe("when a model is due", () => {
  const ENTRY = {
    type: "object",
    additionalProperties: false,
    properties: {
      after: { type: "array", items: { type: "string" }, minItems: 1 },
      at: { type: "string" },
      weekdays: { type: "array", items: { type: "integer" } },
      max_age_hours: { type: "integer" },
      reread_days: { type: "integer" },
    },
  };
  const problemsWith = async (more: object): Promise<string[]> => {
    const path = join(work, "model-refresh.json");
    const Open = Type.Object({}, { additionalProperties: true });
    const contract = Value.Parse(
      Type.Object({ dbt_jobs: Open }, { additionalProperties: true }),
      JSON.parse(readFileSync(contractOf(KNOWN), "utf8")),
    );
    const rules = {
      setting: "dbt.model_refresh",
      states: ["builds", "waiting", "stopped", "not_applied", "follows_loads"],
      job_metadata: "model_refresh",
      entry: ENTRY,
      examples: [{ name: "one load arrived", rule: { after: ["spend_load"] } }],
      ...more,
    };
    writeFileSync(
      path,
      JSON.stringify({ ...contract, dbt_jobs: { ...contract.dbt_jobs, model_refresh: rules } }),
    );
    return contractProblems(path, KNOWN);
  };

  test("Dipper writes rules the toolkit takes, and reads those in its examples", async () => {
    expect(await problemsWith({})).toEqual([]);
  });

  test("a state it doesn't know, or rules kept elsewhere, is a problem", async () => {
    expect(await problemsWith({ states: ["builds", "waiting", "paused"] })).toEqual([
      "Dipper doesn't know every state dbt_build gives a refresh rule.",
    ]);
    expect(await problemsWith({ job_metadata: "held_rules" })).toEqual([
      "Dipper can't read which refresh rules dbt_build keeps.",
    ]);
  });

  test("a rule either side doesn't know is named", async () => {
    const { max_age_hours: gone, ...others } = ENTRY.properties;
    expect(gone).toBeDefined();
    expect(await problemsWith({ entry: { ...ENTRY, properties: others } })).toEqual([
      'It refuses the refresh rule {"after":["orders_load","spend_load"],"maxAgeHours":8784}.',
      'It refuses the refresh rule {"maxAgeHours":1}.',
    ]);
    expect(
      await problemsWith({ examples: [{ name: "a hold", rule: { until: "2026-12-01" } }] }),
    ).toEqual(["Dipper can't read the refresh rule of a hold."]);
    expect(await problemsWith({ setting: "dbt.rules" })).toEqual([
      "Dipper writes refresh rules at dbt.model_refresh.m.",
    ]);
  });
});
