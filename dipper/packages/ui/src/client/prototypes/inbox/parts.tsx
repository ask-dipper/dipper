// The small pieces both inbox layouts share: who a message is from, and what is attached to it.
import { ArrowUpRightIcon, BellIcon, LinkIcon, LockIcon, RepeatIcon, UsersIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { AnswerCard } from "../../chat/answer-card.tsx";
import { FileChip } from "../../chat/attachments.tsx";
import { Avatar } from "../../components/avatar.tsx";
import { Tile } from "../../components/look.tsx";
import { STATUS_CHIP } from "../../components/status-chip.tsx";
import { formatAsOf } from "../../data/as-of.ts";
import { PEOPLE } from "./data.ts";
import {
  lastMessage,
  NOW,
  TIMEZONE,
  type Attachment,
  type Author,
  type Conversation,
  type PersonId,
} from "./model.ts";

/** "You", "Dipper", "Priya", or "Priya’s Dipper", as `me` reads it. */
export function nameOf({ person, dipper }: Author, me: PersonId): string {
  const mine = person === me;
  if (dipper) {
    return mine ? "Dipper" : `${PEOPLE[person].first}’s Dipper`;
  }
  return mine ? "You" : PEOPLE[person].first;
}

export const timeText = (at: string): string => formatAsOf(at, TIMEZONE, NOW);

/** What a conversation comes from: the routine, the alert, or the other people in it. */
export function sourceText({ source, people }: Conversation, me: PersonId): string {
  if (source.kind !== "people") {
    return source.name;
  }
  const others = people.filter((person) => person !== me).map((person) => PEOPLE[person].first);
  return others.length === 0 ? "Dipper" : others.join(", ");
}

/**
 * The newest message in one line, with who wrote it where there are other people. A first sentence
 * that only repeats the title is left out.
 */
export function previewText(conversation: Conversation, me: PersonId): string {
  const said = lastMessage(conversation);
  if (said === undefined) {
    return "";
  }
  const whole = said.text.replaceAll("**", "").replaceAll(/\s+/gu, " ");
  const text = whole.startsWith(conversation.title)
    ? whole.replace(/^.*?[.!?] /u, "")
    : whole;
  return conversation.people.length === 1 ? text : `${nameOf(said.from, me)}: ${text}`;
}

const ICON_TILE =
  "flex size-8 shrink-0 items-center justify-center rounded-control bg-sunken text-fg-2 [&_svg]:size-4";

/** The mark before a row: an icon for a routine or an alert, a face for a person's message. */
export function SourceMark({
  conversation,
  me,
}: {
  readonly conversation: Conversation;
  readonly me: PersonId;
}): ReactNode {
  const { source, people } = conversation;
  if (source.kind === "routine" || source.kind === "alert") {
    const Icon = source.kind === "routine" ? RepeatIcon : BellIcon;
    return (
      <span aria-hidden="true" className={ICON_TILE}>
        <Icon />
      </span>
    );
  }
  const others = people.filter((person) => person !== me);
  const [only] = others;
  if (others.length !== 1 || only === undefined) {
    return (
      <span aria-hidden="true" className={cn(ICON_TILE, "rounded-full")}>
        <UsersIcon />
      </span>
    );
  }
  const { email, name } = PEOPLE[only];
  return <Avatar email={email} name={name} size={32} />;
}

/** Says a conversation waits for this person's answer. */
export function NeedsYou(): ReactNode {
  return <span className={cn(STATUS_CHIP, "bg-warning-bg text-warning")}>Needs you</span>;
}

const ROW =
  "flex w-full min-w-0 items-center gap-3 rounded-control border bg-card px-3 py-2.5 text-left";

interface AttachedProps {
  readonly item: Attachment;
  readonly me: PersonId;
  readonly onOpen: (title: string) => void;
}

/** One thing a message carries. Each opens with the reader's own access, not the sender's. */
function Attached({ item, me, onOpen }: AttachedProps): ReactNode {
  if (item.kind === "answer") {
    return <AnswerCard answer={item.answer} callId={item.answer.line} />;
  }
  if (item.kind === "file") {
    return <FileChip name={item.name} bytes={item.bytes} />;
  }
  if (item.kind === "app" && item.only?.includes(me) === false) {
    return (
      <div className={cn(ROW, "border-dashed bg-transparent")}>
        <span
          aria-hidden="true"
          className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-sunken text-fg-3"
        >
          <LockIcon className="size-4" />
        </span>
        <span className="min-w-0 flex-1 text-[13px] text-fg-2">
          An app you can’t open. Ask Maya, an admin, for access.
        </span>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={() => {
        onOpen(item.title);
      }}
      className={cn(
        ROW,
        "group/open outline-none hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring",
      )}
    >
      {item.kind === "app" ? (
        <Tile small />
      ) : (
        <span
          aria-hidden="true"
          className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-sunken text-fg-2"
        >
          <LinkIcon className="size-4" />
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13.5px] font-medium">{item.title}</span>
        <span className="truncate text-[12.5px] text-fg-2">{item.detail}</span>
      </span>
      <ArrowUpRightIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-fg-3 group-hover/open:text-foreground"
      />
    </button>
  );
}

const keyOf = (item: Attachment): string =>
  item.kind === "answer" ? item.answer.line : item.kind === "file" ? item.name : item.title;

export function Attachments({
  items,
  me,
  fill = false,
  onOpen,
}: {
  readonly items: readonly Attachment[];
  readonly me: PersonId;
  /** As wide as what they sit in. */
  readonly fill?: boolean;
  readonly onOpen: (title: string) => void;
}): ReactNode {
  return (
    <ul aria-label="Attached" className={cn("flex min-w-0 flex-col gap-2", !fill && "max-w-xl")}>
      {items.map((item) => (
        <li key={keyOf(item)} className="min-w-0">
          <Attached item={item} me={me} onOpen={onOpen} />
        </li>
      ))}
    </ul>
  );
}
