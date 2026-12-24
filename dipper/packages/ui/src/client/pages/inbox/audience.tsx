import type { ReactNode } from "react";
import { listed, type InboxPeople } from "@dipper/core/browser";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";
import { matchingPeople } from "./person-matches.ts";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";

// Keep large conversations readable without losing the complete list of readers.
export function shortList(names: string[]): string {
  return names.length > 3
    ? listed([...names.slice(0, 2), `${String(names.length - 2)} others`])
    : listed(names);
}

export function Audience({ people }: { readonly people: string[] }): ReactNode {
  if (people.length <= 3) {
    return <span>{listed(people)}</span>;
  }
  return (
    <details className="min-w-0 wrap-anywhere">
      <summary className="cursor-pointer hover:text-fg">{people.length} people</summary>
      <ul className="mt-1 max-h-32 overflow-y-auto overscroll-contain rounded-control border bg-card px-3 py-1.5">
        {people.map((person) => (
          <li key={person} className="py-1">
            {person}
          </li>
        ))}
      </ul>
    </details>
  );
}

interface Readers {
  readonly people: string[];
  readonly me: string;
  readonly directory: InboxPeople;
}

function Participants({ people, me, directory }: Readers) {
  const [query, setQuery] = useState("");
  const handles = new Map(directory.people.map(({ email, handle }) => [email, handle]));
  const members = people.map((email) => ({
    email,
    handle: handles.get(email) ?? `@${email.split("@")[0] ?? email}`,
  }));
  const matches = matchingPeople(members, query);
  return (
    <>
      {people.length > 8 ? (
        <Input
          type="search"
          value={query}
          aria-label="Search participants"
          placeholder="Search participants"
          className="shrink-0 text-base sm:text-sm"
          onChange={(e) => {
            setQuery(e.target.value);
          }}
        />
      ) : null}
      {matches.length ? (
        <ul className="overflow-y-auto overscroll-contain text-[13px]">
          {matches.map(({ email: person }) => (
            <li key={person} className="px-1 py-1.5 wrap-anywhere">
              {person}
              {person === me ? " (you)" : null}
            </li>
          ))}
        </ul>
      ) : (
        <p role="status" className="p-1 text-[13px] text-fg-2">
          No one in this thread matches.
        </p>
      )}
    </>
  );
}

// Keep the audience in view when a long thread opens at its most recent reply.
export function ThreadReaders(props: Readers): ReactNode {
  return (
    <Popover>
      <PopoverTrigger className="inline-flex max-w-full items-center gap-1 rounded-control px-1.5 py-2 text-[13px] font-medium text-fg-2 hover:bg-hover">
        {props.people.length} people <ChevronDownIcon className="size-3.5 shrink-0" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={12}
        aria-label="People in this thread"
        className="flex max-h-[min(22rem,var(--radix-popover-content-available-height))] max-w-[calc(100vw-1.5rem)] flex-col gap-2 p-2"
        onOpenAutoFocus={(e) => {
          if (!window.matchMedia("(pointer: fine)").matches) {
            e.preventDefault();
          }
        }}
      >
        <Participants {...props} />
      </PopoverContent>
    </Popover>
  );
}
