import {
  noteTypes,
  type NoteObject,
  type NoteInput,
  type NoteView,
  type SaveNote,
} from "@dipper/core/browser";
import { Paperclip } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useAction } from "../../data/action.ts";
import { MarkdownText } from "../../components/markdown.tsx";
import { Problem } from "../../states/problem.tsx";
import { field, select, ReviewDays } from "./controls.tsx";

interface EditorProps {
  review?: boolean;
  homes?: NoteObject[];
  canShare: boolean;
  note?: NoteView;
  initial?: NoteInput;
  onSave: (draft: SaveNote) => Promise<void>;
  cancel: () => void;
}
type Patch = (fields: Partial<NoteInput>) => void;
export function blankNote(): NoteInput {
  return {
    title: "",
    body: "",
    home: "personal",
    type: "Note",
    inclusion: "Reference",
    days: 90,
    onChange: false,
  };
}
export function noteFields({
  title,
  body,
  home,
  type,
  inclusion,
  days,
  onChange,
}: NoteInput): NoteInput {
  return { title, body, home, type, inclusion, days, onChange };
}

function MarkdownField({ draft, patch }: { draft: NoteInput; patch: Patch }) {
  const [preview, show] = useState(false);
  const action = useAction({ again: true });
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <span className="mr-auto font-medium">Markdown</span>
        {draft.body === "" && (
          <label className="inline-flex cursor-pointer items-center gap-1 text-xs text-info focus-within:ring-2">
            <Paperclip className="size-4" />
            Import Markdown
            <input
              type="file"
              accept=".md,.markdown,text/markdown,text/plain"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file !== undefined) {
                  action.run(async () => {
                    const body = await file.text();
                    patch({
                      body,
                      title: draft.title || file.name.replace(/\.(md|markdown)$/iu, ""),
                    });
                  });
                }
              }}
            />
          </label>
        )}
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => {
            show(!preview);
          }}
        >
          {preview ? "Write" : "Preview"}
        </Button>
      </div>
      <Problem text={action.problem} />
      {preview ? (
        <MarkdownText text={draft.body} />
      ) : (
        <textarea
          aria-label="Markdown"
          required
          maxLength={100000}
          value={draft.body}
          className={`${field} min-h-40 leading-6`}
          onChange={(e) => {
            patch({ body: e.target.value });
          }}
        />
      )}
    </div>
  );
}

