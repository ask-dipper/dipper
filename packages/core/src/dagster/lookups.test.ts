// dagsterLookups starts one of Pipelines' lookup jobs, such as google_sheets_tabs, and reads what
// a run reports (dagster/lookups.ts), against a fake Dagster.
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { dagsterLookups } from "./client.ts";
import { jobReplies, startFakeDagster, type FakeDagster } from "./fake.ts";
import passed from "./fixtures/pipe-check-passed.json" with { type: "json" };
import listing from "./fixtures/listing-source-check.json" with { type: "json" };
import started from "./fixtures/started.json" with { type: "json" };
import { lookedUp } from "./lookups.ts";

let dagster: FakeDagster;

beforeEach(async () => {
  dagster = await startFakeDagster();
});

afterEach(() => {
  dagster.close();
});

const tags = { "dipper/started-by": "omar@acme.com", "dipper/surface": "web" };

/** Pipelines' source_check listing as its google_sheets_tabs job, which takes a connection and a spreadsheet's ID. */
function tabsListing(): typeof listing {
  const copy = structuredClone(listing);
  for (const job of copy.data.repositoriesOrError.nodes.flatMap((each) => each.pipelines)) {
    job.name = "google_sheets_tabs";
    for (const { solid } of job.solidHandles) {
      solid.name = "list_google_sheets_tabs";
      const [field] = solid.definition.configField.configType.fields;
      solid.definition.configField.configType.fields = field
        ? [
            { ...field, name: "connection" },
            { ...field, name: "spreadsheet_id" },
          ]
        : [];
    }
  }
  return copy;
}

const JOB = "google_sheets_tabs";
const SETTINGS = { connection: "catalog", spreadsheet_id: "1AbC" };
const run = { runId: "r-tabs", status: "SUCCESS", startTime: null, endTime: null, tags: [] };
const TABS = [
  { tab_id: 0, title: "Item master" },
  { tab_id: 77, title: "Prices 2026" },
];

describe("dagsterLookups", () => {
  it("starts the job with its settings and the person's tags", async () => {
    dagster.replies.push(...jobReplies(tabsListing(), "google_sheets_tabs"), { body: started });
    expect(await dagsterLookups(dagster.url).start(JOB, SETTINGS, tags)).toEqual({
      id: "90fd7875-781f-43ee-929f-eeef18a674d8",
      status: "queued",
    });
    expect(dagster.received[2]?.variables).toMatchObject({
      params: {
        selector: { jobName: "google_sheets_tabs" },
        runConfigData: {
          ops: {
            list_google_sheets_tabs: {
              config: { connection: "catalog", spreadsheet_id: "1AbC" },
            },
          },
        },
        executionMetadata: {
          tags: [
            { key: "dipper/started-by", value: "omar@acme.com" },
            { key: "dipper/surface", value: "web" },
          ],
        },
      },
    });
  });

  it("says to upgrade Pipelines where Dagster has no such job, before starting anything", async () => {
    dagster.replies.push(...jobReplies(listing, "source_check"));
    expect(await rejectionOf(dagsterLookups(dagster.url).start(JOB, SETTINGS, tags))).toMatchObject(
      {
        code: "not_set_up",
        message:
          "Dagster has no google_sheets_tabs job. Upgrade Pipelines to a version that has it.",
      },
    );
    expect(dagster.received).toHaveLength(1);
  });

  it("reads one run by its ID", async () => {
    dagster.replies.push({ body: passed });
    const lookup = await dagsterLookups(dagster.url).read("74e1eef2", "tabs");
    expect(lookup?.run).toMatchObject({ status: "succeeded" });
    expect(lookup?.found).toBeUndefined();
    expect(dagster.received[0]?.variables).toMatchObject({ filter: { runIds: ["74e1eef2"] } });
  });
});

describe("lookedUp", () => {
  it("reads what the run's op reported under the label", () => {
    const event = {
      __typename: "ExecutionStepOutputEvent",
      metadataEntries: [{ label: "tabs", jsonString: JSON.stringify(TABS) }],
    };
    expect(lookedUp({ run, event }, "tabs")).toEqual({
      run: { id: "r-tabs", status: "succeeded" },
      found: TABS,
    });
    expect(lookedUp({ run, event }, "tables")?.found).toBeUndefined();
  });

  it("gives why a failed run failed, on one line", () => {
    const event = {
      __typename: "ExecutionStepFailureEvent",
      failureMetadata: {
        description: "Google refused spreadsheet 1AbC (403).\nShare it with the service account.",
        metadataEntries: [],
      },
    };
    expect(lookedUp({ run: { ...run, status: "FAILURE" }, event }, "tabs")).toEqual({
      run: { id: "r-tabs", status: "failed" },
      reason: "Google refused spreadsheet 1AbC (403). Share it with the service account.",
    });
  });

  it("reads nothing from no run", () => {
    expect(lookedUp(undefined, "tabs")).toBeUndefined();
  });
});
