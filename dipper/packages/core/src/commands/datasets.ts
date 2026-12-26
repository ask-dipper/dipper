import Type, { type Static } from "typebox";
import { openDatasetCsv } from "../apps/export.ts";
import { InputValues } from "../apps/inputs.ts";
import {
  DatasetResult,
  DatasetSlice,
  SplitDimensionsResult,
  isUngoverned,
  membersRead,
  AppId,
  Name,
  type App,
} from "@dipper/contracts";
import { findDataset } from "../apps/run-find.ts";
import { runDataset, runSparkline, runSplit } from "../apps/run.ts";
import { listSplitDimensions } from "../apps/split.ts";
import { defineCommand, type Context } from "../command.ts";
import { checkedCall, type Failure } from "../calls/command.ts";
import { afterCoverage, coverageOf } from "../query/coverage.ts";
import { Member } from "../cube/schema.ts";
import { InHub, inputsIn } from "../hubs/app-inputs.ts";
import { appToRead, FromDraft, PublishedCubes } from "../apps/drafts/draft.ts";
import { CommandError } from "../errors.ts";
import { contextToRead } from "./app-cube-drafts.ts";

const DatasetRequest = Type.Object(
  {
    app: AppId,
    dataset: Name,
    inputs: Type.Optional(InputValues),
    hub: InHub,
    draft: FromDraft,
  },
  { additionalProperties: false },
);

const Sparkline = Type.Optional(
  Type.Boolean({
    description:
      "True to split the dataset into buckets over its dates, a day, week, or month each by how long they are, as a KPI with sparkline: true draws it. Only for a Cube dataset with a timeDimension and no other grouping.",
  }),
);

const SplitBy = Type.Optional({
  ...Member,
  description:
    "A Cube dimension to split a scalar Cube dataset by ad hoc, sorted descending by its primary measure.",
});

const Slice = Type.Optional(
  Type.Array(DatasetSlice, {
    minItems: 1,
    maxItems: 6,
    description: "Dimension equality slices from parent driver-tree splits.",
  }),
);

const RunInput = Type.Object(
  {
    ...DatasetRequest.properties,
    publishedCubes: PublishedCubes,
    sparkline: Sparkline,
    splitBy: SplitBy,
    slice: Slice,
  },
  { additionalProperties: false },
);

export const datasetRun = defineCommand({
  name: "dataset.run",
  description:
    "Runs one of an app's datasets with the person's input values, or the inputs' defaults. Dates resolve in the client's time zone, and the result names the periods it covers. While the date input is compared, every dataset that reads it stops at yesterday, and a dataset with compare: true also returns the period the compare names, kept apart from the current rows. A derived dataset with compare: true runs its SQL over each period, and so does one that reads a dataset with compare: true. Rows a Python function worked out come with ungoverned: say they aren't governed. In an analysis it runs nothing and gives the rows the last analysis.run returned, with when that was, and [hidden] in the columns the person may not see.",
  guidance:
    "Use it to read the numbers behind a component of an app, with the input values on the page, such as when the person asks about what they are looking at.",
  input: RunInput,
  output: DatasetResult,
  effects: "read",
  mcp: "analyst",
  thread: true,
  role: "viewer",
  run: async (input, live) => {
    if (input.sparkline === true && input.splitBy !== undefined) {
      throw new CommandError("invalid_input", "Choose either sparkline or splitBy, not both.");
    }
    const app = await appToRead(live, input.app, input.draft);
    if (app.analysis === true) {
      return { result: await stepResult(live, app, input), asOf: null };
    }
    const extraMembers = [
      ...(input.splitBy === undefined ? [] : [input.splitBy]),
      ...(input.slice ?? []).map(({ member }) => member),
    ];
    const { draft, publishedCubes } = input;
    const context = await contextToRead(live, app, {
      draft,
      publishedCubes,
      members: extraMembers,
    });
    const asOf = await datasetCoverage(context, app, input.dataset, extraMembers);
    const read = afterCoverage(context, asOf);
    const request = {
      app,
      dataset: input.dataset,
      inputs: await inputsIn(context, app, input),
      draft: input.draft,
      ...(input.slice === undefined ? {} : { slice: input.slice }),
    };
    const result =
      input.sparkline === true
        ? await runSparkline(read.context, request)
        : input.splitBy !== undefined
          ? await runSplit(read.context, request, input.splitBy)
          : await runDataset(read.context, request);
    return { result, asOf: read.asOf };
  },
});

