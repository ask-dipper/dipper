import { mentions, messageParts, type InboxPeople, type InboxProposal } from "@dipper/core/browser";

// Keep drafts local. A clear request for one coworker can ask for their attention,
// never supply executable arguments or authorize a change on their behalf.
const direct =
  /(?:^|[,.!?\n]\s*)(?:(?:hi|hey|hello),?\s+)?(?:(can|could|would|will)\s+)?(@[\w-]+)(?:[,:]|\s*[-–—])?\s+(.+)$/isu;
const trailing = /^(.+?)[,\s]+(@[\w-]+)[.!?]*(?:\n|$)/isu;
const action =
  /^(?:look (?:at|into|over)|take a look|(?:double[ -]?)?check(?![ -](?:in|out|this out)\b)|investigate|review|dig into|figure out|find out|verify|confirm|debug|follow up|reload|fix|send|share|pull|explain|tell (?:me|us)|help (?:me |us )?(?:with|investigate))\b/iu;
const polite =
  /^(?:(?:can|could|will|would) you (?:please |be able to )?|any chance you can |please )/iu;
const mind =
  /^(?:(?:would|do) you )?mind (?:looking (?:at|into)|taking a look|checking(?![ -](?:in|out)\b)|investigating|reviewing|verifying|confirming)\b/iu;

// A progress update ("looking into it") or noun ("review is done") isn't an
// imperative. With no explicit question, accept only an unambiguous instruction.
function asks(words: string) {
  if (/\b(?:never ?mind|no need|disregard|ignore (?:this|that)|scratch that)\b/iu.test(words)) {
    return false;
  }
  const compact = words.replace(/\s+/gu, " ");
  if (mind.test(compact)) {
    return true;
  }
  const task = compact.replace(polite, "");
  if (!action.test(task) && !action.test(task.replace(/^help (?:me |us )?/iu, ""))) {
    return false;
  }
  return (
    task !== compact ||
    /^(?:look (?:at|into)|take a look|dig into|find out|figure out|help (?:me|us))\s|^\S+ (?:the|this|these|our|that|those|why|what|whether|if)\b/iu.test(
      task,
    )
  );
}

function question(text: string, handle: string) {
  const start = direct.exec(text);
  if (start && /:\s*$/u.test(text.slice(0, start.index))) {
    return undefined;
  }
  if (start?.[2]?.toLowerCase() === handle) {
    return start[1] === undefined ? start[3] : `${start[1]} you ${start[3] ?? ""}`;
  }
  return trailingQuestion(text, handle);
}

function trailingQuestion(text: string, handle: string) {
  const end = trailing.exec(text);
  return end?.[2]?.toLowerCase() === handle ? end[1] : undefined;
}

export function requestFrom(
  text: string,
  directory: InboxPeople,
  me: string,
): InboxProposal | undefined {
  const investigation = text.trim();
  if (investigation.length > 2000) {
    return undefined;
  }
  const handles = mentions(investigation);
  const person = directory.people.find(({ handle }) => handle === handles[0]);
  if (handles.length !== 1 || !person || person.email === me) {
    return undefined;
  }
  // Links can precede the ask. Read only the surrounding prose, keeping the
  // original message (including every link) for the recipient.
  const prose = messageParts(investigation)
    .map((part) => (part.address === true ? " " : part.text))
    .join("")
    .trimStart();
  const words = question(prose, person.handle);
  return words !== undefined && asks(words) ? { to: person.email, investigation } : undefined;
}
