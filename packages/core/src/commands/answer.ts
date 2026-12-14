import { ANSWER, ANSWER_ROWS, Answer, AnswerRequest, VerifiedRequest } from "../apps/answer.ts";
import { checkApp } from "../apps/check.ts";
import {
  DATA_KINDS,
  type App,
  type DataComponent,
  type Dataset,
  datasetMembers,
  datasetsRead,
  membersRead,
  readsDataset,
} from "@dipper/contracts";
import { findDataset, runDataset } from "../apps/run.ts";
import { placedComponents } from "../apps/tree.ts";
import { defineCommand, type Context } from "../command.ts";
import { afterCoverage, coverageOf } from "../query/coverage.ts";
import { openApp } from "../apps/files.ts";
import { CommandError } from "../errors.ts";

export const answerShow = defineCommand({
  name: "answer.show",
  description: `Shows the person a chart, a table, or one number in the chat as the answer to their question, and returns its rows. Give it a dataset and a component as an app has them, and one plain-language line describing the query. Dates come from a date_range input, with the period asked about as its default. Use it for every answer that is more than a number or two, instead of writing rows out as text. Without a limit, the dataset returns its first ${String(ANSWER_ROWS)} rows.`,
  guidance:
    "Use it when the answer is a set of rows, such as a trend, a breakdown, or a ranking, and no component of a published app already shows it.",
  input: AnswerRequest,
  output: Answer,
  effects: "read",
  role: "viewer",
  // Claude and ChatGPT draw answers their own way, with query and get_app.
  mcp: false,
  run: async (input, context) => {
    const app = answerApp(input, context);
    const dataset = app.datasets?.[ANSWER] ?? {};
    const read = afterCoverage(context, await coverageOf(context, datasetMembers(dataset)));
    const result = await runDataset(read.context, {
      app,
      dataset: ANSWER,
      inputs: {},
    });
    return { result: { line: input.line, app, result }, asOf: read.asOf };
  },
});

export const answerFromApp = defineCommand({
  name: "answer.from_app",
  description: `Shows the person a component of a published app in the chat as the answer to their question, with a link to its app, and returns its rows. Name the app and a ${DATA_KINDS} component in its layout, with the input values that fit the question; inputs left out take the app's defaults. Use it instead of answer.show whenever a component of an app the person can see already answers the question.`,
  guidance: `Use it when a ${DATA_KINDS} component of a published app the person can see answers the question. Read the app with app.get first.`,
  input: VerifiedRequest,
  output: Answer,
  effects: "read",
  role: "viewer",
  mcp: false,
  run: async (input, context) => {
    const source = await openApp(context, input.app);
    const component = dataComponent(source, input.component);
    const app = checkedApp(
      {
        id: ANSWER,
        title: input.line,
        ...(source.inputs === undefined ? {} : { inputs: source.inputs }),
        datasets: answerDatasets(source, component.dataset),
        layout: { fill: { ...unplaced(component), id: ANSWER, dataset: ANSWER } },
      },
      context,
    );
    const read = afterCoverage(
      context,
      await coverageOf(context, membersRead(app.datasets ?? {}, ANSWER)),
    );
    const result = await runDataset(read.context, {
      app,
      dataset: ANSWER,
      inputs: input.inputs ?? {},
    });
    return {
      result: { line: input.line, source: { app: source.id, title: source.title }, app, result },
      asOf: read.asOf,
    };
  },
});

/** The app's component of that ID, when it draws a dataset. */
function dataComponent(app: App, id: string): DataComponent {
  const found = placedComponents(app).find(({ component }) => component.id === id)?.component;
  if (found === undefined || !readsDataset(found)) {
    throw new CommandError("not_found", `App ${app.id} has no ${DATA_KINDS} component ${id}.`);
  }
  return found;
}

/**
 * The component's dataset as the answer's, below the datasets it reads when it is derived, which
 * keep their names and order so its SQL still reads them.
 */
function answerDatasets(app: App, name: string): Record<string, Dataset> {
  const datasets = app.datasets ?? {};
  const read = datasetsRead(datasets, name).map((each): [string, Dataset] => [
    each,
    findDataset(app, each),
  ]);
  return { ...Object.fromEntries(read), [ANSWER]: findDataset(app, name) };
}

/** The component without its place in the app's layout, and with a title of its own. */
function unplaced(component: DataComponent): Omit<DataComponent, "at" | "requires"> {
  const { at: _at, requires: _requires, ...rest } = component;
  return rest;
}

/** The answer as an app of one dataset and one component, checked as an app file is. */
function answerApp(input: AnswerRequest, context: Context): App {
  const { line, inputs, dataset, component } = input;
  return checkedApp(
    {
      id: ANSWER,
      title: line,
      ...(inputs === undefined ? {} : { inputs }),
      datasets: { [ANSWER]: { limit: ANSWER_ROWS, ...dataset } },
      layout: { fill: { ...component, id: ANSWER, dataset: ANSWER } },
    },
    context,
  );
}

function checkedApp(app: unknown, context: Context): App {
  const checked = checkApp(app, context.weekStart);
  if (!checked.ok) {
    throw new CommandError("invalid_input", checked.problems.join(" "));
  }
  return checked.app;
}
