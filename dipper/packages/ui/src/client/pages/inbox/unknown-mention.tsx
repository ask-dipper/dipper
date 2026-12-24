import type { ReactNode } from "react";
import { HANDLES, mentions, messageParts, type InboxPeople } from "@dipper/core/browser";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { shortList } from "./audience.tsx";

export function missingNames(text: string, directory: InboxPeople, kept: string[]): string[] {
  const known = new Set(["@dipper", ...kept, ...directory.people.map(({ handle }) => handle)]);
  return mentions(text).filter((name) => !known.has(name));
}

function correction(text: string, name: string, handle: string) {
  return messageParts(text)
    .map((part) =>
      part.address === true
        ? part.text
        : part.text.replace(HANDLES, (word: string) =>
            word.toLowerCase() === name ? handle : word,
          ),
    )
    .join("");
}

interface NoticeProps {
  readonly missing: string[];
  readonly directory: InboxPeople;
  readonly text: string;
  readonly replace: (text: string) => void;
  readonly keep: () => void;
}

export function UnknownMention({
  missing,
  directory,
  text,
  replace,
  keep,
}: NoticeProps): ReactNode {
  const name = missing[0];
  if (name === undefined) {
    return null;
  }
  const same = directory.people.filter(({ email }) => `@${email.split("@")[0] ?? ""}` === name);
  const suggestion = same.length === 1 ? same[0]?.handle : undefined;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[13px] group-has-[[role=listbox]]/composer:hidden">
      <span role="status" className="wrap-anywhere text-warning">
        No match for {shortList(missing)}.
      </span>
      {suggestion !== undefined ? (
        <Button
          variant="outline"
          size="xs"
          onClick={() => {
            replace(correction(text, name, suggestion));
          }}
        >
          Use {suggestion}
        </Button>
      ) : null}
      <Button size="xs" variant="ghost" onClick={keep}>
        Keep as text
      </Button>
    </div>
  );
}

interface NameChoice {
  readonly start: number;
  readonly name: string;
  readonly options: string[];
  readonly prefix: string;
  readonly known: boolean;
}

// “@Dev Reed” can match the valid handle @dev as well as @dev-reed.
// Keep URLs intact and ask before using any part of a teammate’s name.
function matchName(
  text: string,
  directory: InboxPeople,
  kept: string[],
  start: number,
  prefix: string,
) {
  const lower = text.slice(0, 256).toLowerCase();
  const names = directory.people
    .flatMap(({ handle }) => {
      const full = handle.replaceAll(/[-_]/gu, " ");
      if (!full.startsWith(`${prefix} `) || !lower.startsWith(full)) {
        return [];
      }
      return /[\p{L}\p{N}_@+-]/u.test(lower.charAt(full.length)) ? [] : [{ full, handle }];
    })
    .toSorted((a, b) => b.full.length - a.full.length);
  const name = names[0]?.full;
  if (name === undefined || kept.includes(name)) {
    return undefined;
  }
  const options = names.filter((x) => x.full === name).map((x) => x.handle);
  const known = prefix === "@dipper" || directory.people.some(({ handle }) => handle === prefix);
  return { start, name, options, prefix, known };
}

function inPart(part: string, directory: InboxPeople, kept: string[], offset: number) {
  for (const match of part.matchAll(HANDLES)) {
    if (part.charAt(match.index + match[0].length) !== " ") {
      continue;
    }
    const found = matchName(
      part.slice(match.index),
      directory,
      kept,
      offset + match.index,
      match[0].toLowerCase(),
    );
    if (found) {
      return found;
    }
  }
  return undefined;
}

export function nameChoice(
  text: string,
  directory: InboxPeople,
  kept: string[],
): NameChoice | undefined {
  let offset = 0;
  for (const part of messageParts(text)) {
    const match = part.address === true ? undefined : inPart(part.text, directory, kept, offset);
    if (match) {
      return match;
    }
    offset += part.text.length;
  }
  return undefined;
}

export function ResolveName({
  choice,
  text,
  replace,
  keep,
}: {
  readonly choice: NameChoice;
  readonly text: string;
  readonly replace: (text: string) => void;
  readonly keep: (names: string[]) => void;
}): ReactNode {
  const { start, name, options, prefix, known } = choice;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13px] group-has-[[role=listbox]]/composer:hidden">
      <span role="status" className="wrap-anywhere">
        Who did you mean?
      </span>
      {options.map((handle) => (
        <Button
          key={handle}
          size="xs"
          variant="outline"
          onClick={() => {
            replace(text.slice(0, start) + handle + text.slice(start + name.length));
          }}
        >
          Use {handle}
        </Button>
      ))}
      <Button
        size="xs"
        variant="ghost"
        onClick={() => {
          keep(known ? [name] : [name, prefix]);
        }}
      >
        {known ? `Keep ${prefix}` : "Keep as text"}
      </Button>
    </div>
  );
}
