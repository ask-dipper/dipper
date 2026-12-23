// Turns what the compiler throws into one plain sentence for the author: where, and what is wrong.
// The compiler writes for a terminal, with colors, a picture of the code, and this server's paths.
import { stripVTControlCharacters } from "node:util";
import { CommandError } from "@dipper/core";

/** The start of the name of the folder the code is compiled in. */
export const WORK_FOLDER = "dipper-custom-app-";
/** The file Dipper adds, which draws what the author's entry file exports. */
export const ENTRY = "__dipper_entry.tsx";

const PLACE = new RegExp(`${WORK_FOLDER}\\w+/([^\\s:]+:\\d+:\\d+)`, "u");
const WORK_PATH = new RegExp(`[^\\s"'(]*${WORK_FOLDER}\\w+/`, "gu");
/** A path into an installed package, whose name is what the author knows it by. */
const PACKAGE_PATH = /[^\s"'(]*node_modules\/((?:@[^/\s"']+\/)?[^/\s"']+)[^\s"')]*/gu;

const messageOf = (error: unknown): string =>
  stripVTControlCharacters(error instanceof Error ? error.message : String(error));

/** Every problem the compiler found, or the one thing it threw. */
function problemsIn(error: unknown): readonly unknown[] {
  if (error instanceof Error && "errors" in error && Array.isArray(error.errors)) {
    const problems: readonly unknown[] = error.errors;
    return problems.length > 0 ? problems : [error];
  }
  return [error];
}

function sentence(message: string): string {
  const cause = message.split("Caused by:")[1]?.trim();
  const [first = ""] = (cause ?? message.replace(/^(?:\[[^\]]*\]\s*)+/u, "")).split("\n");
  const text = first.replace(WORK_PATH, "").replace(PACKAGE_PATH, "$1").trim();
  const place = PLACE.exec(message)?.[1];
  return place === undefined ? text : `${place}: ${text}`;
}

/** The error the author reads for whatever compiling the code threw. */
export function buildError(error: unknown, entry: string): CommandError {
  if (error instanceof CommandError) {
    return error;
  }
  const [first, ...others] = problemsIn(error);
  if (first instanceof Error && first.name === "CommandError") {
    return new CommandError("invalid_input", first.message, { cause: error });
  }
  const message = messageOf(first);
  if (message.includes('"default" is not exported by') && message.includes(ENTRY)) {
    return new CommandError(
      "invalid_input",
      `${entry} has no default export. Export the component with export default.`,
      { cause: error },
    );
  }
  const more = others.length === 0 ? "" : `. And ${String(others.length)} more.`;
  return new CommandError(
    "invalid_input",
    `The code failed to compile: ${sentence(message).replace(/\.$/u, "")}${more}`,
    { cause: error },
  );
}
