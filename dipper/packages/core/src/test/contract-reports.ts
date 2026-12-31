// Whether Dipper finds what it reads in the reports of Dipper Connectors' jobs. A check's report and a
// tab are built from what the contract publishes, then read as Dipper reads a real run's. A trim's labels
// are compared by name.
import { latestCheck } from "../dagster/checks.ts";
import {
  HELD_RULES,
  MODEL_RESULTS,
  MODEL_STATUSES,
  RULE_STATES,
  STORED_KINDS,
} from "../dagster/model-results.ts";
import { latestPipeCheck } from "../dagster/pipe-checks.ts";
import { CHECK_JOB, RULES_JOB } from "../loads/dbt-checks.ts";
import { TRIM_JOB, TRIM_REVISION_LABELS } from "../loads/drop-runner.ts";
import { REFUSAL_KIND, TRIM_REPORT_LABELS } from "../loads/history-trim-report.ts";
import { PIPE_CHECK_JOB } from "../loads/pipe-checks.ts";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import type { RefreshRule } from "../lineage/refresh-schema.ts";
import { rulePath, rulesIn, withRule } from "../lineage/refresh-yaml.ts";
import { sheetTabs } from "../sources/sheet-tabs.ts";
import { clientBlocks } from "../toolkit/client-yaml.ts";
import { adoptionProblems, DBT_BUILD_JOB } from "../toolkit/connector-jobs.ts";
import type { Published } from "./contract-published.ts";

/** An entry for each label, with the JSON its label is given. */
const entriesOf = (labels: readonly string[], json: Readonly<Record<string, unknown>>) =>
  labels.map((label) => ({
    label,
    text: "build",
    intValue: 1,
    jsonString: JSON.stringify(json[label] ?? null),
  }));

/** One item of a reported list, with only the fields the contract lists where it lists them. */
const itemOf = (item: Readonly<Record<string, unknown>>, fields: readonly string[] | undefined) =>
  Object.fromEntries(Object.entries(item).filter(([field]) => fields?.includes(field) !== false));

const missingParts = (job: string, parts: Readonly<Record<string, unknown>>): string[] =>
  Object.entries(parts).flatMap(([part, found]) =>
    found === undefined ? [`Dipper finds no ${part} in what ${job} reports.`] : [],
  );

function modelCheckProblems({ dbt_jobs: { metadata } }: Published): string[] {
  if (metadata === undefined) {
    return [];
  }
  const each = [{ rule: "rule", node: "node", message: "message", status: "fail" }];
  return [CHECK_JOB, RULES_JOB].flatMap((job) => {
    const metadataEntries = entriesOf(metadata[job] ?? [], { problems: each, nodes: each });
    const report = latestCheck({
      run: { runId: "id", status: "FAILURE", tags: [] },
      event: { __typename: "ExecutionStepFailureEvent", failureMetadata: { metadataEntries } },
    });
    const { commit, namespace, failed, step, problems = [], nodes = [] } = report ?? {};
    return missingParts(job, {
      commit,
      namespace,
      failed,
      step,
      problems: problems[0],
      nodes: nodes[0],
    });
  });
}

const same = (published: readonly string[], known: readonly string[]): boolean =>
  published.toSorted().join() === known.toSorted().join();

/** A toolkit that reports no model results leaves lineage.builds a gap it explains, so that is no problem. */
function buildProblems({ dbt_jobs: { metadata, model_results: results } }: Published): string[] {
  if (results === undefined) {
    return [];
  }
  const { label, format } = MODEL_RESULTS;
  const readable = results.label === label && results.format === format;
  return [
    ...(readable && metadata?.[DBT_BUILD_JOB]?.includes(label) === true
      ? []
      : [`Dipper can't read the model results ${DBT_BUILD_JOB} reports.`]),
    ...(same(results.statuses, MODEL_STATUSES)
      ? []
      : [`Dipper doesn't know every status ${DBT_BUILD_JOB} gives a model.`]),
    ...(same(results.stored_kinds, STORED_KINDS)
      ? []
      : [`Dipper doesn't know every kind of model ${DBT_BUILD_JOB} says holds rows.`]),
  ];
}

