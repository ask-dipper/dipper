// The open message in round three. It reads from the top of one column: the title, where it came
// from, the words, then the evidence. What it asks sits below on the page's grey.
import { ArrowDownIcon, CheckIcon, HistoryIcon, MailIcon, RepeatIcon, SparklesIcon, Undo2Icon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { DropdownMenuItem } from "../../../vendor/shadcn/dropdown-menu.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { AskBox } from "../../chat/ask-box-lazy.tsx";
import { MentionablesProvider } from "../../chat/mentions.ts";
import { ProgressLine } from "../../chat/messages.tsx";
import { DateDivider } from "../../chat/routine-transcript.tsx";
import { Avatar } from "../../components/avatar.tsx";
import { MENU_ITEM, MoreMenu } from "../../components/more-menu.tsx";
import { Byline, PeopleButton, placeholderFor, Started } from "./conversation.tsx";
import { PEOPLE } from "./data.ts";
import {
  lastMessage,
  waitsOn,
  type Author,
  type Conversation,
  type Inbox,
  type PersonId,
  type Said,
} from "./model.ts";
import { Attachments, nameOf, timeText } from "./parts.tsx";
import { PickedAnswer } from "./picked-answer.tsx";
import { Decided } from "./request.tsx";
import { asMentions, mentionables, MessageWords } from "./words.tsx";

const COLUMN = "mx-auto w-full max-w-2xl";

/** A face for a person, and a tile for a Dipper, so nobody takes one for the other. */
function AuthorMark({ from }: { readonly from: Author }): ReactNode {
  const { email, name } = PEOPLE[from.person];
  return from.dipper ? (
    <span
      aria-hidden="true"
      className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-sunken text-fg-2"
    >
      <SparklesIcon className="size-4" />
    </span>
  ) : (
    <Avatar email={email} name={name} size={28} />
  );
}

/** The routine and when it ran, the alert and when it fired, or who is in the conversation. */
function Origin({
  conversation: { source, people, entries },
  me,
}: {
  readonly conversation: Conversation;
  readonly me: PersonId;
}): ReactNode {
  if (source.kind === "people") {
    return <PeopleButton people={people} me={me} />;
  }
  const run = entries.findLast(({ kind }) => kind === "run");
  const at = entries.findLast(({ kind }) => kind === "message")?.at ?? "";
  return (
    <p className="text-[13px] text-fg-2">
      {source.kind === "alert" ? "Alert" : source.name} ·{" "}
      {run?.kind === "run" ? run.label : timeText(at)}
    </p>
  );
}

function Message({
  entry,
  me,
  people,
  named,
  onOpen,
}: {
  readonly entry: Said;
  readonly people: readonly PersonId[];
  readonly me: PersonId;
  readonly named: boolean;
  readonly onOpen: (title: string) => void;
}): ReactNode {
  const { from, text, attached, request } = entry;
  const waiting = request !== undefined && request.outcome === undefined && request.asks !== me;
  return (
    <article data-message className="scroll-mb-8 flex min-w-0 gap-3">
      {named ? <AuthorMark from={from} /> : null}
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          {named ? (
            <header className="flex items-center gap-2 text-[13px]">
              <Byline entry={entry} me={me} />
            </header>
          ) : null}
          <MessageWords text={text} people={people} me={me} />
        </div>
        {attached === undefined ? null : (
          // Apps and links sit two to a row, and a chart takes the whole width. On white, a card's soft shadow hardly shows, so a chart gets the outline the other
          // attachments have. It is shorter too, to leave its dates in view above the answer.
          <div className="[&>ul]:grid sm:[&>ul]:grid-cols-2 [&>ul>li:has([data-answer])]:col-span-full [&>ul>li:only-child]:col-span-full [&_[data-answer]_[data-component]]:border [&_[data-answer]_[data-component]]:shadow-none [&_[data-answer].h-72]:h-60 [@media(max-height:800px)]:[&_[data-answer].h-72]:h-48">
            <Attachments items={attached} me={me} fill onOpen={onOpen} />
          </div>
        )}
        {request?.outcome === undefined ? null : (
          <div
            tabIndex={-1}
            data-decided
            className="flex flex-col gap-2 rounded-control bg-background px-4 py-3 outline-none"
          >
            <p className="text-[14px] font-semibold">{request.question}</p>
            <Decided outcome={request.outcome} commands={request.commands} me={me} />
          </div>
        )}
        {waiting ? (
          <div className="flex flex-col gap-1 rounded-control bg-background px-4 py-3">
            <p className="text-[14px] font-semibold">{request.question}</p>
            <p className="text-[13px] text-fg-2">
              Waiting for {PEOPLE[request.asks].first} to answer
            </p>
          </div>
        ) : null}
      </div>
    </article>
  );
}

/** How long a message stays open before it counts as read, so arrowing past one leaves it new. */
const READ_MS = 1000;

function useRead({ read }: Inbox, id: string, unread: boolean): void {
  useEffect(() => {
    if (!unread) {
      return undefined;
    }
    const timer = setTimeout(() => {
      read(id);
    }, READ_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [read, id, unread]);
}

/** New mail opens at its title, and a conversation read before at its newest message. */
function useOpening(
  unread: boolean,
  changes: string,
): RefObject<HTMLDivElement | null> {
  const scroller = useRef<HTMLDivElement>(null);
  const seen = useRef<string>(undefined);
  useEffect(() => {
    const box = scroller.current;
    if (box === null || seen.current === changes) {
      return;
    }
    const first = seen.current === undefined;
    seen.current = changes;
    const messages = [...box.querySelectorAll<HTMLElement>("[data-message]")];
    if (!first) {
      box.scrollTo({ top: box.scrollHeight });
    } else if (!unread && messages.length > 1) {
      box.scrollTo({ top: (messages.at(-1)?.offsetTop ?? 0) - 72 });
    }
  }, [unread, changes]);
  return scroller;
}

/** Whether the newest message is still out of sight under the ones before it. */
function useBelow(scroller: RefObject<HTMLDivElement | null>, count: number): boolean {
  const [below, setBelow] = useState(false);
  useEffect(() => {
    const root = scroller.current;
    const newest = [...(root?.querySelectorAll("[data-message]") ?? [])].at(-1);
    if (newest === undefined) {
      return undefined;
    }
    const watch = new IntersectionObserver(
      ([seen]) => {
        setBelow(
          seen !== undefined &&
            !seen.isIntersecting &&
            seen.boundingClientRect.top > (seen.rootBounds?.top ?? 0),
        );
      },
      // A sliver at the bottom edge doesn't count as seen.
      { root, rootMargin: "0px 0px -48px 0px" },
    );
    watch.observe(newest);
    return () => {
      watch.disconnect();
    };
  }, [scroller, count]);
  return below;
}

interface ActionsProps {
  readonly conversation: Conversation;
  readonly inbox: Inbox;
  readonly onOpen: (title: string) => void;
  readonly onDone: () => void;
  readonly onSay: (text: string) => void;
}

/** While a request waits for the person, Done steps back into the menu and says what it leaves. */
function Actions({ conversation, inbox, onOpen, onDone, onSay }: ActionsProps): ReactNode {
  const { id, title, done } = conversation;
  const { me } = inbox;
  const isDone = done.includes(me);
  const waits = waitsOn(conversation, me);
  const move = (): void => {
    inbox.setDone(id, !isDone);
    onSay(isDone ? "Moved to your inbox" : "Moved to Done");
    if (!isDone) {
      onDone();
    }
  };
  return (
    <>
      {waits && !isDone ? null : (
        <Button size="sm" variant="ghost" onClick={move}>
          {isDone ? <Undo2Icon /> : <CheckIcon />}
          {isDone ? "Move to inbox" : "Done"}
        </Button>
      )}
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
        {waits && !isDone ? (
          <DropdownMenuItem className={MENU_ITEM} onSelect={move}>
            <CheckIcon /> Move to Done without answering
          </DropdownMenuItem>
        ) : null}
      </MoreMenu>
    </>
  );
}

interface PickedMessageProps extends ActionsProps {
  readonly onClose: () => void;
}

export function PickedMessage(props: PickedMessageProps): ReactNode {
  const { conversation, inbox, onOpen, onClose } = props;
  const { id, title, entries, people } = conversation;
  const { me } = inbox;
  const doing = inbox.doing(id);
  const unread = conversation.unread.includes(me);
  const [scrolled, setScrolled] = useState(false);
  const [earlier, setEarlier] = useState(false);
  useRead(inbox, id, unread);
  const decided = entries.filter(
    (entry) => entry.kind === "message" && entry.request?.outcome !== undefined,
  ).length;
  const scroller = useOpening(unread, `${String(entries.length)} ${String(decided)} ${doing ?? ""}`);
  const below = useBelow(scroller, entries.length);
  const newest = lastMessage(conversation);
  const decidedAtFirst = useRef(decided);
  useEffect(() => {
    // The buttons just pressed are gone, so the keyboard goes on from the record of the answer.
    if (decided > decidedAtFirst.current) {
      decidedAtFirst.current = decided;
      const records = scroller.current?.querySelectorAll<HTMLElement>("[data-decided]");
      [...(records ?? [])].at(-1)?.focus({ preventScroll: true });
    }
  }, [decided, scroller]);
  const lastRun = entries.findLastIndex(({ kind }) => kind === "run");
  const folded = !earlier && lastRun > 0;
  // One run needs no divider: the line under the title says when it ran.
  const shown = earlier ? entries : entries.slice(Math.max(lastRun + 1, 0));
  const runsBefore = entries.slice(0, lastRun).filter(({ kind }) => kind === "run").length;
  const named =
    people.length > 1 || entries.some((entry) => entry.kind === "message" && !entry.from.dipper);
  const asking = waitsOn(conversation, me)
    ? entries.findLast(
        (entry): entry is Said =>
          entry.kind === "message" &&
          entry.request !== undefined &&
          entry.request.outcome === undefined,
      )
    : undefined;
  return (
    <section
      aria-label={title}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-card"
    >
      <header
        className={cn(
          "absolute inset-x-0 top-0 z-10 flex h-14 items-center gap-2 px-4 transition-colors duration-150",
          scrolled ? "border-b bg-card" : "pointer-events-none max-xl:bg-card",
        )}
      >
        <p
          aria-hidden="true"
          className={cn(
            "min-w-0 flex-1 truncate pl-2 text-[14px] font-semibold transition-opacity duration-150",
            scrolled ? "opacity-100" : "opacity-0",
          )}
        >
          {title}
        </p>
        <div className="pointer-events-auto flex shrink-0 items-center gap-1">
          <Actions {...props} />
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Close"
            onClick={onClose}
            className="lg:hidden"
          >
            <XIcon />
          </Button>
        </div>
      </header>
      <div
        ref={scroller}
        onScroll={({ currentTarget }) => {
          setScrolled(currentTarget.scrollTop > 40);
        }}
        className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-6 pt-14 pb-6 xl:pt-5"
      >
        <div className={cn("flex flex-col gap-5", COLUMN)}>
          <div className="flex flex-col items-start gap-1">
            <h2 className="text-[20px] leading-7 font-semibold tracking-tight text-balance">
              {title}
            </h2>
            <Origin conversation={conversation} me={me} />
          </div>
          {shown.map((entry) => {
            switch (entry.kind) {
              case "run":
                return <DateDivider key={entry.id} label={entry.label} />;
              case "started":
                return <Started key={entry.id} entry={entry} me={me} />;
              case "message":
                return (
                  <Message key={entry.id} entry={entry} people={people} me={me} named={named} onOpen={onOpen} />
                );
            }
          })}
          {doing === undefined ? null : (
            <div role="status">
              <ProgressLine text={doing} />
            </div>
          )}
          {folded ? (
            <Button
              size="sm"
              variant="ghost"
              className="-ml-3 self-start text-fg-2"
              onClick={() => {
                setEarlier(true);
              }}
            >
              <HistoryIcon />
              {runsBefore === 1 ? "Show the run before" : `Show ${String(runsBefore)} earlier runs`}
            </Button>
          ) : null}
        </div>
      </div>
      {below && newest !== undefined ? (
        <div className="relative h-0">
          <Button
            size="xs"
            variant="outline"
            className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-card shadow-pop"
            onClick={() => {
              const last = [
                ...(scroller.current?.querySelectorAll("[data-message]") ?? []),
              ].at(-1);
              last?.scrollIntoView({ block: "end", behavior: "smooth" });
            }}
          >
            <ArrowDownIcon />
            Newer message from {nameOf(newest.from, me)}
          </Button>
        </div>
      ) : null}
      <div
        className={cn(
          "flex max-h-[60%] shrink-0 flex-col gap-3 border-t px-6 pt-3 pb-4",
          asking === undefined ? "bg-card" : "border-line-strong bg-background",
        )}
      >
        {asking?.request === undefined ? null : (
          // As wide as the area, so the scroller leaves room for a focus ring around each choice.
<div className="-mx-6 -my-1 min-h-0 overflow-y-auto px-6 py-1"><div className={COLUMN}>
            <PickedAnswer
              request={asking.request}
              from={asking.from}
              onAnswer={(answer) => {
                inbox.answer(id, answer);
              }}
            />
</div>          </div>
        )}
        <div
          className={cn(
            "shrink-0",
            // The box draws a person's chip with a component's icon, the only kind it knows here.
            "[&_[data-node-view-wrapper]_svg]:hidden",
            COLUMN,
            asking !== undefined && "[&_[data-dipper-composer]]:shadow-none",
          )}
        >
          <MentionablesProvider value={mentionables(people, me)}><AskBox
            key={id}
            placeholder={
              asking !== undefined && people.length === 1
                ? "Or reply in your own words…"
                : placeholderFor(conversation, me)
            }
            onSend={({ text }) => {
              inbox.say(id, asMentions(text));
            }}
          /></MentionablesProvider>
        </div>
      </div>
    </section>
  );
}
