// Words for a draft's changes: each change as Review lists it, and the commit message publish
// writes from them all (concept/edit-lifecycle.md).
import type { AppOp } from "../apps/ops/schema.ts";
import type { DraftEntry } from "./schema.ts";

/** A component's title, or its id when it has none. */
export type TitleOf = (component: string) => string;

const WORDS: Readonly<Record<AppOp["op"], string>> = {
  "component.add": "add",
  "component.update": "change",
  "component.remove": "remove",
  "layout.move": "move",
  "layout.resize": "resize",
  "dataset.add": "add dataset",
  "dataset.update": "change dataset",
  "dataset.remove": "remove dataset",
  "input.add": "add input",
  "input.update": "change input",
  "input.remove": "remove input",
  "callout.add": "add callout",
  "callout.update": "change callout",
  "callout.remove": "remove callout",
};

function describeOp(op: AppOp, titleOf: TitleOf): string {
  if (op.op === "component.add") {
    return `add ${op.component.title ?? op.component.id}`;
  }
  if ("callout" in op) {
    return WORDS[op.op];
  }
  return `${WORDS[op.op]} ${"id" in op ? titleOf(op.id) : op.name}`;
}

/** One change in a few words, such as: resize Revenue trend. */
export function describeEntry(entry: DraftEntry, titleOf: TitleOf): string {
  return entry.kind === "restore"
    ? `restore the version from ${entry.commit.slice(0, 7)}`
    : describeOp(entry.op, titleOf);
}

/** How many changes a commit message names before it counts the rest. */
const NAMED = 4;

/** Each change in a few words, a run of the same change once, the first few named. */
function changeWords(
  entries: readonly DraftEntry[],
  titleOf: TitleOf,
  created: boolean,
): readonly string[] {
  const words = [
    ...(created ? ["create the app"] : []),
    ...entries.map((entry) => describeEntry(entry, titleOf)),
  ].filter((word, i, all) => word !== all[i - 1]);
  const rest = words.length - NAMED;
  return rest > 1 ? [...words.slice(0, NAMED), `and ${String(rest)} more changes`] : words;
}

/**
 * The commit message for publishing the changes, such as: Weekly sales: add Orders by channel,
 * resize Revenue trend. A change made twice in a row is named once.
 */
export function publishMessage(
  title: string,
  entries: readonly DraftEntry[],
  titleOf: TitleOf,
  created: boolean,
): string {
  const words = changeWords(entries, titleOf, created);
  return `${title}: ${words.length === 0 ? "publish" : words.join(", ")}`;
}

/**
 * The changes as one sentence, in the words of the commit message, such as: Add Orders by
 * channel, resize Revenue trend. Undefined for no changes.
 */
export function changesSentence(
  entries: readonly DraftEntry[],
  titleOf: TitleOf,
  created: boolean,
): string | undefined {
  const text = changeWords(entries, titleOf, created).join(", ");
  return text === "" ? undefined : `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}
