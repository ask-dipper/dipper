// One inbox message opened: a Dipper conversation, with the chat's own bubbles, answers, and ask
// box. With other people in it, each message says who wrote it, and Dipper answers when named.
import { CheckIcon, HistoryIcon, MailIcon, RepeatIcon, Undo2Icon, UsersIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { DropdownMenuItem } from "../../../vendor/shadcn/dropdown-menu.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { AskBox } from "../../chat/ask-box-lazy.tsx";
import { AgentAnswer, PersonBubble, ProgressLine } from "../../chat/messages.tsx";
import { DateDivider } from "../../chat/routine-transcript.tsx";
import { Avatar } from "../../components/avatar.tsx";
import { MarkdownText } from "../../components/markdown.tsx";
import { MENU_ITEM, MoreMenu } from "../../components/more-menu.tsx";
import { PEOPLE } from "./data.ts";
import { Details } from "./details.tsx";
import { FIRST_LOOK, type SplitLook } from "./look.ts";
import { Attachments, nameOf, timeText } from "./parts.tsx";
import { RequestCard } from "./request.tsx";
import {
  waitsOn,
  type Conversation,
  type Entry,
  type Inbox,
  type PersonId,
  type Said,
} from "./model.ts";

/** Who can read along, and what Dipper may say in front of them. */
export function PeopleButton({
  people,
  me,
}: {
  readonly people: readonly PersonId[];
  readonly me: PersonId;
}): ReactNode {
  const others = people.filter((person) => person !== me);
  const words = ["You", ...others.map((person) => PEOPLE[person].first)].join(", ");
  return (
    <Popover>
      <PopoverTrigger className="-mx-1.5 flex min-w-0 items-center gap-1.5 rounded-chip px-1.5 py-0.5 text-[13px] text-fg-2 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring">
        <UsersIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="truncate">{words}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-72 flex-col gap-3 p-4">
        <ul className="flex flex-col gap-2">
          {people.map((person) => (
            <li key={person} className="flex items-center gap-2.5">
              <Avatar email={PEOPLE[person].email} name={PEOPLE[person].name} size={24} />
              <span className="text-[13.5px]">
                {PEOPLE[person].name}
                {person === me ? <span className="text-fg-3"> (you)</span> : null}
              </span>
            </li>
          ))}
        </ul>
        <p className="border-t pt-3 text-[12.5px] text-fg-2">
          Dipper answers here with data all of you can see. Attached apps open with each person’s
          own access.
        </p>
      </PopoverContent>
    </Popover>
  );
}

function SourceLine({
  conversation,
  me,
}: {
  readonly conversation: Conversation;
  readonly me: PersonId;
}): ReactNode {
  const { source, people } = conversation;
  switch (source.kind) {
    case "people":
      return <PeopleButton people={people} me={me} />;
    case "routine":
      return (
        <p className="truncate text-[13px] text-fg-2">
          {source.name} · {source.when}
        </p>
      );
    case "alert":
      return <p className="truncate text-[13px] text-fg-2">Alert · {source.name}</p>;
  }
}

/** A line saying a message started a routine, for everyone the message reached. */
export function Started({
  entry,
  me,
}: {
  readonly entry: Extract<Entry, { kind: "started" }>;
  readonly me: PersonId;
}): ReactNode {
  const whose = entry.owner === me ? "your" : `${PEOPLE[entry.owner].first}’s`;
  return (
    <p className="flex items-center gap-2 text-[13px] text-fg-2">
      <RepeatIcon aria-hidden="true" className="size-3.5 shrink-0 text-fg-3" />
      <span>
        This message started {whose} routine{" "}
        <span className="font-medium text-foreground">{entry.routine}</span>
      </span>
    </p>
  );
}

type PaneLook = Pick<SplitLook, "answer" | "reading">;

interface MessageProps {
  readonly entry: Said;
  readonly me: PersonId;
  readonly named: boolean;
  readonly newest: boolean;
  readonly look: PaneLook;
  readonly inbox: Inbox;
  readonly conversation: string;
  readonly onOpen: (title: string) => void;
}

/** What comes under a message's words, less what the pane shows somewhere else. */
function Carried({
  entry: { from, attached, request },
  me,
  look,
  inbox,
  conversation,
  onOpen,
}: MessageProps): ReactNode {
  const items =
    look.answer === "side" ? attached?.filter(({ kind }) => kind === "answer") : attached;
  const page = look.reading === "page";
  const elsewhere =
    look.answer !== "message" && request?.asks === me && request.outcome === undefined;
  return (
    <>
      {items === undefined || items.length === 0 ? null : (
        <Attachments items={items} me={me} fill={page} onOpen={onOpen} />
      )}
      {request === undefined || elsewhere ? null : (
        <div className={cn(page && "border-t pt-5")}>
          <RequestCard
            bare={page}
            request={request}
            from={from}
            me={me}
            onAnswer={(answer) => {
              inbox.answer(conversation, answer);
            }}
          />
        </div>
      )}
    </>
  );
}

export function Byline({ entry, me }: { readonly entry: Said; readonly me: PersonId }): ReactNode {
  return (
    <>
      <span className="font-medium">{nameOf(entry.from, me)}</span>
      <time dateTime={entry.at} className="text-fg-3 tabular-nums">
        {timeText(entry.at)}
      </time>
    </>
  );
}

function BubbleMessage(props: MessageProps): ReactNode {
  const { entry, me, named, newest } = props;
  const { from, text, request } = entry;
  if (from.person === me && !from.dipper) {
    return <PersonBubble>{text}</PersonBubble>;
  }
  const { email, name } = PEOPLE[from.person];
  return (
    <article data-message className="flex min-w-0 flex-col gap-2">
      {named ? (
        <header className="flex items-center gap-2 text-[12.5px]">
          <Avatar email={email} name={name} size={20} />
          <Byline entry={entry} me={me} />
        </header>
      ) : null}
      {from.dipper ? (
        <AgentAnswer text={text} newest={newest && request === undefined} />
      ) : (
        <p className="max-w-[min(85%,36rem)] self-start rounded-[20px] rounded-tl-md bg-sunken px-4 py-2.5 text-[14px] wrap-anywhere whitespace-pre-wrap">
          {text}
        </p>
      )}
      <Carried {...props} />
    </article>
  );
}

/** Everyone's words on the page itself, one under the other, as a report or an email reads. */
function PageMessage(props: MessageProps): ReactNode {
  const { entry, me, named } = props;
  const { email, name } = PEOPLE[entry.from.person];
  return (
    <article data-message className="flex min-w-0 gap-3">
      {named ? <Avatar email={email} name={name} size={28} /> : null}
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          {named ? (
            <header className="flex items-center gap-2 text-[13px]">
              <Byline entry={entry} me={me} />
            </header>
          ) : null}
          <MarkdownText text={entry.text} className="h-auto" />
        </div>
        <Carried {...props} />
      </div>
    </article>
  );
}

export const placeholderFor = ({ people }: Conversation, me: PersonId): string => {
  const others = people.filter((person) => person !== me).map((person) => PEOPLE[person].first);
  return others.length === 0
    ? "Reply to Dipper…"
    : `Message ${others.join(", ")}. Say @Dipper to ask it…`;
};

/** Room above the newest message, for the date or name over it. */
const TOP_GAP = 56;

interface ConversationPaneProps {
  readonly conversation: Conversation;
  readonly inbox: Inbox;
  readonly onOpen: (title: string) => void;
  readonly onClose: () => void;
  /** Leaves the conversation once it is marked done or unread. */
  readonly onDone: () => void;
  /** Whether it floats over the list. Beside the list, only a narrow window needs Close. */
  readonly floating?: boolean;
  readonly look?: PaneLook;
}

export function ConversationPane({
  conversation,
  inbox,
  onOpen,
  onClose,
  floating = false,
  look = FIRST_LOOK,
  onDone,
}: ConversationPaneProps): ReactNode {
  const { id, title, entries, people, done } = conversation;
  const { me } = inbox;
  const doing = inbox.doing(id);
  const isDone = done.includes(me);
  const scroller = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  const count = entries.length;
  useEffect(() => {
    const box = scroller.current;
    if (box === null) {
      return;
    }
    // Opening shows the newest message from its first line. After that, new ones scroll in.
    const newest = [...box.querySelectorAll<HTMLElement>("[data-message]")].at(-1);
    box.scrollTop =
      opened.current || newest === undefined ? box.scrollHeight : newest.offsetTop - TOP_GAP;
    opened.current = true;
  }, [count, doing]);
  const unread = conversation.unread.includes(me);
  const { read } = inbox;
  useEffect(() => {
    if (unread) {
      read(id);
    }
  }, [unread, read, id]);
  const [earlier, setEarlier] = useState(false);
  const page = look.reading === "page";
  // As a page, a routine's newest run comes first, and the runs before it wait behind a button.
  const lastRun = entries.findLastIndex(({ kind }) => kind === "run");
  const folded = page && !earlier && lastRun > 0;
  const shown = folded ? entries.slice(lastRun) : entries;
  const runsBefore = entries.slice(0, lastRun).filter(({ kind }) => kind === "run").length;
  const named =
    people.length > 1 ||
    (page && entries.some((entry) => entry.kind === "message" && !entry.from.dipper));
  const asked = waitsOn(conversation, me)
    ? entries.findLast(
        (entry) =>
          entry.kind === "message" &&
          entry.request !== undefined &&
          entry.request.outcome === undefined,
      )
    : undefined;
  const request =
    asked?.kind === "message" && asked.request !== undefined ? (
      <RequestCard
        bare
        wide={look.answer === "dock"}
        request={asked.request}
        from={asked.from}
        me={me}
        onAnswer={(answer) => {
          inbox.answer(id, answer);
        }}
      />
    ) : null;
  const docked = look.answer === "dock" && request !== null;
  const column = cn("mx-auto", page ? "max-w-[38rem]" : "max-w-3xl");
  const Message = page ? PageMessage : BubbleMessage;
  const lastSaid = entries.findLast((entry) => entry.kind === "message")?.id;
  return (
    <section
      aria-label={title}
      className={cn("flex min-h-0 min-w-0 flex-1 flex-col", page && "bg-card")}
    >
      <header className="flex h-16 shrink-0 items-center gap-2 border-b bg-card px-6">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
          <h2 className="max-w-full truncate text-[18px] font-semibold tracking-tight">{title}</h2>
          <SourceLine conversation={conversation} me={me} />
        </div>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            inbox.setDone(id, !isDone);
            if (!isDone) {
              onDone();
            }
          }}
        >
          {isDone ? <Undo2Icon /> : <CheckIcon />}
          {isDone ? "Move to inbox" : "Done"}
        </Button>
        <MoreMenu label={`More for ${title}`}>
          <DropdownMenuItem
            className={MENU_ITEM}
            onSelect={() => {
              onDone();
              inbox.markUnread(id);
            }}
          >
            <MailIcon /> Mark as unread
          </DropdownMenuItem>
          <DropdownMenuItem
            className={MENU_ITEM}
            onSelect={() => {
              onOpen("a chat to set up the routine");
            }}
          >
            <RepeatIcon /> Start a routine on messages like this
          </DropdownMenuItem>
        </MoreMenu>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Close"
          onClick={onClose}
          className={cn(!floating && "lg:hidden")}
        >
          <XIcon />
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col xl:flex-row">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        ref={scroller}
        className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-6 py-5">
        <div className={cn("flex flex-col", column, page ? "gap-7" : "gap-5")}>
          {folded ? (
            <Button
              size="xs"
              variant="ghost"
              className="self-center text-fg-2"
              onClick={() => {
                setEarlier(true);
              }}
            >
              <HistoryIcon />
              {runsBefore === 1 ? "Show the run before" : `Show ${String(runsBefore)} earlier runs`}
            </Button>
          ) : null}
          {shown.map((entry) => {
            switch (entry.kind) {
              case "run":
                return <DateDivider key={entry.id} label={entry.label} />;
              case "started":
                return <Started key={entry.id} entry={entry} me={me} />;
              case "message":
                return (
                  <Message
                    key={entry.id}
                    entry={entry}
                    me={me}
                    named={named}
                    newest={entry.id === lastSaid && doing === undefined}
                    look={look}
                    inbox={inbox}
                    conversation={id}
                    onOpen={onOpen}
                  />
                );
            }
          })}
          {doing === undefined ? null : <ProgressLine text={doing} />}
        </div>
      </div>
      <div
        className={cn(
          "flex shrink-0 flex-col px-6 pb-5",
          floating && "px-4 pb-4",
          (docked || page) && "border-t bg-card pt-4",
          docked && "max-h-[60%]",
        )}
      >
        {docked ? (
          <div className={cn("min-h-0 w-full overflow-y-auto pb-4", column)}>{request}</div>
        ) : null}
        <div className={cn("w-full shrink-0", column)}>
          <AskBox
            key={id}
            placeholder={placeholderFor(conversation, me)}
            onSend={({ text }) => {
              inbox.say(id, text);
            }}
          />
        </div>
      </div>
      </div>
      {look.answer === "side" ? (
        <Details conversation={conversation} me={me} onOpen={onOpen}>
          {request === null ? null : <div className="p-5">{request}</div>}
        </Details>
      ) : null}
      </div>
    </section>
  );
}
