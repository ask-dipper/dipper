// PROTOTYPE for issue 1169, never shipped: one shared chat you can use as each person in it, drawn
// three ways. The controls on the left stand in for other people, an admin and time passing.
import {
  ArrowUpIcon,
  ChevronDownIcon,
  Maximize2Icon,
  Minimize2Icon,
  ShieldCheckIcon,
  ShieldQuestionIcon,
  UsersIcon,
} from "lucide-react";
import { useEffect, useReducer, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { AgentAnswer, ProgressLine } from "../chat/messages.tsx";
import { UnreadDot } from "../chat/unread.tsx";
import { ApprovalWords } from "../components/approval-words.tsx";
import { MENU, MENU_ITEM } from "../components/more-menu.tsx";
import { Segmented, type Choice } from "../components/segmented.tsx";
import { Switch } from "../components/switch.tsx";
import {
  canOpen,
  canWrite,
  hasUnread,
  isShared,
  reduce,
  type Item,
  type SharedChatState,
  type Waiting,
} from "./shared-chat-model.ts";
import { Members, PersonAvatar, type PartProps } from "./shared-chat-members.tsx";
import { firstName, OWNER, personOf, type PersonId } from "./shared-chat-people.ts";

type Direction = "sides" | "turns" | "quiet";

const DIRECTIONS: readonly Choice<Direction>[] = [
  { value: "quiet", label: "Quiet" },
  { value: "sides", label: "Sides" },
  { value: "turns", label: "Turns" },
];

const ABOUT: Readonly<Record<Direction, string>> = {
  sides:
    "Your messages on the right, everyone else’s on the left. Waiting messages sit in the chat.",
  turns: "Each turn is a block headed by its sender and whose access it uses.",
  quiet:
    "Closest to today’s chat: messages on the right with names over them, and waiting messages in the chat.",
};

/** How long a made-up run takes. */
const RUN_MS = 2500;

const nameFor = (state: SharedChatState, id: PersonId): string =>
  id === state.viewer ? "You" : firstName(id);

// Messages

const BUBBLE =
  "max-w-[min(85%,36rem)] rounded-card px-4 py-2.5 text-body wrap-anywhere whitespace-pre-wrap text-foreground";

interface MessageProps {
  readonly state: SharedChatState;
  readonly author: PersonId;
  readonly text: string;
  readonly direction: Direction;
  /** Under the message, such as why it waits. */
  readonly aside?: ReactNode;
  readonly faded?: boolean;
}

function Message({
  state,
  author,
  text,
  direction,
  aside,
  faded = false,
}: MessageProps): ReactNode {
  const mine = author === state.viewer;
  if (direction === "turns") {
    return (
      <div className="flex min-w-0 gap-2.5">
        <PersonAvatar id={author} size={28} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="flex flex-wrap items-baseline gap-x-2 text-label">
            <span className="font-semibold">{nameFor(state, author)}</span>
            <span className="text-caption text-fg-3">
              {mine ? "with your access" : `with ${firstName(author)}’s access`}
            </span>
          </p>
          <p className={cn("text-body wrap-anywhere whitespace-pre-wrap", faded && "opacity-60")}>
            {text}
          </p>
          {aside}
        </div>
      </div>
    );
  }
  const left = direction === "sides" && !mine;
  const named = state.everShared && !(direction === "sides" && mine);
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", left ? "items-start" : "items-end")}>
      {named ? (
        <span className="flex items-center gap-1.5 text-caption text-fg-2">
          <PersonAvatar id={author} size={18} />
          {nameFor(state, author)}
        </span>
      ) : null}
      <p
        className={cn(
          BUBBLE,
          left ? "rounded-bl-md bg-selected" : "rounded-br-md",
          !left && (mine ? "bg-bubble" : "bg-selected"),
          faded && "opacity-60",
        )}
      >
        {text}
      </p>
      {aside}
    </div>
  );
}

/** How many waiting messages show in a busy chat. */
const LINE = 2;

/** The front of the line, and the viewer's own messages wherever they are in it. */
const shownWaiting = ({ waiting, viewer }: SharedChatState): readonly Waiting[] =>
  waiting.filter(({ author }, place) => place < LINE || author === viewer);

function MoreWaiting({
  state,
  direction,
}: {
  readonly state: SharedChatState;
  readonly direction: Direction;
}): ReactNode {
  const more = state.waiting.length - shownWaiting(state).length;
  return more === 0 ? null : (
    <p className={cn("text-caption text-fg-3", direction === "quiet" && "text-right")}>
      {more === 1 ? "1 more message is" : `${String(more)} more messages are`} waiting
    </p>
  );
}

