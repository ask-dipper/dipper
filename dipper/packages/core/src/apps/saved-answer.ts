// An answer saved as a file by a command: conversation.answer.export and answer.export both make it
// here. Apart from answer-file.ts, which the page uses too, since a browser has no Buffer.
import Type, { type Static } from "typebox";
import type { ShownAnswer } from "../chat/conversation-schema.ts";
import { answerCsv, answerFileName } from "./answer-file.ts";

/** An answer saved as a file, as a command returns it. */
export const AnswerFile = Type.Object({
  filename: Type.String(),
  type: Type.Enum(["text/csv", "image/png"]),
  base64: Type.String({ description: "The file's bytes in base64." }),
});

/** The answer's file: its rows, or the picture `draw` makes of it. */
export async function answerFile(
  answer: ShownAnswer,
  format: "csv" | "png",
  draw: () => Promise<Buffer>,
): Promise<Static<typeof AnswerFile>> {
  const name = answerFileName(answer.line);
  if (format === "csv") {
    const base64 = Buffer.from(answerCsv(answer.result), "utf8").toString("base64");
    return { filename: `${name}.csv`, type: "text/csv", base64 };
  }
  const bytes = await draw();
  return { filename: `${name}.png`, type: "image/png", base64: bytes.toString("base64") };
}
