// The shared, authored part of context documents. Permissions, identity and activation
// are resolved by Dipper, never taken from this header.
import Type from "typebox";

export const Title = Type.String({
  minLength: 1,
  maxLength: 240,
  pattern: "^(?!.*[\\n\\r\\u2028\\u2029\\u0000])\\S(?:.*\\S)?$",
  description: "A short, single-line title in plain words, without a Markdown heading marker.",
});

const labels = { uniqueItems: true, maxItems: 50 };
export const Topics = Type.Array(Title, {
  ...labels,
  description: "Subjects in plain words for grouping related documents. These don't grant access.",
});
export const Aliases = Type.Array(Title, {
  ...labels,
  description: "Other names someone might search for.",
});

export const DocumentFields = {
  title: Title,
  topics: Type.Optional(Topics),
  aliases: Type.Optional(Aliases),
};

/** Inclusive workspace days and UTC instants. Each missing bound leaves that side open. */
export interface DocumentWindow {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly since?: string | undefined;
  readonly until?: string | undefined;
}

function recorded({ since, until }: DocumentWindow, at: string | undefined): boolean {
  if (at === undefined) {
    return since === undefined && until === undefined;
  }
  return (since === undefined || since <= at) && (until === undefined || at <= until);
}

/** Compare using the precision the reader sees. A one-day event supplies its start as its end. */
export function inWindow(
  window: DocumentWindow,
  first: string | undefined,
  last: string | undefined,
  at: string | undefined,
): boolean {
  const { from, to } = window;
  return (
    (to === undefined || first === undefined || first <= to) &&
    (from === undefined || last === undefined || from <= last) &&
    recorded(window, at)
  );
}
