// Storybook: can a reader trace a decision to its source and safely use it again?
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  Clock,
  Download,
  FileText,
  Flag,
  Link2,
  Lock,
  MessageCircle,
  Plus,
  RotateCcw,
  Activity,
  Trash2,
} from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { DropdownMenuItem } from "../../vendor/shadcn/dropdown-menu.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { MarkdownText } from "../components/markdown.tsx";
import { MENU_ITEM, MoreMenu } from "../components/more-menu.tsx";
import { SearchBox } from "../components/search-box.tsx";
import { Segmented } from "../components/segmented.tsx";
import { StatusChip } from "../components/status-chip.tsx";
import { navigate } from "../navigation/router.tsx";
import { dependencies, sourceFor, tradingObjects } from "./context-trading.ts";
import { useDemoChat } from "./marketplace-chat.ts";
import { SAMPLE_APPS } from "../../../stories/sample.ts";
import { access, entries, manages, type Demo } from "./marketplace-ownership.ts";
import { checklistText } from "./marketplace-collection.tsx";
import type { Entry, Role } from "./marketplace-catalog.ts";
import {
  blank,
  changed,
  date,
  exampleBook,
  log,
  stateOf,
  templates,
  type Note,
  type Notebook,
} from "./context-sample.ts";
import {
  leadOf,
  leadTitle,
  ReviewSuggestion,
  WeeklyReport,
  WorkingNote,
} from "./context-personal.tsx";
import { Editor, Pick, type Target } from "./context-editor.tsx";

const link =
  "inline-flex items-center gap-1.5 rounded-md text-left font-medium text-info hover:underline";
