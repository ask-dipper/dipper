import type { Surface } from "../calls/caller.ts";
import { connectionOf } from "../surface.ts";
import type { Skill } from "./file.ts";

/** The skill's steps, ending with the table it promises, in words for where the agent runs. */
export function stepsOf(
  { name, instructions, output }: Pick<Skill, "name" | "instructions" | "output">,
  surface: Surface,
): string {
  if (output === undefined) {
    return instructions;
  }
  const columns = output.map(({ name: column, type, about, choices, optional }) => {
    const only = choices === undefined ? "" : `, one of ${choices.join(" / ")}`;
    return `${column} (${type}${only}${optional === true ? ", may be empty" : ""}): ${about}`;
  });
  // Only Dipper's own chat has answer.chart, which checks the columns.
  const how =
    connectionOf(surface).name === "chat"
      ? `Work it out in a script that passes it to dipper.answer as its table, with these column names. Then show it with answer.chart, the script's result as ref, how it was worked out as how, and chart { "type": "table", "skill": "${name}" }. If Dipper refuses a value, fix the script and show it again.`
      : "Dipper doesn't check it here.";
  return `${instructions}\n\nClose with one table of these columns, in this order. ${how}\n${columns.map((line) => `- ${line}`).join("\n")}`;
}
