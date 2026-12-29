// Pure release-note parsing, Node-free so both core and the Stack page can separate breaking
// changes and upgrade steps from ordinary changes.

export interface ReleaseChange {
  /** The change description, with leading "Breaking:" and trailing "Upgrade step: ..." removed. */
  readonly text: string;
  /** Whether the changelog entry starts with "Breaking:". */
  readonly breaking: boolean;
  /** The upgrade step when one is required; undefined when the entry says "Upgrade step: none." */
  readonly upgradeStep?: string | undefined;
}

const BREAKING_PREFIX = /^Breaking:\s*/u;
const UPGRADE_STEP = /\s*Upgrade\s+step:\s*([\s\S]*)$/u;
const NONE_ONLY = /^none\.?$/iu;

function parseEntry(raw: string): ReleaseChange {
  const trimmed = raw.trim();
  const breaking = BREAKING_PREFIX.test(trimmed);
  const withoutBreaking = breaking ? trimmed.replace(BREAKING_PREFIX, "") : trimmed;
  const match = UPGRADE_STEP.exec(withoutBreaking);
  if (match === null) {
    return { text: withoutBreaking.trim(), breaking };
  }
  const stepText = (match[1] ?? "").trim();
  const text = withoutBreaking.slice(0, match.index).trim();
  const upgradeStep = NONE_ONLY.test(stepText) ? undefined : stepText;
  return upgradeStep === undefined ? { text, breaking } : { text, breaking, upgradeStep };
}

/** Splits a release's markdown bullet list into structured changes. */
export function parseReleaseNotes(markdown: string): ReleaseChange[] {
  const normalized = markdown.replace(/\r\n/gu, "\n").trim();
  if (normalized === "") {
    return [];
  }
  const parts = normalized.split(/^- /mu).slice(1);
  if (parts.length === 0) {
    return [{ text: normalized, breaking: false }];
  }
  return parts
    .map(parseEntry)
    .filter((entry) => entry.text !== "" || entry.upgradeStep !== undefined);
}
