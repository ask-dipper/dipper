// A command's input: JSON on the command line, in a file, or on stdin.
import { readFileSync } from "node:fs";
import { isRecord } from "@dipper/core";
import { takesSecret } from "./secret-input.ts";
import type { Arguments } from "./arguments.ts";
import { CallError, messageOf } from "./io.ts";

function parseInput(text: string | undefined, json: boolean): unknown {
  if (text === undefined) {
    return {};
  }
  try {
    const input: unknown = JSON.parse(text);
    return input;
  } catch (error) {
    if (error instanceof SyntaxError) {
      // Node's message quotes the input, which --json callers may log.
      throw new CallError(
        "invalid_input",
        json ? "The input isn't valid JSON." : `The input isn't valid JSON: ${error.message}`,
      );
    }
    throw error;
  }
}

/** The input as the arguments give it. Throws a CallError for text that isn't JSON. */
export function inputOf(args: Arguments): unknown {
  const input = readInput(args);
  if (args.positionals[0] !== "mcp.call" || !isRecord(input)) {
    return input;
  }
  if ("confirm" in input) {
    throw new CallError("invalid_input", "Use --confirm for this call, not a field in the JSON.");
  }
  return args.values.confirm === true ? { ...input, confirm: true } : input;
}

function readInput({ values, positionals }: Arguments): unknown {
  const [name = "", text] = positionals;
  const file = values["input-file"];
  if (file === undefined) {
    return parseInput(text, values.json === true || takesSecret(name));
  }
  let read;
  try {
    read = readFileSync(file === "-" ? 0 : file, "utf8");
  } catch (error) {
    throw new CallError("invalid_input", `Couldn't read JSON input: ${messageOf(error)}`);
  }
  // A file can hold a key, so its text is never quoted back.
  return parseInput(read, true);
}
