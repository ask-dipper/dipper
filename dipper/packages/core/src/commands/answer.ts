import { ANSWER, ANSWER_ROWS, Answer, AnswerRequest } from "../apps/answer.ts";
import { publishedComponentProblems } from "../apps/components/shared.ts";
import { checkApp } from "../apps/check.ts";
import { type App, datasetMembers } from "@dipper/contracts";
import { runDataset } from "../apps/run.ts";
import { defineCommand, type Context } from "../command.ts";
import { afterCoverage, coverageOf } from "../query/coverage.ts";
import { CommandError } from "../errors.ts";

export const answerShow = defineCommand({
  name: "answer.show",
  description: `Shows the person a chart, a table, or one number in the chat as the answer to their question, and returns its rows. Give it a dataset and a component as an app has them, and one plain-language line describing the query. Dates come from a date_range input, with the period asked about as its default. Use it for every answer that is more than a number or two, instead of writing rows out as text. Without a limit, the dataset returns its first ${String(ANSWER_ROWS)} rows, and truncated is true when there are more.`,
  guidance: "Use it when the answer is a set of rows, such as a trend, a breakdown, or a ranking.",
  input: AnswerRequest,
  output: Answer,
  effects: "read",
  role: "viewer",
  // Claude and ChatGPT draw answers their own way, with query and get_app.
  mcp: false,
  run: async (input, context) => {
    const { answer, asOf } = await showAnswer(input, context);
    return { result: answer, asOf };
  },
});

/**
 * Runs the answer's query for at most this many rows, or as many as its own limit asks for, and says
 * up to when its data was complete.
 */
export async function showAnswer(
  input: AnswerRequest,
  context: Context,
  most = ANSWER_ROWS,
): Promise<{ readonly answer: Answer; readonly asOf: string | null }> {
  const app = answerApp(input, context);
  const wrong = await publishedComponentProblems(app, context.repoDir);
  if (wrong.length > 0) {
    throw new CommandError("invalid_input", wrong.join(" "));
  }
  const dataset = app.datasets?.[ANSWER] ?? {};
  const read = afterCoverage(context, await coverageOf(context, datasetMembers(dataset)));
  const result = await runDataset(read.context, {
    app,
    dataset: ANSWER,
    inputs: {},
    most: input.dataset.limit === undefined ? most : undefined,
  });
  return { answer: { line: input.line, app, result }, asOf: read.asOf };
}

/** The answer as an app of one dataset and one component, checked as an app file is. */
function answerApp(input: AnswerRequest, context: Context): App {
  const { line, inputs, dataset, component } = input;
  const checked = checkApp(
    {
      id: ANSWER,
      title: line,
      ...(inputs === undefined ? {} : { inputs }),
      datasets: { [ANSWER]: dataset },
      layout: { fill: { ...component, id: ANSWER, dataset: ANSWER } },
    },
    context.weekStart,
  );
  if (!checked.ok) {
    throw new CommandError("invalid_input", checked.problems.join(" "));
  }
  return checked.app;
}
