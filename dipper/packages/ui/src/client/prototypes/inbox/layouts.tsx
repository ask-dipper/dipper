// The two directions for the Inbox page. Split keeps the list and the open conversation side by
// side. Triage answers requests from the list itself, and opens a conversation in the chat's own
// floating panel.
import { CheckIcon, SquarePenIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { Pond } from "../../brand/pond.tsx";
import { AskBox } from "../../chat/ask-box-lazy.tsx";
import { MarkdownText } from "../../components/markdown.tsx";
import { Pill } from "../../components/pill.tsx";
import { Segmented } from "../../components/segmented.tsx";
import { ConversationPane } from "./conversation.tsx";
import { PEOPLE, PERSON_IDS } from "./data.ts";
import { nameOf, NeedsYou, previewText, SourceMark, sourceText, timeText } from "./parts.tsx";
import { RequestCard } from "./request.tsx";
import {
  lastMessage,
  openRequest,
  waitsOn,
  type Conversation,
  type Inbox,
  type PersonId,
} from "./model.ts";

export interface LayoutProps {
  readonly inbox: Inbox;
  readonly open: string | undefined;
  readonly onOpen: (id: string | undefined) => void;
  /** Says what pressing a link or an attachment would open. */
  readonly onVisit: (title: string) => void;
}

export type Shown = "inbox" | "done";

export const SHOWN = [
  { value: "inbox", label: "Inbox" },
  { value: "done", label: "Done" },
] as const;

export const inView = (inbox: Inbox, shown: Shown): readonly Conversation[] =>
  inbox.conversations.filter(({ done }) => done.includes(inbox.me) === (shown === "done"));

export function UnreadMark(): ReactNode {
  return (
    <span className="flex shrink-0 items-center">
      <span aria-hidden="true" className="size-2 rounded-full bg-brand" />
      <span className="sr-only">Unread</span>
    </span>
  );
}

interface RowProps {
  readonly conversation: Conversation;
  readonly me: PersonId;
  readonly current: boolean;
  readonly onOpen: () => void;
}

function Row({ conversation, me, current, onOpen }: RowProps): ReactNode {
  const said = lastMessage(conversation);
  const unread = conversation.unread.includes(me);
  return (
    <li>
      <button
        type="button"
        aria-current={current ? "true" : undefined}
        onClick={onOpen}
        className={cn(
          "flex w-full min-w-0 items-start gap-3 px-4 py-3 text-left outline-none transition-colors duration-150 hover:bg-hover focus-visible:bg-hover",
          current && "bg-selected hover:bg-selected",
        )}
      >
        <SourceMark conversation={conversation} me={me} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2 text-[12.5px] text-fg-2">
            <span className="min-w-0 flex-1 truncate">{sourceText(conversation, me)}</span>
            {said === undefined ? null : (
              <time dateTime={said.at} className="shrink-0 text-fg-3 tabular-nums">
                {timeText(said.at)}
              </time>
            )}
          </span>
          <span className="flex items-center gap-2">
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-[14px]",
                unread ? "font-semibold" : "font-medium",
              )}
            >
              {conversation.title}
            </span>
            {waitsOn(conversation, me) ? <NeedsYou /> : unread ? <UnreadMark /> : null}
          </span>
          <span className="truncate text-[13px] text-fg-2">{previewText(conversation, me)}</span>
        </span>
      </button>
    </li>
  );
}

export function CaughtUp({ shown }: { readonly shown: Shown }): ReactNode {
  return (
    <div className="flex flex-col items-center gap-4 px-6 py-16 text-center">
      <Pond />
      <div className="flex flex-col gap-1">
        <p className="text-[18px] font-semibold tracking-tight">
          {shown === "inbox" ? "All caught up" : "Nothing here yet"}
        </p>
        <p className="max-w-xs text-[13.5px] text-fg-2">
          {shown === "inbox"
            ? "Reports from your routines, alerts, and messages from your team land here."
            : "Messages you mark as done move here. A new reply brings one back."}
        </p>
      </div>
    </div>
  );
}

