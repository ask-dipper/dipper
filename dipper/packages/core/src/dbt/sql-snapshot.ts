// A legacy snapshot keeps its query, key, history settings and all surrounding text.
// Only a literal list in a leading config call can be rewritten.
import { CommandError } from "../errors.ts";

function unsupported(): never {
  throw new CommandError(
    "invalid_input",
    "Expected one SQL snapshot with a leading check strategy and a literal check_cols list.",
  );
}

function argument(args: RegExp, config: string) {
  const match = args.exec(config);
  if (!match) {
    return unsupported();
  }
  const [whole, key, value] = match;
  if (key === undefined || value === undefined) {
    return unsupported();
  }
  return { key, value, offset: match.index + whole.indexOf("[") };
}

/** Only accept simple config arguments. A quoted value cannot masquerade as a setting. */
function comparisonList(config: string): { start: number; length: number } {
  const args =
    /\s*(\w+)\s*=\s*('[^'\\]*'|"[^"\\]*"|\w+|\[\s*(?:['"]\w+['"]\s*,\s*)*['"]\w+['"]\s*,?\s*\])\s*(?:,|$)/uy;
  const seen = new Set<string>();
  let list;
  while (config.slice(args.lastIndex).trim() !== "") {
    const { key, value, offset } = argument(args, config);
    if (seen.has(key)) {
      return unsupported();
    }
    seen.add(key);
    if (key === "strategy" && !/^(['"])check\1$/u.test(value)) {
      return unsupported();
    }
    if (key === "check_cols" && value.startsWith("[")) {
      list = { start: offset, length: value.length };
    }
  }
  if (!seen.has("strategy") || list === undefined) {
    return unsupported();
  }
  return list;
}

export function withComparisonColumns(
  text: string,
  name: string,
  columns: readonly string[],
): string {
  const block =
    /^\s*\{%-?\s*snapshot\s+(\w+)\s*-?%\}\s*\{\{-?\s*config\s*\(([^{}()]*)\)\s*-?\}\}/u.exec(text);
  if (!block || block[1] !== name || block[2] === undefined) {
    return unsupported();
  }
  const list = comparisonList(block[2]);
  const start = block[0].indexOf("(") + 1 + list.start;
  return text.slice(0, start) + JSON.stringify(columns) + text.slice(start + list.length);
}