/** Why a message waits, and a way for its author to take it back. */
function WaitingAside({
  state,
  message,
  act,
}: PartProps & { readonly message: Waiting }): ReactNode {
  const place = state.waiting.findIndex(({ id }) => id === message.id);
  const { running } = state;
  const whose =
    running === undefined || running.author === state.viewer
      ? "your"
      : `${firstName(running.author)}’s`;
  return (
    <p className="flex items-center gap-1.5 text-caption text-fg-3">
      <span>
        {place === 0 ? `Next, after ${whose} turn` : `Number ${String(place + 1)} in line`}
      </span>
      {message.author === state.viewer ? (
        <>
          <span aria-hidden>·</span>
          <button
            type="button"
            className="rounded-chip text-fg-2 underline-offset-2 hover:text-foreground hover:underline"
            onClick={() => {
              act({ type: "takeBack", id: message.id });
            }}
          >
            Remove
          </button>
        </>
      ) : null}
    </p>
  );
}

function decidedLine(item: Extract<Item, { kind: "change" }>, who: string): string {
  switch (item.state) {
    case "allowed":
      return `${who} allowed it. The app is now Weekly trading.`;
    case "declined":
      return `${who} didn’t allow it.`;
    case "expired":
      return "This can’t be allowed any more, because the person who asked lost access.";
    case "open":
      return `Only ${who} can allow this, because ${who} asked for it.`;
  }
}

function ChangeCard({
  state,
  item,
  act,
}: PartProps & { readonly item: Extract<Item, { kind: "change" }> }): ReactNode {
  const mine = item.askedBy === state.viewer;
  const decide = (allow: boolean) => () => {
    act({ type: "decide", id: item.id, allow });
  };
  return (
    <section
      aria-label="Change to allow"
      className="flex max-w-3xl min-w-0 flex-col gap-2 rounded-card bg-card p-4 shadow-card"
    >
      <h3 className="text-body font-semibold">Rename Weekly sales?</h3>
      <ApprovalWords effect="Renames the app to Weekly trading for everyone who can open it." />
      {mine && item.state === "open" ? (
        <div className="flex flex-wrap gap-2 pt-1">
          <Button size="sm" onClick={decide(true)}>
            Allow
          </Button>
          <Button size="sm" variant="outline" onClick={decide(false)}>
            Don’t allow
          </Button>
        </div>
      ) : (
        <p className="text-label text-fg-2">{decidedLine(item, nameFor(state, item.askedBy))}</p>
      )}
    </section>
  );
}

function ItemRow({
  state,
  act,
  item,
  direction,
  newest,
}: PartProps & {
  readonly item: Item;
  readonly direction: Direction;
  readonly newest: boolean;
}): ReactNode {
  switch (item.kind) {
    case "message":
      return (
        <Message
          {...{ state, direction }}
          author={item.author}
          text={item.text}
          aside={
            item.steered ? (
              <span className="text-caption text-fg-3">Added to the turn under way</span>
            ) : null
          }
        />
      );
    case "answer":
      return <AgentAnswer text={item.text} newest={newest} />;
    case "change":
      return <ChangeCard {...{ state, act, item }} />;
    case "note":
      return <p className="text-center text-caption text-fg-3">{item.text}</p>;
  }
}

function Transcript({
  state,
  act,
  direction,
}: PartProps & { readonly direction: Direction }): ReactNode {
  const { running } = state;
  const lastAnswer = state.items.findLast(({ kind }) => kind === "answer")?.id;
  return (
    <div className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto overscroll-contain">
      <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-4 p-4">
        {state.items.map((item) => (
          <ItemRow
            key={item.id}
            {...{ state, act, item, direction }}
            newest={running === undefined && item.id === lastAnswer}
          />
        ))}
        {running === undefined ? null : (
          <ProgressLine
            text={
              state.everShared && running.author !== state.viewer
                ? `Answering ${firstName(running.author)}…`
                : "Querying the data…"
            }
          />
        )}
        {shownWaiting(state).map((message) => (
          <Message
            key={message.id}
            {...{ state, direction }}
            author={message.author}
            text={message.text}
            faded
            aside={<WaitingAside {...{ state, act, message }} />}
          />
        ))}
        <MoreWaiting {...{ state, direction }} />
      </div>
    </div>
  );
}

// The ask box

function placeholderFor({ running, viewer, waiting }: SharedChatState): string {
  if (running === undefined) {
    return "Ask Dipper";
  }
  return running.author === viewer
    ? "Add to your question"
    : waiting.length === 0
      ? `Ask next, after ${firstName(running.author)}`
      : `Ask Dipper, ${String(waiting.length + 1)} messages ahead`;
}

