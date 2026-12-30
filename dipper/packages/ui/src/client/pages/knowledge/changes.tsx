// What changed in an entry: the parts that differ, each as it was and as it is. A long text shows
// line by line. The page only draws a change it was given and never says why it was made.
import {
  DocumentAudience as Audience,
  type ContextChange,
  type ContextItem,
} from "@dipper/core/browser";
import { ArrowRightIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Value } from "typebox/value";
import { MarkdownText } from "../../components/markdown.tsx";
import { More } from "../../components/more.tsx";
import { dayOf } from "../../data/when.ts";
import type { Clock } from "../../data/clock.ts";
import { memberLabel } from "../../data/member-label.ts";
import { FileDiff } from "../../drafts/file-diff.tsx";
import { audienceWords } from "./delivery.ts";
import { COMPANY, USES } from "./entries.ts";

type FieldChange = ContextChange["changes"][number];

const FIELDS: Readonly<Record<string, string>> = {
  title: "Title",
  text: "Text",
  description: "Description",
  summary: "Short version",
  topics: "Topics",
  aliases: "Also called",
  subjects: "About",
  evidence: "Backed up by",
  marker: "Kind of event",
  scope: "Only for",
  link: "More about it",
  from: "Starts",
  to: "Ends",
  dates: "Dates",
  state: "Status",
  audience: "Who can read it",
  activation: "When Dipper reads it",
  alwaysFor: "In every answer for",
};

const labelOf = (field: string): string =>
  FIELDS[field] ?? `${field.charAt(0).toUpperCase()}${field.slice(1)}`;

/** A change that fits on a line, where both sides can stand next to each other. */
const isShort = ({ field, before, after }: FieldChange): boolean =>
  field !== "text" && !`${before}${after}`.includes("\n") && before.length + after.length <= 200;

/** "app weekly-sales, member orders.count" as people call them. */
const subjectsWords = (value: string): string =>
  value
    .split(", ")
    .map((subject) => {
      const [kind = "", ...name] = subject.split(" ");
      return kind === "workspace" ? COMPANY : memberLabel(name.join(" "));
    })
    .join(", ");

/** An audience, which a change carries as JSON. One this page can't read shows as it came. */
function readersWords(value: string): string {
  try {
    const audience: unknown = JSON.parse(value);
    return Value.Check(Audience, audience) ? audienceWords(audience) : value;
  } catch {
    return value;
  }
}

const whenRead = (value: string): string =>
  Object.entries(USES).find(([use]) => use === value)?.[1].short ?? value;
const plainWords = (value: string): string => value.replaceAll("_", " ");

/** The fields that don't read well as they come: days as days, and names in words. */
const WORDS: Readonly<Record<string, (value: string, now: Date) => string>> = {
  from: (value, now) => dayOf(value, now, "UTC"),
  to: (value, now) => dayOf(value, now, "UTC"),
  subjects: subjectsWords,
  audience: readersWords,
  alwaysFor: readersWords,
  activation: whenRead,
  marker: plainWords,
  scope: (value) => plainWords(value.replaceAll(/[{}[\]"]/gu, "")),
};

/** What stands where a field had no value. Without a limit, an entry is for everyone. */
const NONE: Readonly<Record<string, string>> = { audience: "everyone", alwaysFor: "everyone" };

const valueWords = (field: string, value: string, now: Date): string =>
  value.trim() === "" ? (NONE[field] ?? "none") : (WORDS[field]?.(value, now) ?? value);

function ShortChange({ change, now }: { readonly change: FieldChange; readonly now: Date }) {
  return (
    <li className="wrap-anywhere">
      <span className="text-fg-3">{labelOf(change.field)}: </span>
      <span className="text-fg-2">{valueWords(change.field, change.before, now)}</span>
      <ArrowRightIcon aria-hidden className="mx-1.5 inline size-3.5 text-fg-3" />
      <span className="sr-only"> changed to </span>
      <span className="font-medium text-foreground">
        {valueWords(change.field, change.after, now)}
      </span>
    </li>
  );
}

interface FieldChangesProps {
  readonly changes: readonly FieldChange[];
  readonly clock: Clock;
  /** Shows a long text's lines from the start, where the person asked to compare. */
  readonly open?: boolean;
}

export function FieldChanges({ changes, clock, open = false }: FieldChangesProps): ReactNode {
  const short = changes.filter(isShort);
  const long = changes.filter((change) => !isShort(change));
  return (
    <div className="flex min-w-0 flex-col gap-2 text-label">
      {short.length === 0 ? null : (
        <ul className="flex flex-col gap-1">
          {short.map((change) => (
            <ShortChange key={change.field} change={change} now={clock.now} />
          ))}
        </ul>
      )}
      {long.map(({ field, before, after }) => (
        <More key={field} label={`${labelOf(field)}, before and after`} startsOpen={open}>
          <FileDiff file={labelOf(field)} before={before} after={after} />
        </More>
      ))}
    </div>
  );
}

export const VERSIONS: Readonly<Record<ContextItem["state"], string>> = {
  draft: "Your draft",
  published: "Current version",
  replaced: "Earlier version",
  withdrawn: "Later removed",
};

/** An entry's own words, as Markdown. */
export const EntryText = ({ text }: { readonly text: string }): ReactNode => (
  <MarkdownText
    text={text}
    className="h-auto max-h-96 overflow-y-auto text-body leading-relaxed wrap-anywhere text-foreground [&_:is(h1,h2,h3)]:mb-2 [&_li]:mb-1.5 [&_li]:ml-5 [&_ol]:mb-2 [&_ul]:mb-2"
  />
);
