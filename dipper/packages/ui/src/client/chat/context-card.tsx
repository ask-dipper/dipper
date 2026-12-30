// What people wrote that the agent found or opened, under "View activity" (concept/chat.md#a-run-in-progress):
// where each item came from, and behind "What it says" the exact text the agent was given.
import type { ContextRead } from "@dipper/agent/browser";
import type { ReactNode } from "react";
import { More } from "../components/more.tsx";
import { formatDay } from "../data/format.ts";
import { knowledgeLink } from "../data/knowledge-link.ts";
import { Link } from "../navigation/router.tsx";

type Source = ContextRead["sources"][number];

const KINDS: Readonly<Record<Source["kind"], string>> = {
  // Conversations from before context.search call it a brief.
  brief: "Brand context",
  brand: "Brand context",
  term: "Business term",
  event: "Event",
  note: "Note",
  instruction: "Instruction",
};

/** An author the person may not see comes masked, as "[email]", which says nothing here. */
const byline = (author: string | undefined): string =>
  author?.includes("@") === true ? ` by ${author}` : "";

/** What a source is, by its title when it has one. A brief's label only repeats its kind. */
function nameOf({ kind, label }: Source): string {
  const titled = kind !== "brief" && label !== undefined && label !== KINDS[kind];
  return titled ? `${KINDS[kind]}: ${label}` : KINDS[kind];
}

/** Who wrote it and when. An event's date is the day someone added it, not the day it happened. */
function attribution({ kind, author, date }: Source): string {
  const by = byline(author);
  const day = date === undefined ? [] : [formatDay(date.slice(0, 10))];
  if (kind === "event") {
    return [`added${by}`, ...day].join(by === "" ? " " : ", ");
  }
  return [...(by === "" ? [] : [by.trim()]), ...day].join(", ");
}

function detailsOf(source: Source): string[] {
  const { corrects, corrected, replaced, withdrawn } = source;
  const attributed = attribution(source);
  return [
    ...(attributed === "" ? [] : [attributed]),
    ...(corrects === undefined ? [] : ["corrects another note"]),
    ...(withdrawn === true ? ["withdrawn"] : []),
    ...(replaced === true ? ["replaced since"] : []),
    ...(corrected === true ? ["corrected since"] : []),
  ];
}

/**
 * One source, its name leading to the version Dipper read. Conversations from before
 * context.search never kept both a title and a version, and their IDs open nothing.
 */
function SourceLine({ source }: { readonly source: Source }): ReactNode {
  const { id, revision, label } = source;
  const name = nameOf(source);
  return (
    <li>
      {label === undefined || revision === undefined ? (
        name
      ) : (
        <Link
          href={knowledgeLink({ id, revision })}
          className="text-foreground underline decoration-dotted underline-offset-2 hover:decoration-solid"
        >
          {name}
        </Link>
      )}
      {detailsOf(source).map((detail) => ` · ${detail}`)}
    </li>
  );
}

export function ContextCard({ context }: { readonly context: ContextRead }): ReactNode {
  const { sources, text, more, found } = context;
  const title = found === true ? "What Dipper found" : "What Dipper read";
  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col gap-2 rounded-card border bg-background p-3 text-body"
    >
      <p className="font-medium">{title}</p>
      <ul className="flex max-h-72 min-w-0 flex-col gap-0.5 overflow-auto text-caption wrap-anywhere text-fg-2">
        {sources.map((source) => (
          <SourceLine
            key={`${source.kind} ${source.id} ${source.revision ?? ""}`}
            source={source}
          />
        ))}
      </ul>
      {more ? (
        <p className="text-caption text-fg-2">
          {found === true ? "There are more." : "Some was left out or shortened to fit."}
        </p>
      ) : null}
      <More label="What it says">
        <pre className="max-h-72 overflow-auto rounded-chip bg-sunken p-2 font-sans text-caption leading-relaxed whitespace-pre-wrap wrap-anywhere text-foreground">
          {text}
        </pre>
      </More>
    </section>
  );
}
