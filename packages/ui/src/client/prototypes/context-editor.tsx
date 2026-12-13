// Prototype the decisions a writer has to make, not a production Markdown editor.
import {
  Check,
  ChevronDown,
  Paperclip,
  X,
  Eye,
  Signpost,
  BookOpen,
  SlidersHorizontal,
  Bookmark,
  ListOrdered,
  ListChecks,
  StickyNote,
  Shapes,
  Files,
  Lock,
  Users,
  CircleCheck,
  Clock,
  AlertTriangle,
  CircleDashed,
  CircleHelp,
  Lightbulb,
  ClipboardCheck,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { MENU, MENU_ITEM } from "../components/more-menu.tsx";
import { Segmented } from "../components/segmented.tsx";
import { MarkdownText } from "../components/markdown.tsx";
import { SearchBox } from "../components/search-box.tsx";
import { toggle } from "./marketplace-browse.tsx";
import { log, templates, type Note, type Notebook } from "./context-sample.ts";

const symbols: Record<string, LucideIcon> = {
  "All types": Shapes,
  "Any status": CircleDashed,
  Observation: Eye,
  Decision: Signpost,
  Convention: BookOpen,
  Preference: SlidersHorizontal,
  Reference: Bookmark,
  Instruction: ListOrdered,
  Checklist: ListChecks,
  Note: StickyNote,
  "All notes": Files,
  Personal: Lock,
  Shared: Users,
  Verified: CircleCheck,
  Stale: Clock,
  Disputed: AlertTriangle,
  Unverified: CircleHelp,
  Suggested: Lightbulb,
  "Needs review": ClipboardCheck,
};
function ContextIcon({ name }: { name: string }): ReactNode {
  const Icon = symbols[name] ?? StickyNote;
  return <Icon aria-hidden className="size-4 shrink-0" />;
}
const field =
  "mt-1 w-full rounded-control border border-input bg-background px-3 py-2 text-sm font-normal text-foreground focus-visible:outline-ring";
export function Pick({
  label,
  value,
  options,
  choose,
}: {
  label: string;
  value: string;
  options: string[];
  choose: (value: string) => void;
}): ReactNode {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" size="sm" aria-label={`${label}: ${value}`}>
          <ContextIcon name={value} />
          {value}
          <ChevronDown className="size-4 text-fg-2" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className={MENU}>
        {options.map((option) => (
          <DropdownMenuItem
            key={option}
            className={MENU_ITEM}
            onSelect={() => {
              choose(option);
            }}
          >
            <ContextIcon name={option} />
            {option}
            {value === option && <Check className="ml-auto size-4" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
export interface Target {
  id: string;
  title: string;
  kind: string;
}
export function revision(note: Note, draft: Note, book: Notebook): Note {
  const { check: _check, dispute: _dispute, ...next } = draft;
  return log(
    { ...next, id: note.id || crypto.randomUUID(), updated: book.day, title: draft.title.trim() },
    book,
    note.id
      ? `Edited “${note.title}”. Previous text: ${note.body}${note.check ? ` · Previous evidence: ${note.check.evidence}` : ""}`
      : "Created the note.",
  );
}
export function Editor({
  note,
  book,
  targets,
  canShare,
  save,
  cancel,
}: {
  note: Note;
  book: Notebook;
  targets: Target[];
  canShare: boolean;
  save: (next: Note) => void;
  cancel: () => void;
}): ReactNode {
  const [draft, set] = useState(note);
  const [preview, show] = useState(false);
  const [query, search] = useState("");
  const [error, fail] = useState("");
  function patch(changes: Partial<Note>) {
    set((current) => ({ ...current, ...changes }));
  }
  const home = targets.find((target) => target.id === draft.home);
  const choices = targets.filter(
    (target) =>
      target.id !== draft.home &&
      target.id !== draft.id &&
      (draft.personal || target.kind !== "Private note"),
  );
  const linked = choices.filter((target) => draft.links.includes(target.id));
  const options = choices.filter(
    (target) =>
      !draft.links.includes(target.id) && target.title.toLowerCase().includes(query.toLowerCase()),
  );
  function submit() {
    save(revision(note, draft, book));
  }
  async function attach(file: File) {
    if (!file.name.toLowerCase().endsWith(".md") || file.size > 100000) {
      fail("Choose a Markdown file under 100 KB.");
      return;
    }
    try {
      const body = await file.text();
      patch({ title: draft.title || file.name.slice(0, -3), body });
      fail("");
    } catch {
      fail("Could not read the file. Try another .md file.");
    }
  }
  return (
    <section className="grid min-w-0 gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">{note.id ? "Edit note" : "New note"}</h2>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={cancel}>
            Cancel
          </Button>
          <Button
            disabled={
              !draft.title.trim() ||
              !draft.body.trim() ||
              !Number.isInteger(draft.days) ||
              draft.days < 1 ||
              draft.days > 180
            }
            onClick={submit}
          >
            {draft.suggested === true
              ? "Save suggestion"
              : draft.personal
                ? "Save privately"
                : "Save shared note"}
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-fg-2">
        Type{" "}
        <Pick
          label="Note type"
          value={draft.type}
          options={Object.keys(templates).filter(
            (type) => type !== "Preference" || !note.id || note.personal,
          )}
          choose={(type) => {
            const body = Object.entries(templates).find(([key]) => key === type)?.[1] ?? "";
            const auto = draft.body === "" || Object.values(templates).includes(draft.body);
            patch({
              type,
              body: auto ? body : draft.body,
              personal: type === "Preference" || draft.personal,
            });
          }}
        />
        <span className="ml-auto">{home ? `On ${home.title}` : "Standalone note"}</span>
      </div>
      <label className="font-medium">
        Title
        <input
          className={field}
          value={draft.title}
          onChange={(e) => {
            patch({ title: e.target.value });
          }}
        />
      </label>
      <div>
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium">Markdown</span>
          <div className="flex items-center gap-2">
            {draft.body.trim() === "" && (
              <label className="flex cursor-pointer items-center gap-1 text-xs text-info focus-within:ring-2">
                <Paperclip className="size-4" />
                Import .md
                <input
                  className="sr-only"
                  type="file"
                  accept=".md"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) {
                      void attach(file);
                    }
                    event.target.value = "";
                  }}
                />
              </label>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                show(!preview);
              }}
            >
              {preview ? "Write" : "Preview"}
            </Button>
          </div>
        </div>
        {error && (
          <p role="alert" className="text-bad">
            {error}
          </p>
        )}
        {preview ? (
          <div className="min-h-36 bg-background p-3 wrap-anywhere">
            <MarkdownText text={draft.body || "No text yet."} />
          </div>
        ) : (
          <textarea
            aria-label="Markdown"
            className={`${field} min-h-36 leading-6`}
            value={draft.body}
            onChange={(e) => {
              patch({ body: e.target.value });
            }}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="font-medium">Who can read this?</strong>
        {!canShare || draft.type === "Preference" || note.id !== "" ? (
          <span>{draft.personal ? "Only you" : home ? "Everyone with access" : "Acme"}</span>
        ) : (
          <Segmented
            look="range"
            label="Audience"
            value={draft.personal ? "private" : "shared"}
            choices={[
              { label: "Only you", value: "private" },
              { label: home ? "Same as object" : "Acme", value: "shared" },
            ]}
            onChange={(next) => {
              patch({
                personal: next === "private",
                links: draft.links.filter(
                  (id) =>
                    next === "private" ||
                    !targets.some((t) => t.id === id && t.kind === "Private note"),
                ),
              });
            }}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="font-medium">In chat</strong>
        <Segmented
          label="In chat"
          look="range"
          value={draft.always ? "always" : "reference"}
          choices={[
            { label: "Reference", value: "reference" },
            { label: "Always include", value: "always" },
          ]}
          onChange={(next) => {
            patch({ always: next === "always" });
          }}
        />
      </div>
      <div className="space-y-2">
        <label className="flex flex-wrap items-center gap-2">
          Verify every{" "}
          <input
            aria-label="Verification days"
            className="w-20 rounded-md border border-input bg-background p-2"
            type="number"
            min={1}
            max={180}
            value={draft.days || ""}
            onChange={(e) => {
              patch({ days: Number(e.target.value) });
            }}
          />{" "}
          days <span className="text-xs text-fg-2">1–180 days</span>
        </label>
        {home && !draft.personal && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.onChange}
              onChange={() => {
                patch({ onChange: !draft.onChange });
              }}
            />
            Also expire when {home.title} changes
          </label>
        )}
      </div>
      <section>
        <h3 className="font-medium">Links</h3>
        <p className="mt-1 mb-3 text-xs text-fg-2">
          Links don’t grant access or include other notes in chat.
        </p>
        {linked.map((target) => (
          <Button
            key={target.id}
            variant="secondary"
            className="mr-2 mb-2"
            size="sm"
            aria-label={`Unlink ${target.title}`}
            onClick={() => {
              patch({ links: toggle(draft.links, target.id) });
            }}
          >
            {target.title} <X className="size-3" />
          </Button>
        ))}
        <SearchBox label="Link a note or object" words={query} onWords={search} />
        {query.trim() !== "" && (
          <div>
            {options.length === 0 && <p className="p-2 text-fg-2">No matching links.</p>}
            {options.slice(0, 6).map((target) => (
              <button
                key={target.id}
                type="button"
                className="flex w-full justify-between gap-2 rounded-lg p-2 text-left hover:bg-hover"
                onClick={() => {
                  patch({ links: toggle(draft.links, target.id) });
                  search("");
                }}
              >
                {target.title}
                <span className="text-xs text-fg-2">{target.kind}</span>
              </button>
            ))}
          </div>
        )}
      </section>
      <p className="text-xs leading-5 text-fg-2">
        {draft.personal && home ? `Saved in Personal with a private link to ${home.title}. ` : ""}
        Saving a note does not verify it. Use sample data only.
      </p>
    </section>
  );
}
