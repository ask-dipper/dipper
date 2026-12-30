// The markdown component's text, drawn as Markdown with raw HTML left out, and images as their alt
// text: the agent writes notes into drafts, and an image's address could carry data out as soon as
// the draft draws (concept/agent-runtime.md#untrusted-content).
import type { ReactNode } from "react";
import Markdown from "react-markdown";
import { cn } from "../../vendor/shadcn/utils.ts";
import { AltText } from "./alt-text.tsx";

/** A file's first line when it is a heading in plain words, such as "# Notes", and the rest. */
const HEADED = /^\s*#{1,6}[ \t]+([^\n*_`[\]<>]+?)[ \t]*#*[ \t]*(?:\n+|$)/;

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The title a Markdown tile shows in its bar, and the text under it. A tile is titled once: the
 * component's `title`, or with none set, the file's first heading, which then isn't drawn again
 * in the text. Neither is a first heading that repeats the component's title. One that says
 * something else stays.
 */
export function titled(
  text: string,
  title: string | undefined,
): { title: string | undefined; text: string } {
  const [whole, heading] = HEADED.exec(text) ?? [];
  if (whole === undefined || heading === undefined) {
    return { title, text };
  }
  if (title !== undefined && !same(title, heading)) {
    return { title, text };
  }
  return { title: title ?? heading.trim(), text: text.slice(whole.length) };
}

const COMPONENTS = { img: AltText };

export function MarkdownText({
  text,
  className,
  links = true,
  whole = false,
}: {
  text: string;
  className?: string;
  links?: boolean;
  /** Its card grows to show all of it, as a file can't scroll (styles.css). */
  whole?: boolean;
}): ReactNode {
  return (
    <div
      data-fit
      data-whole={whole || undefined}
      className={cn(
        "h-full overflow-auto text-body leading-6 [&_a]:underline [&_a]:decoration-line-strong [&_a]:underline-offset-2 hover:[&_a]:decoration-current [&_h1]:text-lead [&_h1]:font-semibold [&_h2]:font-semibold [&_li]:ml-4 [&_ol]:list-decimal [&_p]:mb-2 [&_p:last-child]:mb-0 [&_ul]:list-disc",
        className,
      )}
    >
      <Markdown
        skipHtml
        components={COMPONENTS}
        disallowedElements={links ? [] : ["a"]}
        unwrapDisallowed
      >
        {text}
      </Markdown>
    </div>
  );
}
