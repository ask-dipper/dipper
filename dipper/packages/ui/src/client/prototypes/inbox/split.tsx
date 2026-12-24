// The second round of Split. Whatever the switches say, the list tells what each request asks, one
// conversation is always open, and Done goes on to the next one.
import { SquarePenIcon } from "lucide-react";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { Segmented } from "../../components/segmented.tsx";
import { dayOf } from "../../data/when.ts";
import { ConversationPane } from "./conversation.tsx";
import {
  CaughtUp,
  inView,
  NEW,
  NewMessagePane,
  SHOWN,
  UnreadMark,
  type LayoutProps,
} from "./layouts.tsx";
import type { SplitLook } from "./look.ts";
import {
  lastMessage,
  NOW,
  openRequest,
  TIMEZONE,
  waitsOn,
  type Conversation,
  type Inbox,
  type PersonId,
} from "./model.ts";
import { NeedsYou, previewText, SourceMark, sourceText, timeText } from "./parts.tsx";

type Filter = "inbox" | "needs" | "reports" | "people" | "done";

const FILTERS = [
  { value: "inbox", label: "All" },
  { value: "needs", label: "Needs you" },
  { value: "reports", label: "Reports" },
  { value: "people", label: "People" },
  { value: "done", label: "Done" },
] as const satisfies readonly { value: Filter; label: string }[];

function filtered(inbox: Inbox, filter: Filter): readonly Conversation[] {
  const all = inView(inbox, filter === "done" ? "done" : "inbox");
  switch (filter) {
    case "needs":
      return all.filter((each) => waitsOn(each, inbox.me));
    case "reports":
      return all.filter(({ source }) => source.kind !== "people");
    case "people":
      return all.filter(({ source }) => source.kind === "people");
    case "inbox":
    case "done":
      return all;
  }
}

export interface Section {
  readonly title: string;
  readonly rows: readonly Conversation[];
}

/** By day rather than by unread, so a row stays where it is once it is read. */
export function sectionsOf(listed: readonly Conversation[], me: PersonId): readonly Section[] {
  const today = dayOf(NOW.toISOString(), NOW, TIMEZONE);
  const isToday = (each: Conversation): boolean =>
    dayOf(lastMessage(each)?.at ?? "", NOW, TIMEZONE) === today;
  const rest = listed.filter((each) => !waitsOn(each, me));
  return [
    { title: "Needs you", rows: listed.filter((each) => waitsOn(each, me)) },
    { title: "Today", rows: rest.filter((each) => isToday(each)) },
    { title: "Earlier", rows: rest.filter((each) => !isToday(each)) },
  ].filter(({ rows }) => rows.length > 0);
}

interface RowProps {
  readonly conversation: Conversation;
  readonly me: PersonId;
  readonly look: SplitLook["list"];
  readonly current: boolean;
  readonly onOpen: () => void;
}