/** What the step's last run returned. Its rows are as old as that run, whatever Cube has now. */
async function stepResult(
  context: Context,
  app: App,
  input: Static<typeof RunInput>,
): Promise<DatasetResult> {
  if (input.sparkline === true || input.splitBy !== undefined || input.slice !== undefined) {
    throw new CommandError(
      "invalid_input",
      "An analysis's step gives only the rows its last run returned. Add a step that splits them.",
    );
  }
  const { dataset, draft } = input;
  return runDataset(context, { app, dataset, inputs: {}, draft });
}

export const datasetDimensions = defineCommand({
  name: "dataset.dimensions",
  description: "Lists the Cube dimensions that can split a dataset.",
  input: Type.Object(
    { app: AppId, dataset: Name, draft: FromDraft, publishedCubes: PublishedCubes },
    { additionalProperties: false },
  ),
  output: SplitDimensionsResult,
  effects: "read",
  thread: true,
  role: "viewer",
  mcp: false,
  agent: false,
  run: async (input, live) => {
    const app = await appToRead(live, input.app, input.draft);
    const context = await contextToRead(live, app, input);
    return { result: await listSplitDimensions(context, { app, dataset: input.dataset }) };
  },
});

const EXPORT = {
  name: "export.dataset",
  description:
    "Exports every row of one of an app's datasets as CSV, up to 1,000,000, with the same input values as dataset.run. With a comparison, a period column marks each row current or comparison.",
  input: DatasetRequest,
  role: "viewer",
} as const;

export const exportDataset = defineCommand({
  ...EXPORT,
  output: Type.Object({ filename: Type.String(), csv: Type.String() }),
  effects: "read",
  mcp: false,
  // A file is for a person to download, and a chat answer has its own Download button.
  agent: false,
  run: async (input, context) => {
    const download = await openExport(input, context);
    let csv = "";
    for await (const piece of download.pieces) {
      csv += piece;
    }
    return { result: { filename: download.filename, csv }, asOf: download.asOf };
  },
});

/** A dataset's CSV, sent in pieces as it is written. */
export interface DatasetDownload {
  readonly filename: string;
  /** Throw a CommandError for a failure after the first piece. */
  readonly pieces: AsyncIterable<string>;
  readonly asOf: string | null;
}

/**
 * export.dataset's CSV in pieces, with the command's checks. registry.ts's downloadDataset runs it,
 * so the surface's rules apply as to any command.
 */
export async function openDatasetDownload(
  input: unknown,
  context: Context,
): Promise<{ readonly ok: true; readonly download: DatasetDownload } | Failure> {
  return checkedCall(EXPORT, { input, context }, async (checked) => ({
    ok: true,
    download: await openExport(checked, context),
  }));
}

async function openExport(
  input: Static<typeof DatasetRequest>,
  live: Context,
): Promise<DatasetDownload> {
  const app = await appToRead(live, input.app, input.draft);
  const context = await contextToRead(live, app, input);
  const asOf = app.analysis === true ? null : await datasetCoverage(context, app, input.dataset);
  const inputs = await inputsIn(context, app, input);
  const { dataset, draft } = input;
  const request = { app, dataset, inputs, draft };
  const read = afterCoverage(context, asOf);
  const pieces = await openDatasetCsv(read.context, request);
  return {
    // Whoever opens the file later still sees that its numbers aren't governed.
    filename: `${input.app}-${dataset}${isUngoverned(app.datasets ?? {}, dataset) ? "-custom-calculation" : ""}.csv`,
    pieces,
    get asOf() {
      return read.asOf;
    },
  };
}

/**
 * The dataset's coverage, read before its rows so the rows are at least as complete. A derived
 * dataset's is the oldest among the Cube members of the datasets it reads.
 */
async function datasetCoverage(
  context: Context,
  app: App,
  dataset: string,
  extra: readonly string[] = [],
): Promise<string | null> {
  findDataset(app, dataset);
  return coverageOf(context, [...membersRead(app.datasets ?? {}, dataset), ...extra]);
}