interface SettingsProps {
  review?: boolean;
  draft: NoteInput;
  patch: Patch;
  canShare: boolean;
  homes: NoteObject[];
  note: NoteView | undefined;
}
function HomePicker({ draft, patch, canShare, homes, note }: SettingsProps) {
  const chosen = homes.find((h) => h.id === draft.home);
  const preserved = note?.preserved === true;
  const global = canShare && draft.type !== "Preference";
  const items = homes.filter((h) => h.canEdit && draft.type !== "Preference");
  const names = new Map(homes.map((h) => [h.id, h.title]));
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <TypePicker draft={draft} patch={patch} />
        <label className="flex min-w-0 items-center gap-2">
          Home
          <select
            aria-label="Home"
            disabled={preserved}
            className={`${select} min-w-0 max-w-80`}
            value={draft.home}
            onChange={(e) => {
              patch({ home: e.target.value, onChange: false });
            }}
          >
            <option value="personal">Personal · Only you</option>
            {preserved ? (
              <option value="standalone">Standalone · {note.audience}</option>
            ) : (
              global && <option value="standalone">Standalone · Workspace</option>
            )}
            {items.map((home) => (
              <option key={home.id} value={home.id}>
                {home.kind} ·{" "}
                {home.parent === undefined ? "" : `${names.get(home.parent) ?? ""} / `}
                {home.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      {chosen && (
        <div className="grid gap-2">
          <p>Visible to {chosen.audience}</p>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.onChange}
              onChange={(e) => {
                patch({ onChange: e.target.checked });
              }}
            />{" "}
            Invalidate on change
          </label>
          <p className="text-xs text-fg-2">
            Even a cosmetic edit to this item will end its verification early.
          </p>
        </div>
      )}
    </>
  );
}
function Settings(props: SettingsProps) {
  const { draft, patch } = props;
  return (
    <>
      {props.review === true ? (
        draft.home !== "personal" &&
        draft.home !== "standalone" && (
          <label>
            <input
              type="checkbox"
              checked={draft.onChange}
              onChange={(e) => {
                patch({ onChange: e.target.checked });
              }}
            />{" "}
            Invalidate on change
          </label>
        )
      ) : (
        <HomePicker {...props} />
      )}
      <label className="flex flex-wrap items-center justify-between gap-2">
        When Dipper reads it
        <select
          className={select}
          value={draft.inclusion}
          onChange={(e) => {
            patch({ inclusion: e.target.value === "Reference" ? "Reference" : "Always include" });
          }}
        >
          <option>Reference</option>
          <option>Always include</option>
        </select>
      </label>
      <ReviewDays
        days={draft.days}
        set={(days) => {
          patch({ days });
        }}
      />
    </>
  );
}

function privateHome(home: string, homes: NoteObject[], note?: NoteView): boolean {
  return (
    home === "personal" ||
    homes.some((h) => h.id === home && h.private === true) ||
    (note?.preserved === true && note.private === true)
  );
}
function titleFor(note: NoteView | undefined): string {
  return note === undefined ? "New note" : "Edit note";
}
export function NoteEditor(props: EditorProps): ReactNode {
  const { canShare, note: loaded, initial, onSave, cancel, homes = [] } = props;
  const [note] = useState(loaded);
  const [draft, update] = useState(() => noteFields(note ?? initial ?? blankNote()));
  const patch: Patch = (fields) => {
    update((current) => ({ ...current, ...fields }));
  };
  const action = useAction();
  const moving = note !== undefined && note.home !== draft.home;
  const personal = privateHome(draft.home, homes, note);
  return (
    <form
      className="grid min-w-0 gap-5 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        action.run(async () =>
          onSave({
            ...draft,
            ...(note === undefined ? {} : { id: note.id, version: note.version }),
            ...(moving ? { confirmMove: true } : {}),
          }),
        );
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-lg font-semibold">
          {props.review === true ? "Edit suggestion" : titleFor(note)}
        </h2>
        <Button type="button" variant="ghost" disabled={action.busy} onClick={cancel}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={action.busy || draft.title.trim() === "" || draft.body.trim() === ""}
        >
          {props.review === true
            ? "Approve edits"
            : personal
              ? "Save privately"
              : "Save shared note"}
        </Button>
      </div>
      <Title draft={draft} patch={patch} />
      <MarkdownField draft={draft} patch={patch} />
      <Settings {...{ draft, patch, canShare, homes, note, review: props.review === true }} />
      {moving && (
        <label className="flex items-center gap-2">
          <input key={draft.home} type="checkbox" required />
          Move this note to the selected home and audience
        </label>
      )}
      <p className="text-xs text-fg-2">
        Saving approves this wording. Verify it separately with evidence.
      </p>
      <Problem text={action.problem} />
    </form>
  );
}

function TypePicker({ draft, patch }: { draft: NoteInput; patch: Patch }) {
  return (
    <label>
      Note type{" "}
      <select
        aria-label="Note type"
        className={select}
        value={draft.type}
        onChange={(e) => {
          const type = noteTypes.find((t) => t === e.target.value);
          if (type !== undefined) {
            patch({
              type,
              ...(type === "Preference" ? { home: "personal", onChange: false } : {}),
            });
          }
        }}
      >
        {noteTypes.map((type) => (
          <option key={type}>{type}</option>
        ))}
      </select>
    </label>
  );
}

function Title({ draft, patch }: { draft: NoteInput; patch: Patch }) {
  return (
    <label className="font-medium">
      Title
      <input
        className={field}
        value={draft.title}
        required
        maxLength={220}
        onChange={(e) => {
          patch({ title: e.target.value });
        }}
      />
    </label>
  );
}
