// answer.export: a chart or table of a query as a file, for someone with no chat card to download
// from (concept/chat.md#answers). It draws what answer.show would show, on the same page.
import Type from "typebox";
import { AnswerRequest } from "../apps/answer.ts";
import { drawnAnswer } from "../apps/answer-picture.ts";
import { AnswerFile, answerFile } from "../apps/saved-answer.ts";
import { defineCommand } from "../command.ts";
import { strict } from "../strict.ts";
import { showAnswer } from "./answer.ts";

const format = Type.Enum(["csv", "png"], {
  description: "The rows as a CSV, or the drawing as a PNG, which needs the running web server.",
});

export const answerExport = defineCommand({
  name: "answer.export",
  description:
    "Runs a query as answer.show does, and saves what it shows as a file: its rows as a CSV, or its chart or table as a PNG. The result holds the file's name, type, and bytes in base64. export.dataset saves every row of an app's dataset.",
  example: {
    format: "csv",
    line: "Orders by status",
    dataset: { measures: ["orders.count"], dimensions: ["orders.status"] },
    component: { type: "table" },
  },
  input: Type.Object({ format, ...AnswerRequest.properties }, strict),
  output: AnswerFile,
  effects: "read",
  role: "viewer",
  // A file is for a person to download, as with export.app.
  mcp: false,
  agent: false,
  run: async ({ format: kind, ...request }, context) => {
    const { answer, asOf } = await showAnswer(request, context);
    const shown = { ...answer, asOf };
    return { result: await answerFile(shown, kind, async () => drawnAnswer(context, shown)), asOf };
  },
});