const sub = "text-xs leading-5 text-fg-2";
const tones: Record<string, string> = {
  Verified: "bg-good-bg text-good",
  Stale: "bg-warning-bg text-warning",
  Disputed: "bg-bad-bg text-bad",
  Suggested: "bg-info-bg text-info",
};
function Badge({ state }: { state: string }) {
  return <StatusChip tone={tones[state] ?? "bg-sunken text-fg-2"}>{state}</StatusChip>;
}
export function openContext(home = "all", tab = "notes"): void {
  const url = new URL(window.location.href);
  url.searchParams.set("context", home);
  url.searchParams.set("section", tab);
  navigate(url.href);
  window.scrollTo(0, 0);
}
export function ContextLinks({ item, demo }: { item: Entry; demo: Demo }): ReactNode {
  const notes = demo.notebook.notes.filter(
    (note) => note.home === item.id && note.suggested !== true,
  );
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          openContext(item.id);
        }}
      >
        <BookOpen />
        Context · {notes.length}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          openContext(item.id, "references");
        }}
      >
        <Link2 />
        References
      </Button>
    </div>
  );
}
function Targets({ items, follow }: { items: Target[]; follow: (id: string) => void }) {
  if (!items.length) {
    return <p className={sub}>None yet.</p>;
  }
  return (
    <div className="divide-y divide-line-faint">
      {items.map((item) => (
        <button
          type="button"
          className="flex w-full items-center gap-2 rounded-md py-2 text-left hover:bg-hover"
          key={item.id}
          onClick={() => {
            follow(item.id);
          }}
        >
          <span className="min-w-0 flex-1 wrap-anywhere">{item.title}</span>
          <span className={sub}>{item.kind}</span>
          <ChevronRight className="size-4 text-fg-3" />
        </button>
      ))}
    </div>
  );
}
const apps = SAMPLE_APPS.filter((app) => app.visibility !== "restricted").map((app) => ({
  id: `app:${app.id}`,
  title: app.title,
  kind: "App" as const,
  description: app.description ?? "",
  by: app.owner === "maya@acme.com" ? "You" : "Acme",
  needs: app.id === "returns" ? ["Orders"] : [],
}));
type Subject = Entry | (typeof apps)[number] | (typeof tradingObjects)[number];
function uses(from: Subject, to: Subject) {
  return (
    dependencies[from.id]?.includes(to.id) === true ||
    ("steps" in from && from.steps.some(([id]) => id === to.id)) ||
    ("sources" in to &&
      "needs" in from &&
      to.sources.some(([name]) => from.needs?.includes(name) === true))
  );
}
function Relations({
  target,
  items,
  notes,
  follow,
}: {
  target: Subject;
  items: Subject[];
  notes: Note[];
  follow: (id: string) => void;
}) {
  const incoming = items.filter((item) => uses(item, target));
  const outgoing = items.filter((item) => uses(target, item));
  const linked = notes.filter((note) => note.links.includes(target.id)).map(asTarget);
  return (
    <section className="grid gap-6 rounded-card bg-card p-6 shadow-card @3xl:grid-cols-2">
      <div>
        <h2 className="mb-1 text-base font-semibold">Used by</h2>
        <Targets items={incoming} follow={follow} />
        <h2 className="mt-6 mb-1 text-base font-semibold">Depends on</h2>
        <Targets items={outgoing} follow={follow} />
      </div>
      <div>
        <h2 className="mb-1 text-base font-semibold">Mentioned in</h2>
        <p className={sub}>These notes link here. They don’t depend on this item to run.</p>
        <Targets items={linked} follow={follow} />
      </div>
    </section>
  );
}
function asTarget(note: Note): Target {
  return { id: note.id, title: note.title, kind: note.personal ? "Private note" : note.type };
}
function Reader({
  note,
  book,
  targets,
  notes,
  edit,
  save,
  remove,
  follow,
  canEdit,
  reviewSuggestion,
}: {
  note: Note;
  book: Notebook;
  targets: Target[];
  notes: Note[];
  edit: () => void;
  save: (next: Note) => void;
  remove: () => void;
  follow: (id: string) => void;
  canEdit: boolean;
  reviewSuggestion: ReactNode;
}) {
  const [mode, setMode] = useState<"verify" | "delete" | "dispute" | null>(null);
  const [evidence, write] = useState("");
  const state = stateOf(note, book);
  const ask = useDemoChat();
  const home = targets.find((target) => target.id === note.home);
  const incoming = notes.filter((other) => other.links.includes(note.id)).map(asTarget);
  const outgoing = targets.filter((target) => note.links.includes(target.id));
  const revision = book.changes[note.home] ?? 0;
  function confirm() {
    const { dispute: _old, ...base } = note;
    const next =
      mode === "dispute"
        ? { ...base, dispute: evidence.trim() }
        : { ...base, check: { evidence: evidence.trim(), day: book.day, revision } };
    save(log(next, book, `${mode === "dispute" ? "Disputed" : "Verified"}: ${evidence.trim()}`));
    setMode(null);
    write("");
  }
  function cancel() {
    setMode(null);
    write("");
  }
  const warning = changed(note, book)
    ? `${home?.title ?? "Object"} changed after verification.`
    : "Verification expired.";
  const boxed = state !== "Verified" || mode === "verify" || mode === "dispute";
  return (
    <article className="grid max-w-[68ch] min-w-0 content-start gap-5 wrap-anywhere">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-fg-2">
            {home ? (
              <button
                type="button"
                className={link}
                onClick={() => {
                  follow(home.id);
                }}
              >
                {home.title}
              </button>
            ) : note.personal ? (
              <span className="inline-flex items-center gap-1">
                <Lock className="size-3" />
                Only you
              </span>
            ) : (
              "Acme"
            )}{" "}
            · {note.type} · {note.always ? "Always include" : "Reference"}
          </div>
          <h2 className="mt-1 text-xl font-semibold tracking-tight">{note.title}</h2>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {canEdit && (
            <Button variant="secondary" size="sm" onClick={edit}>
              Edit
            </Button>
          )}
          {state !== "Suggested" && (
            <MoreMenu label="More note actions">
              {canEdit && state !== "Disputed" && (
                <DropdownMenuItem
                  className={MENU_ITEM}
                  onSelect={() => {
                    setMode("dispute");
                  }}
                >
                  <Flag />
                  Flag a conflict
                </DropdownMenuItem>
              )}
              <DropdownMenuItem asChild className={MENU_ITEM}>
                <a
                  download={`${note.title}.md`}
                  href={`data:text/markdown;charset=utf-8,${encodeURIComponent(note.body)}`}
                >
                  <Download />
                  Download Markdown
                </a>
              </DropdownMenuItem>
              {canEdit && (
                <DropdownMenuItem
                  className={MENU_ITEM}
                  variant="destructive"
                  onSelect={() => {
                    setMode("delete");
                  }}
                >
                  <Trash2 />
                  Delete note
                </DropdownMenuItem>
              )}
            </MoreMenu>
          )}
        </div>
      </div>
      {mode === "delete" && (
        <div className="grid gap-3 rounded-control bg-bad-bg p-4">
          <p>Delete this note and remove links to it? Other notes stay intact.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="destructive" onClick={remove}>
              Confirm deletion
            </Button>
            <Button size="sm" variant="ghost" onClick={cancel}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      <div
        className={cn(
          boxed && "rounded-control p-4",
          state === "Stale"
            ? "bg-warning-bg"
            : state === "Disputed"
              ? "bg-bad-bg"
              : state === "Suggested"
                ? "bg-info-bg"
                : boxed && "bg-background",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={cn("flex items-center gap-2", boxed ? "font-semibold" : "font-medium")}>
            {state === "Stale" || state === "Disputed" ? (
              <AlertTriangle className="size-4" />
            ) : state === "Verified" ? (
              <Check className="size-4 text-good" />
            ) : null}
            {state === "Stale"
              ? warning
              : state === "Suggested"
                ? "Dipper suggests remembering this"
                : state}
          </span>
          {canEdit && !mode && state !== "Suggested" && (
            <Button
              size="sm"
              variant="ghost"
              className="text-info"
              onClick={() => {
                setMode("verify");
              }}
            >
              {state === "Verified" ? "Verify again" : "Verify"}
            </Button>
          )}
        </div>
        {state === "Suggested" ? (
          <>
            <p className="mt-2 leading-6">
              You asked for this comparison in two trading reviews. Only you can approve it. Dipper
              won’t use it until then.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                size="sm"
                onClick={() => {
                  save(log({ ...note, suggested: false }, book, "Approved for personal use."));
                }}
              >
                Approve
              </Button>
              <Button size="sm" variant="ghost" onClick={remove}>
                Dismiss
              </Button>
              {reviewSuggestion}
            </div>
          </>
        ) : (
          <>
            {note.dispute !== undefined && <p className="mt-2 leading-6">{note.dispute}</p>}
            <p className={cn("mt-1 text-xs leading-5", !boxed && "text-fg-2")}>
              {note.check
                ? `Checked ${date(note.check.day)} · ${state === "Verified" ? `Valid until ${date(note.check.day + note.days)}` : `${String(note.days)}-day review`}`
                : `Requires evidence · ${String(note.days)}-day review`}
              {note.onChange && home ? ` or until ${home.title} changes` : ""}
              {note.check ? ` · ${note.check.evidence}` : ""}
            </p>
            {(mode === "verify" || mode === "dispute") && (
              <div className="mt-3">
                <label className="grid gap-2 font-medium">
                  {mode === "verify" ? "Evidence" : "What conflicts with this note?"}
                  <textarea
                    className="rounded-chip bg-card p-3 font-normal"
                    value={evidence}
                    onChange={(e) => {
                      write(e.target.value);
                    }}
                    placeholder="What did you check, and what did you find?"
                  />
                </label>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" disabled={evidence.trim() === ""} onClick={confirm}>
                    {mode === "verify" ? "Confirm verification" : "Mark disputed"}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={cancel}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
      <div>
        <MarkdownText text={note.body} />
      </div>
      {state !== "Suggested" && (
        <Button
          size="sm"
          variant="secondary"
          className="justify-self-start"
          onClick={() => {
            ask({
              title: note.title,
              prompt: `What should I know about @${note.title}?`,
              reply: `Context used: ${note.title} · ${state}\n\n${state === "Verified" ? note.body : "This note needs review before I rely on it. Check the evidence and confirm whether it still applies."}`,
            });
          }}
        >
          <MessageCircle />
          Ask Dipper
        </Button>
      )}
      {(outgoing.length > 0 || incoming.length > 0) && (
        <section className="border-t border-border pt-4">
          {outgoing.length > 0 && (
            <>
              <h3 className="font-semibold">Links</h3>
              <Targets items={outgoing} follow={follow} />
            </>
          )}
          {incoming.length > 0 && (
            <>
              <h3 className={cn("font-semibold", outgoing.length > 0 && "mt-4")}>Referenced by</h3>
              <Targets items={incoming} follow={follow} />
            </>
          )}
        </section>
      )}
      <details className={sub}>
        <summary className="cursor-pointer">
          By {note.author} · Updated {date(note.updated)} · History
        </summary>
        {note.history.map((event, i) => (
          <p key={`${String(i)}-${event}`} className="mt-2">
            {event}
          </p>
        ))}
        <p className="mt-2">
          {date(note.created)} · Created by {note.author}
        </p>
      </details>
    </article>
  );
}

const scopes = [
  { value: "All notes", label: "All" },
  { value: "Personal", label: "Personal" },
  { value: "Shared", label: "Shared" },
];
const health = ["Needs review", "Stale", "Disputed", "Unverified", "Suggested"];
const statuses = ["Any status", "Verified", ...health];
export function ContextLibrary({
  demo,
  update,
  role,
  open,
  home,
  section,
  latest,
  close,
}: {
  demo: Demo;
  update: (patch: Partial<Demo>) => void;
  role: Role;
  open: (item: Entry) => void;
  home: string;
  section: string;
  latest: () => Notebook;
  close: () => void;
}): ReactNode {
  const book = demo.notebook;
  const items: Subject[] = [...entries(demo), ...apps, ...tradingObjects];
  const object = items.find((item) => item.id === home);
  const review = home === "health";
  const [scope, choose] = useState(section === "personal" ? "Personal" : "All notes");
  const [status, setStatus] = useState(review ? "Needs review" : "Any status");
  const [type, setType] = useState("All types");
  const [query, search] = useState("");
  const [active, select] = useState(section);
  function writable(subject: Subject | undefined) {
    if (!subject) {
      return role !== "Editor";
    }
    return !("example" in subject)
      ? role !== "Editor" || subject.by === "You"
      : manages(subject, demo, role);
  }
  const canShare = writable(object);
  const [editing, edit] = useState<Note | undefined>(() =>
    section === "new" && object
      ? { ...blank(object.id, book.day), personal: !canShare }
      : undefined,
  );
  const notes = book.notes;
  const [sharedOnly, limit] = useState(false);

  const targets = [...items, ...notes.filter((note) => note.suggested !== true).map(asTarget)];
  const sharedItems = items.filter(
    (item) => !("example" in item) || access(item, demo).includes("Acme"),
  );
  function sharedNote(note: Note) {
    return (
      !note.personal && (note.home === "" || sharedItems.some((item) => item.id === note.home))
    );
  }
  const available = notes.filter((note) => !object || note.home === object.id);
  function matches(note: Note, group: string) {
    if (group === "All notes" || group === "Any status") {
      return true;
    }
    if (group === "Shared") {
      return !note.personal;
    }
    if (group === "Personal") {
      return note.personal;
    }
    if (group === "Needs review") {
      return stateOf(note, book) !== "Verified";
    }
    return stateOf(note, book) === group;
  }
  const list = available.filter(
    (note) =>
      matches(note, scope) &&
      matches(note, status) &&
      (type === "All types" || note.type === type) &&
      [note.title, note.body, note.author, items.find((item) => item.id === note.home)?.title]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const selected = list.find((note) => note.id === active) ?? list[0];
  // The working note sits in the Personal list while no filter rules it out.
  const lead =
    scope === "Personal" && !object && status === "Any status" && type === "All types"
      ? leadOf(book)
      : null;
  const showLead =
    lead !== null && `${leadTitle} ${lead}`.toLowerCase().includes(query.trim().toLowerCase());
  const leadOpen = showLead && active === "lead";
  const reading = Boolean(editing) || leadOpen || list.some((note) => note.id === active);
  const detail = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = detail.current;
    if (reading && panel && panel.getBoundingClientRect().top < 60) {
      panel.scrollIntoView({ block: "start" });
    }
  }, [active, reading]);
  const parent = items.find((item) => item.id === selected?.home);
  const canEdit = selected?.personal === true || writable(parent);
  function commit(patch: Partial<Notebook>) {
    update({ notebook: { ...book, ...patch } });
  }
  function clear() {
    choose("All notes");
    setStatus(review ? "Needs review" : "Any status");
    setType("All types");
    search("");
    select("");
    edit(undefined);
  }
  function save(next: Note) {
    const personal = next.personal && next.home !== "";
    const record = personal
      ? { ...next, home: "", links: [...new Set([next.home, ...next.links])], onChange: false }
      : next;
    commit({ notes: [record, ...notes.filter((other) => other.id !== record.id)] });
    clear();
    if (scope === "Personal" && record.personal) {
      choose("Personal");
    }
    select(next.id);
    if (personal && object) {
      openContext("all", next.id);
    }
  }
  function remove() {
    if (!selected) {
      return;
    }
    commit({
      notes: notes
        .filter((other) => other !== selected)
        .map((note) => ({ ...note, links: note.links.filter((id) => id !== selected.id) })),
    });
    select("");
  }
  function follow(id: string) {
    if (items.some((item) => item.id === id)) {
      openContext(id);
      return;
    }
    openContext("all", id);
  }
  const area = object?.title ?? (review ? "Context health" : "Context");
  const count = (name: string) => available.filter((note) => matches(note, name)).length;
  const tab = section === "overview" || section === "references" ? section : "notes";
  const title = object ? object.title : area;
  function saveBook(notebook: Notebook) {
    update({ notebook });
  }
  return (
    <main className="mx-auto w-full max-w-[1440px] px-5 pt-6 pb-28 text-sm sm:px-8">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <button type="button" className={cn(link, "text-fg-2")} onClick={close}>
          <ArrowLeft className="size-4" />
          Back to Discover
        </button>
        <div className="flex flex-wrap items-center gap-2">
          {(!object || sourceFor(object.id)) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                openContext("trading", object?.id ?? "chart");
              }}
            >
              Weekly trading app <ArrowRight />
            </Button>
          )}
          {(object !== undefined || review) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                openContext();
              }}
            >
              <BookOpen />
              All context
            </Button>
          )}
          {!review && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                openContext("health");
              }}
            >
              <Activity />
              Context health · {notes.filter((note) => stateOf(note, book) !== "Verified").length}
            </Button>
          )}
        </div>
      </div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] font-bold tracking-tight">{title}</h1>
        {object ? (
          <Segmented
            label="Object view"
            look="view"
            value={tab}
            choices={[
              { value: "overview", label: "Overview" },
              { value: "notes", label: "Context" },
              { value: "references", label: "References" },
            ]}
            onChange={(next) => {
              openContext(object.id, next);
            }}
          />
        ) : (
          !review &&
          !editing && (
            <Button
              onClick={() => {
                edit(blank("", book.day));
              }}
            >
              <Plus />
              New note
            </Button>
          )
        )}
      </div>
      {object && (
        <section className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <p className="leading-6">{object.description}</p>
            <p className={cn(sub, "mt-1")}>
              {object.kind} · {object.by} · {count("Verified")} of {available.length} notes verified
              · From its definition and notes
            </p>
            {"steps" in object && (
              <details className="mt-2">
                <summary className="cursor-pointer text-info">
                  Definition of done · live checklist
                </summary>
                <div className="mt-3">
                  <MarkdownText text={checklistText(object, demo)} />
                </div>
              </details>
            )}
          </div>
          {tab === "notes" && !editing && (
            <Button
              onClick={() => {
                edit({
                  ...blank(object.id, book.day),
                  personal: !canShare,
                });
              }}
            >
              <Plus />
              New note
            </Button>
          )}
        </section>
      )}
      {review && (
        <p className="mb-6 text-fg-2">
          Review evidence before relying on a note. Approving a suggestion doesn’t verify it.
        </p>
      )}
      {object && tab === "overview" ? (
        <section className="grid gap-8 rounded-card bg-card p-6 shadow-card @3xl:grid-cols-2">
          <div>
            <h2 className="mb-2 text-base font-semibold">
              {object.kind === "Collections" ? "What’s included" : "Data and dependencies"}
            </h2>
            {"sources" in object && !object.needs ? null : (
              <Targets items={items.filter((other) => uses(object, other))} follow={follow} />
            )}
            {"example" in object && (
              <>
                {object.sources?.map(([name, description]) => (
                  <p className="py-1.5" key={name}>
                    {name} · {description}
                  </p>
                ))}
                <Button
                  size="sm"
                  variant="secondary"
                  className="mt-4"
                  onClick={() => {
                    open(object);
                  }}
                >
                  Open in Discover <ArrowRight />
                </Button>
              </>
            )}
          </div>
          <div>
            <h2 className="text-base font-semibold">Decisions and assumptions</h2>
            {available.length === 0 && <p className={sub}>No notes yet.</p>}
            {available.map((note) => (
              <button
                type="button"
                key={note.id}
                className="grid w-full gap-1 border-b border-border py-3 text-left hover:bg-hover"
                onClick={() => {
                  openContext(object.id, note.id);
                }}
              >
                <span className="flex items-center justify-between gap-2 font-medium">
                  {note.title}
                  <Badge state={stateOf(note, book)} />
                </span>
                <span className={sub}>
                  {stateOf(note, book) === "Verified"
                    ? note.body.split("\n")[0]
                    : "Check this note before relying on it."}
                </span>
              </button>
            ))}
            <p className={cn(sub, "mt-4")}>
              From the current definition and linked evidence · No model used
            </p>
          </div>
        </section>
      ) : object && section === "references" ? (
        <div className="space-y-3">
          <label className="flex items-center gap-2 text-fg-2">
            <input
              type="checkbox"
              checked={sharedOnly}
              onChange={() => {
                limit(!sharedOnly);
              }}
            />
            Preview shared references only
          </label>
          <Relations
            target={object}
            items={items}
            notes={notes.filter(
              (note) => note.suggested !== true && (!sharedOnly || sharedNote(note)),
            )}
            follow={follow}
          />
        </div>
      ) : (
        <div className="grid min-w-0 gap-4">
          <div className={cn("flex flex-wrap items-center gap-2", reading && "@max-3xl:hidden")}>
            {!object && !review && (
              <Segmented
                label="Whose notes"
                look="view"
                value={scope}
                choices={scopes}
                onChange={(next) => {
                  choose(next);
                  select("");
                  edit(undefined);
                }}
              />
            )}
            <Pick
              label="Filter status"
              value={status}
              options={review ? health : statuses}
              choose={(next) => {
                setStatus(next);
                select("");
              }}
            />
            <Pick
              label="Filter type"
              value={type}
              options={["All types", ...Object.keys(templates)]}
              choose={(next) => {
                setType(next);
                select("");
              }}
            />
            <SearchBox
              label="Search context"
              size="medium"
              className="w-full @3xl:ml-auto @3xl:w-72"
              words={query}
              onWords={(value) => {
                search(value);
                select("");
              }}
            />
          </div>
          <div className="grid min-w-0 items-start gap-5 @3xl:grid-cols-[minmax(260px,400px)_minmax(0,1fr)]">
            <section className={cn("grid min-w-0 gap-3", reading && "@max-3xl:hidden")}>
              <div className="divide-y divide-border overflow-clip rounded-card bg-card shadow-card">
                {list.map((note) => (
                  <button
                    type="button"
                    key={note.id}
                    className="grid w-full gap-2 p-4 text-left hover:bg-hover aria-pressed:bg-selected"
                    aria-pressed={!editing && !leadOpen && selected?.id === note.id}
                    onClick={() => {
                      select(note.id);
                      edit(undefined);
                    }}
                  >
                    <span className="flex items-center justify-between gap-3">
                      <span className="font-semibold wrap-anywhere">{note.title}</span>
                      {stateOf(note, book) !== "Verified" && <Badge state={stateOf(note, book)} />}
                    </span>
                    <span className={cn(sub, "flex items-center gap-1")}>
                      {note.personal && <Lock className="size-3" />}
                      {note.personal
                        ? "Only you"
                        : (items.find((item) => item.id === note.home)?.title ?? "Acme")}{" "}
                      · {note.type}
                    </span>
                  </button>
                ))}
                {showLead && (
                  <button
                    type="button"
                    className="grid w-full gap-2 p-4 text-left hover:bg-hover aria-pressed:bg-selected"
                    aria-pressed={!editing && leadOpen}
                    onClick={() => {
                      select("lead");
                      edit(undefined);
                    }}
                  >
                    <span className="flex items-center justify-between gap-3">
                      <span className="font-semibold wrap-anywhere">{leadTitle}</span>
                      <StatusChip tone="bg-sunken text-fg-2">Working note</StatusChip>
                    </span>
                    <span className={cn(sub, "flex items-center gap-1")}>
                      <Clock className="size-3" />
                      {book.day >= 14 ? "Expired" : `Expires ${date(14)}`}
                    </span>
                  </button>
                )}
                {list.length === 0 && !showLead && (
                  <p className="p-5 text-fg-2">
                    No matching notes.{" "}
                    <button type="button" className={link} onClick={clear}>
                      Clear filters
                    </button>
                  </p>
                )}
              </div>
            </section>
            <div
              ref={detail}
              className={cn(
                "min-w-0 scroll-mt-20 rounded-card bg-card p-5 shadow-card sm:p-6 @3xl:sticky @3xl:top-20",
                !reading && "@max-3xl:hidden",
              )}
            >
              {!editing && (
                <button
                  type="button"
                  className={cn(link, "mb-4 @3xl:hidden")}
                  onClick={() => {
                    select("");
                  }}
                >
                  <ArrowLeft className="size-4" />
                  Note list
                </button>
              )}
              {editing ? (
                <Editor
                  key={editing.id}
                  note={editing}
                  book={book}
                  targets={targets}
                  canShare={canShare}
                  save={save}
                  cancel={() => {
                    edit(undefined);
                  }}
                />
              ) : leadOpen ? (
                <WorkingNote book={book} latest={latest} save={saveBook} follow={follow} />
              ) : selected ? (
                <Reader
                  key={selected.id}
                  note={selected}
                  book={book}
                  targets={targets}
                  notes={notes.filter((note) => note.suggested !== true)}
                  edit={() => {
                    edit(selected);
                  }}
                  save={save}
                  remove={remove}
                  follow={follow}
                  canEdit={canEdit}
                  reviewSuggestion={
                    <ReviewSuggestion latest={latest} save={saveBook} note={selected} />
                  }
                />
              ) : (
                <div className="grid justify-items-start gap-3">
                  <FileText className="size-6 text-fg-2" />
                  <h2 className="font-semibold">
                    {review ? "Nothing to review here" : "No note selected"}
                  </h2>
                  <p className={sub}>Try another filter or look in the full library.</p>
                  <button
                    type="button"
                    className={link}
                    onClick={() => {
                      openContext();
                    }}
                  >
                    All context
                    <ArrowRight className="size-4" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      <aside
        aria-label="Context simulation"
        className={cn(
          "mx-auto mt-5 flex w-fit max-w-[96%] flex-wrap items-center justify-center gap-2 rounded-control bg-primary px-3 py-1.5 text-xs text-primary-foreground shadow-pop",
          editing && "hidden",
        )}
      >
        Demo · {date(book.day)}{" "}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            commit({ day: book.day + (scope === "Personal" ? 14 : 30), lead: null });
          }}
        >
          {scope === "Personal" ? "+14 days" : "+30 days"}
        </Button>
        {scope === "Personal" && !object && <WeeklyReport book={book} latest={latest} />}
        {tab === "notes" && !editing && parent && selected?.onChange === true && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              commit({
                changes: { ...book.changes, [parent.id]: (book.changes[parent.id] ?? 0) + 1 },
              });
            }}
          >
            Change {parent.title}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Reset context demo"
          title="Reset context demo"
          onClick={() => {
            if (
              window.confirm(
                "Reset all sample context notes and review history? Discover setups stay unchanged.",
              )
            ) {
              update({ notebook: exampleBook });
              clear();
            }
          }}
        >
          <RotateCcw />
        </Button>
      </aside>
    </main>
  );
}