/** A new message to people here, or to one of them. Dipper is in every conversation. */
export function NewMessagePane({
  inbox,
  onSent,
  onClose,
}: {
  readonly inbox: Inbox;
  readonly onSent: () => void;
  readonly onClose: () => void;
}): ReactNode {
  const [to, setTo] = useState<readonly PersonId[]>([]);
  const [title, setTitle] = useState("");
  const others = PERSON_IDS.filter((person) => person !== inbox.me);
  return (
    <section aria-label="New message" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex shrink-0 flex-col gap-3 border-b bg-card px-6 py-4">
        <div className="flex items-center justify-between">
          <h2 className="text-[18px] font-semibold tracking-tight">New message</h2>
          <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}>
            <XIcon />
          </Button>
        </div>
        <div role="group" aria-label="To" className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] text-fg-3">To</span>
          {others.map((person) => (
            <Pill
              key={person}
              selected={to.includes(person)}
              onClick={() => {
                setTo(
                  to.includes(person) ? to.filter((each) => each !== person) : [...to, person],
                );
              }}
            >
              {PEOPLE[person].first}
            </Pill>
          ))}
        </div>
        <Input
          aria-label="Subject"
          placeholder="Subject"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
          }}
          className="max-w-xl"
        />
      </header>
      <div className="flex-1" />
      <div className="shrink-0 px-6 pb-5">
        <div className="mx-auto max-w-3xl">
          <AskBox
            placeholder={to.length === 0 ? "Pick who it goes to first…" : "Write a message…"}
            blocked={to.length === 0}
            onSend={({ text }) => {
              inbox.send({
                title: title.trim() === "" ? text.slice(0, 60) : title.trim(),
                to,
                from: { person: inbox.me, dipper: false },
                text,
              });
              onSent();
            }}
          />
        </div>
      </div>
    </section>
  );
}

export const NEW = "new";

/** Direction A: the list on the left, and the open conversation on the right. */
export function SplitInbox({ inbox, open, onOpen, onVisit }: LayoutProps): ReactNode {
  const [shown, setShown] = useState<Shown>("inbox");
  const { me } = inbox;
  const listed = inView(inbox, shown);
  const waiting = listed.filter((each) => waitsOn(each, me));
  const rest = listed.filter((each) => !waitsOn(each, me));
  const current = inbox.conversations.find(({ id }) => id === open);
  const rows = (some: readonly Conversation[]): ReactNode => (
    <ul className="flex flex-col divide-y divide-line-faint">
      {some.map((each) => (
        <Row
          key={each.id}
          conversation={each}
          me={me}
          current={each.id === open}
          onOpen={() => {
            onOpen(each.id);
          }}
        />
      ))}
    </ul>
  );
  const filled = current !== undefined || open === NEW;
  return (
    <main className="flex min-h-0 flex-1">
      <section
        aria-label="Messages"
        className={cn(
          "min-h-0 w-full shrink-0 flex-col border-r bg-card lg:flex lg:w-[380px]",
          filled ? "hidden" : "flex",
        )}
      >
        <header className="flex shrink-0 items-center gap-2 px-4 pt-3 pb-2">
          <h1 className="sr-only">Inbox</h1>
          <Segmented
            look="range"
            label="Show"
            value={shown}
            onChange={setShown}
            choices={SHOWN}
          />
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="New message"
            title="New message"
            className="ml-auto"
            onClick={() => {
              onOpen(NEW);
            }}
          >
            <SquarePenIcon />
          </Button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {listed.length === 0 ? <CaughtUp shown={shown} /> : null}
          {rows(waiting)}
          {waiting.length > 0 && rest.length > 0 ? (
            <h2 className="border-t bg-background px-4 py-1.5 text-[12.5px] text-fg-3">
              Everything else
            </h2>
          ) : null}
          {rows(rest)}
        </div>
      </section>
      {open === NEW ? (
        <NewMessagePane
          key={me}
          inbox={inbox}
          onSent={() => {
            onOpen(undefined);
          }}
          onClose={() => {
            onOpen(undefined);
          }}
        />
      ) : null}
      {current === undefined ? null : (
        <ConversationPane
          key={`${me} ${current.id}`}
          conversation={current}
          inbox={inbox}
          onOpen={onVisit}
          onDone={() => {
            onOpen(undefined);
          }}
          onClose={() => {
            onOpen(undefined);
          }}
        />
      )}
      {filled ? null : (
        <div className="hidden flex-1 items-center justify-center text-[13.5px] text-fg-3 lg:flex">
          {listed.length === 0 ? "" : "Pick a message to read it here."}
        </div>
      )}
    </main>
  );
}

const count = (many: number, one: string, more: string): string =>
  `${String(many)} ${many === 1 ? one : more}`;