/** One of each setting Dipper writes, at its smallest and largest. */
const RULES: readonly RefreshRule[] = [
  { after: ["orders_load"], rereadDays: 1 },
  { after: ["orders_load", "spend_load"], maxAgeHours: 8784 },
  { at: "23:59", weekdays: [1, 7], rereadDays: 3650 },
  { maxAgeHours: 1 },
];

/** Whether Dipper writes rules the toolkit takes, and reads every rule in the toolkit's examples. */
function ruleProblems({ dbt_jobs: { model_refresh: published } }: Published): string[] {
  if (published === undefined) {
    return [];
  }
  const { setting, states, job_metadata: heldIn, entry, examples } = published;
  const path = rulePath("m");
  const refused = RULES.filter((rule) => {
    const written: unknown = clientBlocks(withRule("dbt:\n", "m", rule)).value(path.split("."));
    return !Value.Check(entry, written);
  });
  const unread = examples.filter(({ rule }) => {
    const text = JSON.stringify({ dbt: { model_refresh: { m: rule } } });
    return ruleRead(text) === undefined;
  });
  return [
    ...(path === `${setting}.m` ? [] : [`Dipper writes refresh rules at ${path}.`]),
    ...(heldIn === HELD_RULES
      ? []
      : [`Dipper can't read which refresh rules ${DBT_BUILD_JOB} keeps.`]),
    ...(same(states, RULE_STATES)
      ? []
      : [`Dipper doesn't know every state ${DBT_BUILD_JOB} gives a refresh rule.`]),
    ...refused.map((rule) => `It refuses the refresh rule ${JSON.stringify(rule)}.`),
    ...unread.map(({ name }) => `Dipper can't read the refresh rule of ${name}.`),
  ];
}

function ruleRead(text: string): RefreshRule | undefined {
  try {
    return rulesIn(text).get("m");
  } catch (error) {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
}

function pipeCheckProblems({ client_pipes: { check_job: job } }: Published): string[] {
  const table = { name: "orders", rows: 1, columns: { id: "text" }, sample: [{ id: "1" }] };
  const report = latestPipeCheck({
    run: { runId: "id", status: "SUCCESS", tags: [] },
    event: {
      __typename: "ExecutionStepOutputEvent",
      metadataEntries: entriesOf(job.metadata, {
        hosts: ["api.example.com"],
        tables: [itemOf(table, job.items?.["tables"])],
      }),
    },
  });
  const { commit, dataset, hosts = [], tables = [] } = report ?? {};
  return missingParts(PIPE_CHECK_JOB, { commit, dataset, hosts: hosts[0], tables: tables[0] });
}

function trimProblems({ drop_jobs: { jobs } }: Published): string[] {
  const trim = jobs[TRIM_JOB];
  if (trim === undefined) {
    return [];
  }
  const { metadata = [], failure_metadata: failure = [] } = trim;
  return [
    ...[...TRIM_REPORT_LABELS, ...Object.values(TRIM_REVISION_LABELS)]
      .filter((label) => !metadata.includes(label))
      .map((label) => `${TRIM_JOB} doesn't report ${label}.`),
    ...(failure.includes(REFUSAL_KIND)
      ? []
      : [`${TRIM_JOB} doesn't report ${REFUSAL_KIND} when it fails.`]),
  ];
}

/** The same check the commands make before they start the job, so its settings and step too. */
const adoptProblems = ({ history_adoption: published }: Published): string[] =>
  published === undefined ? [] : adoptionProblems(published);

/** Toolkits up to 8.2.0 don't list the fields of a tab. */
function tabProblems({ source_jobs: jobs }: Published): string[] {
  const { job, entry, asking, options } = sheetTabs;
  const items = jobs?.[job]?.items;
  if (items === undefined) {
    return [];
  }
  const tab = itemOf({ tab_id: 1, title: "Orders" }, items[entry] ?? []);
  return options([tab], asking("name", "id")) === undefined
    ? [`Dipper can't read the ${entry} ${job} reports.`]
    : [];
}

/** Names each part of a job's report that Dipper wouldn't find. */
export function reportProblems(contract: Published): string[] {
  return [
    ...modelCheckProblems(contract),
    ...buildProblems(contract),
    ...ruleProblems(contract),
    ...pipeCheckProblems(contract),
    ...trimProblems(contract),
    ...adoptProblems(contract),
    ...tabProblems(contract),
  ];
}
