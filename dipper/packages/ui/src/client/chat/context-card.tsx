// What people wrote that the agent read, under "View activity" (concept/chat.md#a-run-in-progress):
// where each item came from, and behind "What it says" the exact text the agent was given.
import type { ContextRead } from "@dipper/agent/browser";
import type { ReactNode } from "react";
import { More } from "../components/more.tsx";
import { formatDay } from "../data/format.ts";

type Source = ContextRead["sources"][number];

const KINDS: Readonly<Record<Source["kind"], string>> = {
  brief: "Brand context",
  term: "Business term",
  event: "Event",
  note: "Note",
};

/** An author the person may not see comes masked, as "[email]", which says nothing here. */
const byline = (author: string | undefined): string =>
  author?.includes("@") === true ? ` by ${author}` : "";

function sourceLine(source: Source): string {
  const { kind, label, author, date, corrects, corrected, replaced } = source;
  const day = date === undefined ? [] : [formatDay(date.slice(0, 10))];
  const what = kind === "brief" || label === undefined ? KINDS[kind] : `${KINDS[kind]}: ${label}`;
  return [
    // An event's date is the day someone added it, not the day it happened.
    ...(kind === "event"
      ? [what, [`added${byline(author)}`, ...day].join(byline(author) === "" ? " " : ", ")]
      : [`${what}${byline(author)}`, ...day]),
    ...(corrects === undefined ? [] : ["corrects another note"]),
    ...(replaced === true ? ["replaced since"] : []),
    ...(corrected === true ? ["corrected since"] : []),
  ].join(" · ");
}

export function ContextCard({ context }: { readonly context: ContextRead }): ReactNode {
  const { sources, text, more } = context;
  return (
    <section
      aria-label="What Dipper read"
      className="flex min-w-0 flex-col gap-2 rounded-card border bg-background p-3 text-body"
    >
      <p className="font-medium">What Dipper read</p>
      <ul className="flex min-w-0 flex-col gap-0.5 text-caption wrap-anywhere text-fg-2">
        {sources.map((source) => (
          <li key={`${source.kind} ${source.id} ${source.revision ?? ""}`}>{sourceLine(source)}</li>
        ))}
      </ul>
      {more ? (
        <p className="text-caption text-fg-2">Some was left out or shortened to fit.</p>
      ) : null}
      <More label="What it says">
        <pre className="max-h-72 overflow-auto rounded-chip bg-sunken p-2 font-sans text-caption leading-relaxed whitespace-pre-wrap wrap-anywhere text-foreground">
          {text}
        </pre>
      </More>
    </section>
  );
}