/** One request in the triage list, answered without opening the conversation. */
function RequestRow({
  conversation,
  inbox,
  onOpen,
}: {
  readonly conversation: Conversation;
  readonly inbox: Inbox;
  readonly onOpen: () => void;
}): ReactNode {
  const { me } = inbox;
  const request = openRequest(conversation);
  const said = lastMessage(conversation);
  if (request === undefined || said === undefined) {
    return null;
  }
  const attached = said.attached?.length ?? 0;
  const nameLine =
    conversation.people.length === 1 ? sourceText(conversation, me) : nameOf(said.from, me);
  return (
    <li className="flex min-w-0 gap-4 rounded-card bg-card p-5 shadow-card">
      <SourceMark conversation={conversation} me={me} />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="flex items-center gap-2 text-[12.5px] text-fg-2">
            <span className="min-w-0 flex-1 truncate">{nameLine}</span>
            <time dateTime={said.at} className="shrink-0 text-fg-3 tabular-nums">
              {timeText(said.at)}
            </time>
          </p>
          <h3 className="text-[14px] font-semibold">{conversation.title}</h3>
        </div>
        <MarkdownText text={said.text} className="h-auto" />
        <button
          type="button"
          onClick={onOpen}
          className="self-start rounded-sm text-[13px] text-fg-2 underline decoration-line-strong underline-offset-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          {attached === 0
            ? "Open conversation"
            : `Open conversation, ${count(attached, "attachment", "attachments")}`}
        </button>
        <RequestCard
          bare
          quiet
          request={request}
          from={said.from}
          me={me}
          onAnswer={(answer) => {
            inbox.answer(conversation.id, answer);
          }}
        />
      </div>
    </li>
  );
}

function summary(waiting: number, unread: number): string {
  const parts = [
    ...(waiting === 0 ? [] : [`${count(waiting, "message needs", "messages need")} your answer`]),
    ...(unread === 0 ? [] : [`${String(unread)} more unread`]),
  ];
  return parts.length === 0 ? "Nothing waits for you." : `${parts.join(", and ")}.`;
}

/** Where a conversation floats over the list, like the chat panel. */
const PANEL =
  "fixed right-4 bottom-4 z-25 flex h-[min(46rem,calc(100dvh-var(--chrome)-2rem))] w-[min(32rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-card border bg-background shadow-panel motion-safe:animate-row-in";

/** Direction B: one column. Requests come first and are answered in place. */
export function TriageInbox({ inbox, open, onOpen, onVisit }: LayoutProps): ReactNode {
  const [shown, setShown] = useState<Shown>("inbox");
  const { me } = inbox;
  const listed = inView(inbox, shown);
  const waiting = listed.filter((each) => waitsOn(each, me));
  const rest = listed.filter((each) => !waitsOn(each, me));
  const unread = rest.filter((each) => each.unread.includes(me));
  const current = inbox.conversations.find(({ id }) => id === open);
  return (
    <main className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-10">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-[28px] leading-tight font-bold tracking-tight">Inbox</h1>
            <p className="text-[14px] text-fg-2">{summary(waiting.length, unread.length)}</p>
          </div>
          <div className="flex items-center gap-2">
          <Segmented
            look="range"
            label="Show"
            value={shown}
            onChange={setShown}
            choices={SHOWN}
          />
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                onOpen(NEW);
              }}
            >
              <SquarePenIcon /> New message
            </Button>
          </div>
        </header>
        {listed.length === 0 ? <CaughtUp shown={shown} /> : null}
        {waiting.length === 0 ? null : (
          <ul aria-label="Needs your answer" className="flex flex-col gap-4">
            {waiting.map((each) => (
              <RequestRow
                key={each.id}
                conversation={each}
                inbox={inbox}
                onOpen={() => {
                  onOpen(each.id);
                }}
              />
            ))}
          </ul>
        )}
        {rest.length === 0 ? null : (
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h2 className="text-[14px] font-semibold">
                {waiting.length === 0 ? "Messages" : "Everything else"}
              </h2>
              {unread.length === 0 || shown === "done" ? null : (
                <Button
                  size="xs"
                  variant="ghost"
                  className="text-fg-2"
                  onClick={() => {
                    for (const { id } of unread) {
                      inbox.read(id);
                    }
                  }}
                >
                  <CheckIcon /> Mark all as read
                </Button>
              )}
            </div>
            <ul className="flex flex-col divide-y divide-line-faint overflow-hidden rounded-card bg-card shadow-card">
              {rest.map((each) => (
                <Row
                  key={each.id}
                  conversation={each}
                  me={me}
                  current={each.id === open}
                  onOpen={() => {
                    onOpen(each.id);
                  }}
                />
              ))}
            </ul>
          </section>
        )}
      </div>
      {open === NEW ? (
        <div className={PANEL}>
          <NewMessagePane
            key={me}
            inbox={inbox}
            onSent={() => {
              onOpen(undefined);
            }}
            onClose={() => {
              onOpen(undefined);
            }}
          />
        </div>
      ) : null}
      {current === undefined ? null : (
        <div className={PANEL}>
          <ConversationPane
            floating
            key={`${me} ${current.id}`}
            conversation={current}
            inbox={inbox}
            onOpen={onVisit}
            onDone={() => {
              onOpen(undefined);
            }}
            onClose={() => {
              onOpen(undefined);
            }}
          />
        </div>
      )}
    </main>
  );
}
