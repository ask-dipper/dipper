// Scripted answers in Storybook. A mention selects evidence; it never verifies it.
import {
  ArrowUp,
  AtSign,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Database,
  Lock,
  Pencil,
  X,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { MarkdownText } from "../components/markdown.tsx";
import { StatusChip } from "../components/status-chip.tsx";
import { date, stateOf, type Note, type Notebook } from "./context-sample.ts";
import { revision } from "./context-editor.tsx";
import {
  daily,
  net,
  sourceFor,
  sourceIcons,
  tradingSources,
  trend,
  type TradingSource,
} from "./context-trading.ts";
import type { Role } from "./marketplace-catalog.ts";

interface Access {
  book: Notebook;
  role: Role;
  save: (next: Notebook) => void;
}
const sub = "text-xs leading-5 text-fg-2";
const link =
  "inline-flex items-center gap-1 rounded-md text-left text-xs font-medium text-info hover:underline";
const sourceRow =
  "flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-fg-2 hover:bg-hover hover:text-foreground";
function badge(note: Note, book: Notebook) {
  const status = stateOf(note, book);
  return (
    <StatusChip
      tone={status === "Verified" ? "bg-good-bg text-good" : "bg-warning-bg text-warning"}
    >
      {status}
    </StatusChip>
  );
}
export function Citation({
  note,
  book,
  role,
  save,
  omit,
  skipped = false,
}: { note: Note; omit?: () => void; skipped?: boolean } & Access): ReactNode {
  const compact = omit !== undefined;
  const [expanded, toggle] = useState(false);
  const [draft, write] = useState<string>();
  const home =
    sourceFor(note.home)?.title ??
    (note.personal ? "Only you" : note.home ? "Object note" : "Acme");
  function correct() {
    if (draft === undefined || !draft.trim()) {
      return;
    }
    const next = revision(note, { ...note, body: draft.trim() }, book);
    save({ ...book, notes: book.notes.map((item) => (item.id === note.id ? next : item)) });
    write(undefined);
  }
  return (
    <div className={cn("min-w-0", !compact && "rounded-control border border-border bg-card")}>
      <button
        type="button"
        className={
          compact
            ? sourceRow
            : "flex w-full items-center gap-2 rounded-control px-3 py-2 text-left hover:bg-hover"
        }
        aria-expanded={expanded}
        onClick={() => {
          toggle(!expanded);
        }}
      >
        {note.personal ? (
          <Lock className="size-4 shrink-0 text-fg-2" />
        ) : (
          <BookOpen className="size-4 shrink-0 text-fg-2" />
        )}
        <span className={cn("min-w-0 flex-1 text-[13px] wrap-anywhere", !compact && "font-medium")}>
          {note.title}
          {!compact && (
            <span className={cn(sub, "block font-normal")}>
              {home} · {note.type}
            </span>
          )}
        </span>
        {skipped && <span className="shrink-0 text-xs text-fg-3">Not used</span>}
        {!compact && badge(note, book)}
        <ChevronDown className={cn("size-4 shrink-0 text-fg-2", expanded && "rotate-180")} />
      </button>
      {expanded && (
        <div className="grid gap-3 border-t border-border p-3 text-[13px] leading-5 wrap-anywhere">
          {compact && (
            <div className={cn(sub, "flex flex-wrap items-center justify-between gap-2")}>
              <span>
                {home} · {note.type}
              </span>
              {badge(note, book)}
            </div>
          )}
          <p className={sub}>
            {note.author} · Updated {date(note.updated)} ·{" "}
            {note.always ? "Always include" : "Reference"}
          </p>
          {draft === undefined ? (
            <MarkdownText text={note.body} />
          ) : (
            <>
              <label className="grid gap-1 font-medium">
                Correct note
                <textarea
                  className="min-h-40 rounded-control border border-input bg-background p-3 font-normal"
                  value={draft}
                  onChange={(event) => {
                    write(event.target.value);
                  }}
                />
              </label>
              <p className={sub}>
                {note.personal
                  ? "Only you will see this change."
                  : `This changes the note for everyone with access to ${home}.`}{" "}
                The new wording needs verification. It won’t change the numbers or earlier answers.
              </p>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  disabled={!draft.trim() || draft.trim() === note.body}
                  onClick={correct}
                >
                  Save correction
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    write(undefined);
                  }}
                >
                  Cancel
                </Button>
              </div>
            </>
          )}
          {note.dispute !== undefined && <p className="text-bad">{note.dispute}</p>}
          {note.check && (
            <p className={sub}>
              Checked {date(note.check.day)} · {note.check.evidence}
            </p>
          )}
          {draft === undefined && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              {(note.personal || role !== "Editor") && (
                <button
                  type="button"
                  className={link}
                  onClick={() => {
                    write(note.body);
                  }}
                >
                  <Pencil className="size-3" />
                  Correct note
                </button>
              )}
              {omit && !skipped && (
                <button type="button" className={link} onClick={omit}>
                  Answer without this
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const question = "Why did revenue fall on Friday? Could refunds explain it?";
interface Prompt {
  text: string;
  source: TradingSource;
  mentions: string[];
  excluded: string[];
}
function answer(prompt: Prompt, book: Notebook) {
  const { text, source, mentions, excluded } = prompt;
  const definition = /mean\?|definition|define|how is .*calculated/i.test(text);
  const weekly = !definition && /week|channel|report/i.test(text);
  const refund = !definition && /refund|drop|fall|friday|dip/i.test(text);
  const focus = source.id === daily.id || source.id === net.id || source.id === trend.id;
  const citations = book.notes.filter(
    (note) =>
      note.suggested !== true &&
      !excluded.includes(note.id) &&
      (mentions.includes(note.id) ||
        (note.always &&
          (note.home === source.id ||
            ((refund || (focus && !weekly)) && ["refunds", "refund-policy"].includes(note.id)))) ||
        (/reconcil|payout/i.test(text) && note.id === "reconcile")),
  );
  const used = citations.filter((note) => stateOf(note, book) === "Verified");
  const skipped = citations.filter((note) => !used.includes(note));
  const lines: string[] = [];
  if (definition) {
    lines.push(source.description);
  } else if (refund) {
    lines.push(
      "Friday’s net revenue was $5,700, down $600 from Thursday. It was still $400 above the previous Friday.",
    );
    lines.push(
      "Refunds reduce revenue on the day they’re processed. The chart doesn’t separate refunds from sales, so it can’t establish the cause. Compare Friday’s processed refunds with Thursday’s before attributing the drop.",
    );
  } else if (weekly) {
    lines.push(
      "Net revenue was $41,200, up $4,400 from the previous week. Online sales accounted for the increase. Wholesale was flat at $9,200.",
    );
  } else if (/how|what|where|define|explain|mean|source/i.test(text)) {
    lines.push(source.description);
  } else {
    lines.push(
      "This preview covers Friday’s drop, weekly sales and the selected object’s definition. Try asking about one of those.",
    );
  }
  const evidence = refund ? [daily, net] : [source];
  return { prompt, lines, used, skipped, evidence };
}
type Turn = ReturnType<typeof answer>;
function MentionBox({
  book,
  source,
  send,
  inspect,
}: {
  book: Notebook;
  source: TradingSource;
  send: (prompt: Prompt) => void;
  inspect: (item: TradingSource) => void;
}) {
  const [text, write] = useState("");
  const [mentions, select] = useState<string[]>([]);
  const [cursor, highlight] = useState(0);
  const field = useRef<HTMLTextAreaElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const match = /(?:^|\s)@([^@\n]*)$/.exec(text);
  const query = match?.[1]?.toLowerCase() ?? "";
  const notes = book.notes.filter((note) => note.suggested !== true);
  const options = [
    ...notes.map((note) => ({
      id: note.id,
      title: note.title,
      kind: note.personal ? "Private note" : note.type,
    })),
    ...tradingSources,
  ].filter((item) => !mentions.includes(item.id) && item.title.toLowerCase().includes(query));
  const picked = notes.filter((note) => mentions.includes(note.id));
  function choose(id: string) {
    const item = sourceFor(id);
    if (item) {
      inspect(item);
    } else {
      select([...mentions, id]);
    }
    write(text.slice(0, text.lastIndexOf("@")));
    highlight(0);
    field.current?.focus();
  }
  function submit() {
    if ((!text.trim() && !picked.length) || match) {
      return;
    }
    send({
      text: text.trim() || `What does ${source.title} mean?`,
      source,
      mentions: picked.map((note) => note.id),
      excluded: [],
    });
    write("");
    select([]);
    highlight(0);
  }
  return (
    <div className="relative shrink-0 p-4 pt-2">
      {match && (
        <div
          ref={menu}
          className="absolute inset-x-4 bottom-full z-10 max-h-[36dvh] overflow-y-auto rounded-control border border-border bg-card p-1 shadow-pop"
          aria-label="Mention a note or object"
        >
          {options.length === 0 && (
            <p className="p-3 text-fg-2">No match. Try a note title or object name.</p>
          )}
          {options.map((item, index) => (
            <button
              type="button"
              key={item.id}
              aria-current={cursor === index}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-chip p-2 text-left",
                index === cursor && "bg-selected",
              )}
              onMouseEnter={() => {
                highlight(index);
              }}
              onClick={() => {
                choose(item.id);
              }}
            >
              <span className="min-w-0 flex-1 wrap-anywhere">{item.title}</span>
              <span className={sub}>{item.kind}</span>
            </button>
          ))}
        </div>
      )}
      <div className="rounded-card border border-input bg-card p-3 shadow-card focus-within:ring-2 focus-within:ring-ring">
        <div className="mb-2 flex max-h-24 flex-wrap gap-1 overflow-y-auto">
          <span className="rounded-chip bg-sunken px-2 py-1 text-xs">{source.title}</span>
          {picked.map((note) => (
            <button
              type="button"
              key={note.id}
              className="flex items-center gap-1 rounded-chip bg-selected px-2 py-1 text-xs wrap-anywhere"
              aria-label={`Remove ${note.title}`}
              onClick={() => {
                select(mentions.filter((id) => id !== note.id));
              }}
            >
              @{note.title}
              <X className="size-3" />
            </button>
          ))}
        </div>
        <textarea
          ref={field}
          rows={2}
          aria-label="Ask about trading"
          placeholder="Ask a question or @mention a note"
          value={text}
          className="block w-full resize-none bg-transparent leading-6 outline-none"
          onChange={(event) => {
            write(event.target.value);
            highlight(0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) {
              return;
            }
            if (match && event.key === "Escape") {
              event.preventDefault();
              write(text.slice(0, text.lastIndexOf("@")));
              return;
            }
            if (
              match &&
              options.length > 0 &&
              (event.key === "ArrowDown" || event.key === "ArrowUp")
            ) {
              event.preventDefault();
              const next =
                (cursor + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
              highlight(next);
              menu.current?.children.item(next)?.scrollIntoView({ block: "nearest" });
              return;
            }
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              const option = options[cursor];
              if (match && option) {
                choose(option.id);
              } else {
                submit();
              }
            }
          }}
        />
        <div className="flex items-center justify-between">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Mention a note or object"
            onClick={() => {
              write(text ? `${text.trimEnd()} @` : "@");
              highlight(0);
              field.current?.focus();
            }}
          >
            <AtSign />
          </Button>
          <Button
            size="icon-sm"
            aria-label="Send question"
            disabled={(!text.trim() && !picked.length) || Boolean(match)}
            onClick={submit}
          >
            <ArrowUp />
          </Button>
        </div>
      </div>
      <p className={cn(sub, "mt-1 text-center")}>Scripted preview · Acme sample data</p>
    </div>
  );
}

interface ChatProps extends Access {
  source: TradingSource;
  inspect: (target: TradingSource) => void;
  choose: (source: TradingSource) => void;
  active: boolean;
  initial: boolean;
}
export function ContextChat({
  source: subject,
  choose,
  inspect,
  active,
  initial,
  ...access
}: ChatProps): ReactNode {
  const { book } = access;
  const [turns, set] = useState<Turn[]>(() =>
    initial ? [answer({ source: daily, text: question, mentions: [], excluded: [] }, book)] : [],
  );
  const scroll = useRef<HTMLDivElement>(null);
  function send(prompt: Prompt) {
    set([...turns, answer(prompt, book)]);
    window.requestAnimationFrame(() => {
      const box = scroll.current;
      if (box) {
        box.scrollTop = box.scrollHeight;
      }
    });
  }
  function turnView({ prompt, lines, used, skipped, evidence }: Turn, index: number) {
    function citation(snapshot: Note) {
      const note = book.notes.find((item) => item.id === snapshot.id);
      if (!note) {
        return (
          <p key={snapshot.id} className={sub}>
            Note no longer available.
          </p>
        );
      }
      const notUsed = skipped.includes(snapshot);
      return (
        <div key={note.id} className="grid gap-1">
          <Citation
            note={note}
            {...access}
            skipped={notUsed}
            omit={() => {
              send({ ...prompt, excluded: [...prompt.excluded, note.id] });
            }}
          />
          {snapshot !== note && (
            <button
              type="button"
              className={cn(link, "px-3 pb-2")}
              onClick={() => {
                send(prompt);
              }}
            >
              Note changed · Answer again
            </button>
          )}
        </div>
      );
    }
    const sources = evidence.length + used.length;
    return (
      <section key={index} className="grid gap-3">
        <div className="max-w-[94%] justify-self-end rounded-card bg-brand-tint px-4 py-3 leading-6 wrap-anywhere">
          <button
            className={cn(link, "mb-1 text-foreground")}
            type="button"
            onClick={() => {
              inspect(prompt.source);
            }}
          >
            {prompt.source.title}
            <ChevronRight className="size-3" />
          </button>
          <p>{prompt.text}</p>
          {book.notes
            .filter(
              (note) => prompt.mentions.includes(note.id) && !prompt.excluded.includes(note.id),
            )
            .map((note) => (
              <span key={note.id} className={sub}>
                @{note.title}{" "}
              </span>
            ))}
          {prompt.excluded.length > 0 && (
            <p className={sub}>
              Left out:{" "}
              {book.notes
                .filter((note) => prompt.excluded.includes(note.id))
                .map((note) => note.title)
                .join(", ")}
            </p>
          )}
        </div>
        {lines.map((line) => (
          <p className="leading-6" key={line}>
            {line}
          </p>
        ))}
        <details
          className="group/context -mt-1"
          onToggle={({ currentTarget }) => {
            if (currentTarget.open) {
              currentTarget.scrollIntoView({ block: "nearest" });
            }
          }}
        >
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-chip py-1 text-[12.5px] text-fg-3 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden className="size-3.5 group-open/context:rotate-90" />
            Context · {sources} {sources === 1 ? "source" : "sources"}
          </summary>
          <div className="mt-1 ml-[18px] divide-y divide-border overflow-clip rounded-control border border-border bg-card">
            {evidence.map((item) => {
              const Icon = sourceIcons[item.kind] ?? Database;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={sourceRow}
                  title={item.kind}
                  onClick={() => {
                    inspect(item);
                  }}
                >
                  <Icon className="size-4 shrink-0" />
                  <span className="flex-1">{item.title}</span>
                  <ChevronRight className="size-4 shrink-0" />
                </button>
              );
            })}
            {used.map(citation)}
            {skipped.map(citation)}
          </div>
        </details>
      </section>
    );
  }
  return (
    <div hidden={!active} className="flex min-h-0 flex-1 flex-col bg-background">
      <div
        ref={scroll}
        className="grid min-h-0 flex-1 content-start gap-6 overflow-y-auto overscroll-contain p-4"
      >
        {turns.map(turnView)}
        {turns.length === 0 && (
          <div className="grid gap-3 pt-6">
            <h2 className="text-lg font-semibold tracking-tight">Ask about {subject.title}</h2>
            <p className="text-fg-2">Choose a question or mention a note with @.</p>
            {[`What does ${subject.title} mean?`, question, "What changed this week?"].map(
              (text) => (
                <button
                  type="button"
                  key={text}
                  className="flex items-center justify-between rounded-control border border-border bg-card p-3 text-left hover:bg-hover"
                  onClick={() => {
                    send({ text, source: subject, mentions: [], excluded: [] });
                  }}
                >
                  {text}
                  <ChevronRight className="size-4 shrink-0" />
                </button>
              ),
            )}
          </div>
        )}
      </div>
      <MentionBox book={book} source={subject} send={send} inspect={choose} />
    </div>
  );
}
