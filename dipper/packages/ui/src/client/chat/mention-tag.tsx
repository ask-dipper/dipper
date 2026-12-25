// A mention as the conversation shows it (concept/chat.md#mentions): a metric's words with its card,
// a component's title, or an app's, a hub's, or a page's title, which opens it. The person's
// questions draw their tags with it, and so do the agent's answers when they name the same things.
import { isMentionKind, mentionName, mentionNamed, mentionPath } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Link } from "../navigation/router.tsx";
import { MentionIcon } from "./mention-icon.tsx";
import { MetricTag } from "./metric-tag.tsx";

/** A tag's words, the kind of thing it names, and that thing's ID. */
export function MentionTag({
  words,
  kind,
  named,
}: Record<"words" | "kind" | "named", string>): ReactNode {
  if (kind === "person") {
    return (
      <span
        data-mention={`person:${named}`}
        className="rounded-chip bg-brand-tint px-1 font-medium text-brand-strong"
      >
        @{words}
      </span>
    );
  }
  if (kind === "metric") {
    return <MetricTag member={named}>{words}</MetricTag>;
  }
  if (!isMentionKind(kind)) {
    return words;
  }
  const path = mentionPath({ kind, id: named });
  const inside = (
    <>
      <MentionIcon kind={kind} id={named} className="mr-0.5 size-3.5" />
      {words}
    </>
  );
  return path === undefined ? (
    <span data-component={named}>{inside}</span>
  ) : (
    <Link
      href={path}
      data-mention={mentionName({ kind, id: named })}
      className="underline underline-offset-2"
    >
      {inside}
    </Link>
  );
}

interface AnswerMentionProps {
  /** What the tag names, such as app:weekly-sales. */
  readonly to?: string;
  readonly children?: ReactNode;
}

/**
 * An app, a hub, or a page an answer names with the person's own tag, such as
 * [Weekly sales](app:weekly-sales): a link that opens it, as in the question.
 */
export function AnswerMention({ to = "", children }: AnswerMentionProps): ReactNode {
  const words = typeof children === "string" ? children : "";
  const named = mentionNamed(to);
  return named === undefined ? (
    words
  ) : (
    <MentionTag words={words} kind={named.kind} named={named.id} />
  );
}
