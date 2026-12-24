// Extracts and strips trailing <routine-summary> blocks from recurring routine replies.
import { VALUE_TAG, withoutTags } from "@dipper/core";

const MAX_SUMMARY_CHARS = 500;
const OPEN_TAG = "<routine-summary";
const COMPLETE_SUMMARY =
  /\s*<routine-summary(?:\s+quiet=["']?(true|false)["']?)?\s*>([\s\S]*?)<\/routine-summary>\s*$/;
const UNCLOSED_SUMMARY = /\s*<routine-summary\b[\s\S]*$/;

function plainSummaryText(text: string): string {
  return withoutTags(text).replaceAll(VALUE_TAG, "$1");
}

function normalizeSummary(text: string): string | null {
  const collapsed = plainSummaryText(text).replaceAll(/\s+/g, " ").trim();
  if (collapsed === "") {
    return null;
  }
  return collapsed.length <= MAX_SUMMARY_CHARS
    ? collapsed
    : `${collapsed.slice(0, MAX_SUMMARY_CHARS - 1).trimEnd()}…`;
}

interface ParsedRoutineReply {
  readonly quiet: boolean;
  readonly summary: string | null;
}

/**
 * Parses the structured summary and optional `quiet` flag from a settled routine reply.
 * For non-recurring runs returns `{ quiet: false, summary: null }`.
 */
export function parseRoutineReply(
  rawText: string,
  options: { readonly recurring: boolean; readonly allowQuiet: boolean },
): ParsedRoutineReply {
  if (!options.recurring) {
    return { quiet: false, summary: null };
  }
  const match = COMPLETE_SUMMARY.exec(rawText);
  if (match !== null) {
    const inner = normalizeSummary(match[2] ?? "");
    const visible = normalizeSummary(rawText.slice(0, match.index));
    return {
      quiet: options.allowQuiet && match[1] === "true",
      summary: inner ?? visible,
    };
  }
  return {
    quiet: false,
    summary: normalizeSummary(rawText),
  };
}

/** Removes any trailing completed `<routine-summary>` tag before showing an answer in chat. */
export function stripRoutineSummary(text: string): string {
  return text.replace(COMPLETE_SUMMARY, "");
}

/** Strips completed, unclosed, or partial `<routine-summary` prefixes during live streaming. */
export function stripStreamingRoutineSummary(text: string): string {
  const withoutComplete = stripRoutineSummary(text);
  const stripped = withoutComplete.replace(UNCLOSED_SUMMARY, "");
  const lt = stripped.lastIndexOf("<");
  if (lt === -1) {
    return stripped;
  }
  const tail = stripped.slice(lt);
  return OPEN_TAG.startsWith(tail) ? stripped.slice(0, lt) : stripped;
}
