// Whether Dipper finds what it reads in the reports of Dipper Connectors' jobs. A check's report and a
// tab are built from what the contract publishes, then read as Dipper reads a real run's.
import { BUILD_FIELDS } from "../dagster/check-tables.ts";
import { latestCheck } from "../dagster/checks.ts";
import { latestPipeCheck } from "../dagster/pipe-checks.ts";
import { CHECK_JOB, RULES_JOB } from "../loads/dbt-checks.ts";
import { SWEEP_JOB } from "../loads/check-tables.ts";
import { PIPE_CHECK_JOB } from "../loads/pipe-checks.ts";
import { sheetTabs } from "../sources/sheet-tabs.ts";
import { adoptionProblems } from "../toolkit/connector-jobs.ts";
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

/** What dbt.check.list reads of each build. A toolkit that lists none has no sizes or names to show. */
function sweepProblems({ drop_jobs: { jobs } }: Published): string[] {
  const builds = jobs[SWEEP_JOB]?.builds;
  return builds === undefined
    ? []
    : BUILD_FIELDS.filter((field) => !builds.includes(field)).map(
        (field) => `Dipper finds no ${field} in the builds ${SWEEP_JOB} reports.`,
      );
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
    ...pipeCheckProblems(contract),
    ...sweepProblems(contract),
    ...adoptProblems(contract),
    ...tabProblems(contract),
  ];
}