function AskBox({ state, act }: PartProps): ReactNode {
  const [text, setText] = useState("");
  if (!canWrite(state, state.viewer)) {
    return (
      <p className="border-t px-4 py-4 text-label text-fg-2">
        {firstName(OWNER)} left the workspace, so this chat is read-only.
      </p>
    );
  }
  return (
    <form
      className="p-4 pt-2"
      onSubmit={(event) => {
        event.preventDefault();
        act({ type: "send", text });
        setText("");
      }}
    >
      <div className="flex items-center gap-2 rounded-card border bg-card p-1.5 pl-4 focus-within:border-line-strong">
        <input
          aria-label="Ask Dipper"
          value={text}
          placeholder={placeholderFor(state)}
          onChange={(event) => {
            setText(event.target.value);
          }}
          className="min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-fg-3"
        />
        <Button
          type="submit"
          size="icon-sm"
          aria-label="Send"
          disabled={text.trim() === ""}
          className="rounded-full"
        >
          <ArrowUpIcon />
        </Button>
      </div>
    </form>
  );
}

// The panel

function RecentMenu({ state }: { readonly state: SharedChatState }): ReactNode {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm">
          Recent <ChevronDownIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={MENU}>
        <DropdownMenuLabel className="text-caption text-fg-3">Your conversations</DropdownMenuLabel>
        {canOpen(state, state.viewer) ? (
          <DropdownMenuItem className={MENU_ITEM}>
            {isShared(state) ? <UsersIcon aria-label="Shared" className="text-fg-3" /> : null}
            <span className="flex min-w-0 flex-col">
              <span className="truncate">How did margin look last week?</span>
              {state.viewer === OWNER ? null : (
                <span className="text-caption text-fg-3">From {firstName(OWNER)}</span>
              )}
            </span>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem className={MENU_ITEM}>Which emails sold most?</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ApprovalMark({ state }: { readonly state: SharedChatState }): ReactNode {
  const words = state.everShared
    ? "Approvals: Manual. Auto is off because this chat was shared."
    : "Approvals: Auto";
  const Icon = state.everShared ? ShieldQuestionIcon : ShieldCheckIcon;
  return (
    <span title={words} className="flex size-8 items-center justify-center">
      <Icon aria-hidden className="size-4" />
      <span className="sr-only">{words}</span>
    </span>
  );
}

function ChatWindow({
  state,
  act,
  direction,
}: PartProps & { readonly direction: Direction }): ReactNode {
  const [wide, setWide] = useState(false);
  const open = canOpen(state, state.viewer);
  return (
    <section
      aria-label="Chat"
      className={cn(
        "flex h-full min-w-0 flex-col overflow-hidden rounded-card border bg-background shadow-panel",
        wide ? "w-full" : "w-[480px] max-w-full",
      )}
    >
      <header className="flex h-14 shrink-0 items-center gap-0.5 border-b bg-card px-4">
        <h2 className="min-w-0 flex-1 truncate text-title font-bold tracking-tight">Ask Dipper</h2>
        {open ? <ApprovalMark state={state} /> : null}
        {open ? <Members key={state.viewer} {...{ state, act }} /> : null}
        <RecentMenu state={state} />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={wide ? "Restore chat popup" : "Expand chat"}
          onClick={() => {
            setWide(!wide);
          }}
        >
          {wide ? <Minimize2Icon /> : <Maximize2Icon />}
        </Button>
      </header>
      {open ? (
        <>
          <Transcript {...{ state, act, direction }} />
          <AskBox key={state.viewer} {...{ state, act }} />
        </>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-1 p-8 text-center">
          <p className="text-body font-semibold">You can’t open this chat</p>
          <p className="text-label text-fg-2">Ask the person who shared it to invite you.</p>
        </div>
      )}
    </section>
  );
}

// The controls beside the panel

function Group({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-label font-semibold">{title}</h3>
      {children}
    </section>
  );
}

const RENAME = "Rename the Weekly sales app to Weekly trading";
const TRIES = ["Break margin down by product", "Which channel grew most?", RENAME];

/** The people to play, with whoever else a story starts as. */
const played = (viewer: PersonId): readonly PersonId[] => [
  ...new Set([OWNER, "priya", "sam", viewer]),
];

function PeopleSwitch({ state, act }: PartProps): ReactNode {
  return (
    <div className="flex flex-col gap-0.5">
      {played(state.viewer).map((id) => (
        <button
          key={id}
          type="button"
          aria-pressed={id === state.viewer}
          onClick={() => {
            act({ type: "view", as: id });
          }}
          className="flex items-center gap-2.5 rounded-control px-2 py-1.5 text-left hover:bg-hover aria-pressed:bg-selected"
        >
          <PersonAvatar id={id} size={28} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-label font-medium">{personOf(id).name}</span>
            <span className="text-caption text-fg-3">
              {personOf(id).role}, {personOf(id).team}
            </span>
          </span>
          {hasUnread(state, id) ? <UnreadDot /> : null}
        </button>
      ))}
    </div>
  );
}

function Toggle({
  label,
  on,
  onChange,
}: {
  readonly label: string;
  readonly on: boolean;
  readonly onChange: (on: boolean) => void;
}): ReactNode {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 text-label">
      {label}
      <Switch checked={on} onCheckedChange={onChange} />
    </label>
  );
}

function Controls({
  state,
  act,
  direction,
  onDirection,
  onReset,
}: PartProps & {
  readonly direction: Direction;
  readonly onDirection: (direction: Direction) => void;
  readonly onReset: () => void;
}): ReactNode {
  const { viewer, running } = state;
  return (
    <aside
      aria-label="Prototype controls"
      className="flex w-80 shrink-0 flex-col gap-6 overflow-y-auto border-r bg-card p-4"
    >
      <Group title="Layout">
        <Segmented
          look="view"
          label="Layout"
          choices={DIRECTIONS}
          value={direction}
          onChange={onDirection}
        />
        <p className="text-caption text-fg-2">{ABOUT[direction]}</p>
      </Group>
      <Group title="You are">
        <PeopleSwitch {...{ state, act }} />
      </Group>
      {canWrite(state, viewer) ? (
        <Group title={`Send as ${firstName(viewer)}`}>
          <div className="flex flex-col items-start">
            {TRIES.map((text) => (
              <Button
                key={text}
                size="sm"
                variant="ghost"
                className="h-auto max-w-full py-1.5 text-left text-label whitespace-normal"
                onClick={() => {
                  act({ type: "send", text });
                }}
              >
                {text}
              </Button>
            ))}
          </div>
        </Group>
      ) : null}
      <Group title="Make it happen">
        <Toggle
          label="Keep Dipper busy"
          on={state.held}
          onChange={(on) => {
            act({ type: "hold", on });
          }}
        />
        <Toggle
          label="Admin allows shared chats"
          on={state.sharingOn}
          onChange={(on) => {
            act({ type: "sharing", on });
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={state.ownerGone}
            onClick={() => {
              act({ type: "ownerLeaves" });
            }}
          >
            Maya leaves Acme
          </Button>
          <Button size="sm" variant="ghost" onClick={onReset}>
            Start over
          </Button>
        </div>
      </Group>
      <Group title="Under the hood">
        <p className="text-caption text-fg-2">
          {running === undefined
            ? "Nothing is running."
            : `Running with ${firstName(running.author)}’s access and spending limit.`}{" "}
          {state.waiting.length === 0
            ? "Nothing is waiting."
            : `${String(state.waiting.length)} waiting, ${firstName(state.waiting[0]?.author ?? OWNER)} next.`}
        </p>
        <ol
          aria-label="Audit record"
          className="flex max-h-48 flex-col gap-1 overflow-y-auto text-caption text-fg-2"
        >
          {state.audit.length === 0 ? <li>The audit record is empty.</li> : null}
          {state.audit.map((line, index) => (
            <li key={index} className="wrap-anywhere">
              {line}
            </li>
          ))}
        </ol>
      </Group>
    </aside>
  );
}

export interface SharedChatProps {
  readonly start: SharedChatState;
  readonly direction: Direction;
}

export function SharedChat({ start, direction: first }: SharedChatProps): ReactNode {
  const [state, act] = useReducer(reduce, start);
  const [direction, setDirection] = useState(first);
  const run = state.running?.id;
  useEffect(() => {
    if (run === undefined || state.held) {
      return undefined;
    }
    const timer = setTimeout(() => {
      act({ type: "finish" });
    }, RUN_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [run, state.held]);
  return (
    <div className="flex h-screen bg-background text-foreground">
      <Controls
        {...{ state, act, direction }}
        onDirection={setDirection}
        onReset={() => {
          act({ type: "reset", to: start });
        }}
      />
      <main className="flex min-w-0 flex-1 justify-center p-6">
        <ChatWindow {...{ state, act, direction }} />
      </main>
    </div>
  );
}
