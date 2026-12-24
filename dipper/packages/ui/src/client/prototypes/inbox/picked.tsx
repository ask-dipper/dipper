// Round three: the mix we picked, made easier to read. The list and the answer area sit on the
// page's grey and the open message on white, so the message is the brightest thing in view. Bold
// in the list means one thing: this still needs you, or you haven't read it.
import { SquarePenIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { Segmented } from "../../components/segmented.tsx";
import { STATUS_CHIP } from "../../components/status-chip.tsx";
import {
  CaughtUp,
  inView,
  NEW,
  NewMessagePane,
  SHOWN,
  UnreadMark,
  type LayoutProps,
  type Shown,
} from "./layouts.tsx";
import { lastMessage, openRequest, waitsOn, type Conversation, type PersonId } from "./model.ts";
import { previewText, SourceMark, sourceText, timeText } from "./parts.tsx";
import { PickedMessage } from "./picked-message.tsx";
import { moveAlong, sectionsOf, useStepping, type Section } from "./split.tsx";

interface RowProps {
  readonly conversation: Conversation;
  readonly me: PersonId;
  readonly current: boolean;
  readonly onOpen: () => void;
}

/** The news first, then what it asks or says, then where it came from. */
function Row({ conversation, me, current, onOpen }: RowProps): ReactNode {
  const said = lastMessage(conversation);
  const unread = conversation.unread.includes(me);
  const waits = waitsOn(conversation, me);
  const asks = waits ? openRequest(conversation)?.question : undefined;
  const loud = waits || unread;
  return (
    <li>
      <button
        type="button"
        data-row
        aria-current={current ? "true" : undefined}
        onClick={onOpen}
        className={cn(
          "flex w-full min-w-0 items-start gap-3 rounded-control px-2.5 py-3 text-left outline-none transition-colors duration-150 hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-inset",
          current && "bg-selected hover:bg-selected",
        )}
      >
        <SourceMark conversation={conversation} me={me} />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-start gap-2">
            <span
              className={cn(
                "line-clamp-2 min-w-0 flex-1 text-[14px] leading-5",
                loud || current ? "font-semibold" : "font-medium",
                !loud && !current && "text-fg-2",
              )}
            >
              {conversation.title}
            </span>
            {unread ? (
              <span className="flex h-5 items-center">
                <UnreadMark />
              </span>
            ) : null}
          </span>
          <span
            className={cn("truncate text-[13px]", asks === undefined ? "text-fg-2" : "font-medium")}
          >
            {asks ?? previewText(conversation, me)}
          </span>
          {said === undefined ? null : (
            <span className="flex gap-1 text-[12.5px] text-fg-3">
              <span className="truncate">{sourceText(conversation, me)}</span>
              <span aria-hidden="true">·</span>
              <time dateTime={said.at} className="shrink-0 tabular-nums">
                {timeText(said.at)}
              </time>
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

function Rows({
  section: { title, rows },
  me,
  shown,
  onOpen,
}: {
  readonly section: Section;
  readonly me: PersonId;
  readonly shown: string | undefined;
  readonly onOpen: (id: string) => void;
}): ReactNode {
  return (
    <section aria-label={title} className="not-first:mt-5">
      <h2 className="sticky top-0 z-1 flex items-center gap-2 bg-background px-2.5 py-2 text-[13px] font-semibold">
        {title}
        {title === "Needs you" ? (
          <span className={cn(STATUS_CHIP, "bg-warning-bg text-warning tabular-nums")}>
            {rows.length}
          </span>
        ) : null}
      </h2>
      <ul className="flex flex-col gap-0.5">
        {rows.map((each) => (
          <Row
            key={each.id}
            conversation={each}
            me={me}
            current={each.id === shown}
            onOpen={() => {
              onOpen(each.id);
            }}
          />
        ))}
      </ul>
    </section>
  );
}

interface PickedProps extends LayoutProps {
  /** Says briefly what a press did. */
  readonly onSay: (text: string) => void;
}

export function PickedInbox({ inbox, open, onOpen, onVisit, onSay }: PickedProps): ReactNode {
  const { me } = inbox;
  const [view, setView] = useState<Shown>("inbox");
  const sections = sectionsOf(inView(inbox, view), me);
  const { shown, goOn } = useStepping({ sections, me, view, open, onOpen });
  const current = inbox.conversations.find(({ id }) => id === shown);
  const close = (): void => {
    onOpen(undefined);
  };
  return (
    <main className="flex min-h-0 flex-1">
      <section
        aria-label="Inbox"
        className={cn(
          "min-h-0 w-full shrink-0 flex-col border-r border-line-strong bg-background lg:flex lg:w-[360px]",
          open === undefined ? "flex" : "hidden",
        )}
      >
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 px-4">
          <h1 className="sr-only">Inbox</h1>
          <Segmented<Shown>
            look="range"
            label="Show"
            value={view}
            onChange={(next) => {
              setView(next);
              close();
            }}
            choices={SHOWN}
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
            <p className="px-2.5 py-4 text-[13.5px] text-fg-2">No messages.</p>
          ) : null}
          {sections.map((section) => (
            <Rows key={section.title} section={section} me={me} shown={shown} onOpen={onOpen} />
          ))}
        </div>
      </section>
      <div
        className={cn(
          "min-h-0 min-w-0 flex-1 bg-card lg:flex",
          open === undefined ? "hidden" : "flex",
        )}
      >
        {shown === NEW ? (
          <NewMessagePane key={me} inbox={inbox} onSent={close} onClose={close} />
        ) : current === undefined ? (
          <div className="flex flex-1 items-center justify-center">
            <CaughtUp shown={view} />
          </div>
        ) : (
          <PickedMessage
            key={`${me} ${current.id}`}
            conversation={current}
            inbox={inbox}
            onOpen={onVisit}
            onDone={goOn}
            onClose={close}
            onSay={onSay}
          />
        )}
      </div>
    </main>
  );
}
