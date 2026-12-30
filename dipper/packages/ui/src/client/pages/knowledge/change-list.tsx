// What changed across the company's entries, for developers and admins: each new version, who wrote
// it and when, and what it changed. It is about what Dipper knows. What people did in Dipper is the
// action log's (concept/measurement.md#the-action-log).
import type { ContextChange } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import type { Session } from "../../api.ts";
import type { Clock } from "../../data/clock.ts";
import type { KnowledgeEntry } from "../../data/knowledge-link.ts";
import { FieldChanges } from "./changes.tsx";
import { fromWords, KINDS } from "./entries.ts";
import { EventNotes, type EventNotesApi } from "./event-notes.tsx";

const DONE: Readonly<Record<ContextChange["action"], string>> = {
  added: "Added",
  updated: "Changed",
  corrected: "Correction added",
  withdrawn: "Removed",
  replaced: "Replaced by another entry",
};

interface ChangeListProps {
  readonly api: EventNotesApi;
  readonly again: number;
  readonly items: readonly ContextChange[];
  readonly session: Session;
  readonly clock: Clock;
  readonly onOpen: (entry: KnowledgeEntry) => void;
}

function Links({
  change,
  onOpen,
}: Pick<ChangeListProps, "onOpen"> & { readonly change: ContextChange }) {
  const { id, previous, corrects, correctsRevision, supersededBy, supersededByRevision } = change;
  const links: readonly (readonly [string, KnowledgeEntry | undefined])[] = [
    ["See the version before", previous === undefined ? undefined : { id, revision: previous }],
    [
      "See what it corrects",
      corrects === undefined ? undefined : { id: corrects, revision: correctsRevision },
    ],
    [
      "See what replaced it",
      supersededBy === undefined ? undefined : { id: supersededBy, revision: supersededByRevision },
    ],
  ];
  return (
    <div className="-ml-3 flex flex-wrap">
      {links.map(([label, entry]) =>
        entry === undefined ? null : (
          <Button
            key={label}
            size="sm"
            variant="ghost"
            className="text-label text-fg-2"
            aria-label={`${label}: ${change.title}`}
            onClick={() => {
              onOpen(entry);
            }}
          >
            {label}
          </Button>
        ),
      )}
    </div>
  );
}

export function ChangeList({
  api,
  again,
  items,
  session,
  clock,
  onOpen,
}: ChangeListProps): ReactNode {
  return (
    <ul aria-label="Changes" className="divide-y">
      {items.map((change) => {
        const { id, revision, type, title, action } = change;
        const Icon = KINDS[type].icon;
        return (
          <li key={`${id} ${revision} ${action}`} className="flex items-start gap-3 px-5 py-3.5">
            <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-3" />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <div>
                <button
                  type="button"
                  className="text-left text-body font-medium wrap-anywhere text-foreground hover:underline"
                  onClick={() => {
                    onOpen({ id, revision });
                  }}
                >
                  {title}
                </button>
                <p className="text-caption text-fg-3">
                  {[DONE[action], KINDS[type].one, fromWords(change, session.current, clock)]
                    .filter((part) => part !== "")
                    .join(" · ")}
                </p>
              </div>
              {change.changes.length === 0 ? null : (
                <FieldChanges changes={change.changes} clock={clock} />
              )}
              {type === "event" && action === "updated" ? (
                <EventNotes entry={change} {...{ api, session, again, onOpen }} />
              ) : null}
              <Links change={change} onOpen={onOpen} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