function Row({ conversation, me, look, current, onOpen }: RowProps): ReactNode {
  const said = lastMessage(conversation);
  const unread = conversation.unread.includes(me);
  const waits = waitsOn(conversation, me);
  const compact = look === "compact";
  const asks = waits ? openRequest(conversation)?.question : undefined;
  const time =
    said === undefined ? null : (
      <time dateTime={said.at} className="shrink-0 text-fg-3 tabular-nums">
        {timeText(said.at)}
      </time>
    );
  const source = (
    <span className="flex items-center gap-2 text-[12.5px] text-fg-2">
      <span className="min-w-0 flex-1 truncate">{sourceText(conversation, me)}</span>
      {time}
    </span>
  );
  return (
    <li>
      <button
        type="button"
        data-row
        aria-current={current ? "true" : undefined}
        onClick={onOpen}
        className={cn(
          "flex w-full min-w-0 items-start gap-3 rounded-control px-2.5 text-left outline-none transition-colors duration-150 hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-inset",
          compact ? "py-2" : "py-2.5",
          current && "bg-selected hover:bg-selected",
        )}
      >
        {compact ? null : <SourceMark conversation={conversation} me={me} />}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          {compact ? null : source}
          <span className="flex items-start gap-2">
            <span
              className={cn(
                "min-w-0 flex-1 text-[14px] leading-5",
                compact ? "truncate" : "line-clamp-2",
                unread ? "font-semibold" : "font-medium",
              )}
            >
              {conversation.title}
            </span>
            {waits && look === "filters" ? <NeedsYou /> : null}
            {unread && !waits ? (
              <span className="flex h-5 items-center">
                <UnreadMark />
              </span>
            ) : null}
          </span>
          {compact ? source : null}
          {compact ? null : (
            <span className={cn("truncate text-[13px]", !waits && "text-fg-2")}>
              {asks ?? previewText(conversation, me)}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

/** Up and down move through the list, opening each message on the way. */
export function moveAlong(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
    return;
  }
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-row]")];
  const at = rows.findIndex((row) => row === document.activeElement);
  const next = rows[at + (event.key === "ArrowDown" ? 1 : -1)];
  if (at !== -1 && next !== undefined) {
    event.preventDefault();
    next.focus();
    next.click();
  }
}

const WIDTH: Readonly<Record<SplitLook["list"], string>> = {
  sections: "lg:w-[380px]",
  compact: "lg:w-[300px]",
  filters: "lg:w-[400px]",
};

interface ListProps {
  readonly inbox: Inbox;
  readonly look: SplitLook["list"];
  readonly sections: readonly Section[];
  readonly filter: Filter;
  readonly onFilter: (filter: Filter) => void;
  readonly shown: string | undefined;
  readonly onOpen: (id: string) => void;
}

function MessageList({
  inbox,
  look,
  sections,
  filter,
  onFilter,
  shown,
  onOpen,
}: ListProps): ReactNode {
  return (
    <>
      <header className="flex h-16 shrink-0 items-center justify-between gap-2 border-b px-4">
        <h1 className="sr-only">Inbox</h1>
        <Segmented<Filter>
          look="range"
          label="Show"
          value={filter}
          onChange={onFilter}
          choices={look === "filters" ? FILTERS : SHOWN}
        />
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="New message"
          title="New message"
          onClick={() => {
            onOpen(NEW);
          }}
        >
          <SquarePenIcon />
        </Button>
      </header>
      <div
        role="group"
        aria-label="Messages"
        onKeyDown={moveAlong}
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-4"
      >
        {sections.length === 0 ? (
          <p className="px-2.5 py-4 text-[13.5px] text-fg-3">
            {filter === "needs" ? "Nothing waits for your answer." : "No messages."}
          </p>
        ) : null}
        {sections.map(({ title, rows }) => (
          <section key={title} aria-label={title}>
            {look === "filters" ? (
              <div className="h-2" />
            ) : (
              <h2 className="sticky top-0 z-1 flex gap-1.5 bg-card px-2.5 pt-4 pb-1.5 text-[12.5px] font-medium text-fg-2">
                {title}
                {title === "Needs you" ? (
                  <span className="text-fg-3 tabular-nums">{rows.length}</span>
                ) : null}
              </h2>
            )}
            <ul className="flex flex-col gap-0.5">
              {rows.map((each) => (
                <Row
                  key={each.id}
                  conversation={each}
                  me={inbox.me}
                  look={look}
                  current={each.id === shown}
                  onOpen={() => {
                    onOpen(each.id);
                  }}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}

/** The conversation open before the person picks one. Answering it must not swap it for another. */
interface Picked {
  readonly key: string;
  readonly id: string | undefined;
}

/** Which conversation shows, with one always open, and where Done and an answer go next. */
export function useStepping({
  sections,
  me,
  view,
  open,
  onOpen,
}: {
  readonly sections: readonly Section[];
  readonly me: PersonId;
  /** The list the person is looking at, which starts from its first message. */
  readonly view: string;
  readonly open: string | undefined;
  readonly onOpen: (id: string | undefined) => void;
}): { readonly shown: string | undefined; readonly goOn: () => void } {
  const listed = sections.flatMap(({ rows }) => rows);
  const order = listed.map(({ id }) => id);
  const key = `${me} ${view}`;
  const [picked, setPicked] = useState<Picked>({ key, id: order[0] });
  if (picked.key !== key || (picked.id === undefined && order.length > 0)) {
    setPicked({ key, id: order[0] });
  }
  const shown = open ?? picked.id;
  const current = listed.find(({ id }) => id === shown);
  const goOn = (): void => {
    const at = order.indexOf(shown ?? "");
    // After answering one request, the next request comes before the rest of the list.
    const answered = current?.entries.some(
      (entry) => entry.kind === "message" && entry.request?.outcome?.by === me,
    );
    const waiting = answered === true ? listed.find((each) => waitsOn(each, me))?.id : undefined;
    const next = waiting ?? order[at + 1] ?? order[at - 1];
    setPicked({ key, id: next });
    onOpen(next);
  };
  return { shown, goOn };
}

export function RefinedSplit({
  inbox,
  open,
  onOpen,
  onVisit,
  look,
}: LayoutProps & { readonly look: SplitLook }): ReactNode {
  const { me } = inbox;
  const [chosen, setFilter] = useState<Filter>("inbox");
  // Only the list with filters has more than Inbox and Done.
  const filter = look.list === "filters" || chosen === "done" ? chosen : "inbox";
  const listed = filtered(inbox, filter);
  const sections =
    look.list === "filters"
      ? [{ title: "Messages", rows: listed }].filter(({ rows }) => rows.length > 0)
      : sectionsOf(listed, me);
  const { shown, goOn } = useStepping({ sections, me, view: filter, open, onOpen });
  const current = inbox.conversations.find(({ id }) => id === shown);
  const close = (): void => {
    onOpen(undefined);
  };
  return (
    <main className="flex min-h-0 flex-1">
      <section
        aria-label="Inbox"
        className={cn(
          "min-h-0 w-full shrink-0 flex-col border-r bg-card lg:flex",
          WIDTH[look.list],
          open === undefined ? "flex" : "hidden",
        )}
      >
        <MessageList
          inbox={inbox}
          look={look.list}
          sections={sections}
          filter={filter}
          onFilter={(next) => {
            setFilter(next);
            close();
          }}
          shown={shown}
          onOpen={onOpen}
        />
      </section>
      <div
        className={cn("min-h-0 min-w-0 flex-1 lg:flex", open === undefined ? "hidden" : "flex")}
      >
        {shown === NEW ? (
          <NewMessagePane key={me} inbox={inbox} onSent={close} onClose={close} />
        ) : current === undefined ? (
          <div className="flex flex-1 items-center justify-center">
            <CaughtUp shown={filter === "done" ? "done" : "inbox"} />
          </div>
        ) : (
          <ConversationPane
            key={`${me} ${current.id}`}
            conversation={current}
            inbox={inbox}
            look={look}
            onOpen={onVisit}
            onDone={goOn}
            onClose={close}
          />
        )}
      </div>
    </main>
  );
}
