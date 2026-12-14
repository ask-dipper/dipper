import { field, Choice } from "../inputs/fields.tsx";
import {
  noteTypes,
  type NoteObject,
  type NoteInput,
  type NoteView,
  type SaveNote,
} from "@dipper/core/browser";
import { Paperclip } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { useAction } from "../data/action.ts";
import { AnswerMarkdown } from "../chat/messages.tsx";
import { MarkdownText } from "../components/markdown.tsx";
import { Problem } from "../states/problem.tsx";
import { ReviewDays, homeOptions } from "./controls.tsx";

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
function noteFields({ title, body, home, type, inclusion, days, onChange }: NoteInput): NoteInput {
  return { title, body, home, type, inclusion, days, onChange };
}

interface DraftFields {
  draft: NoteInput;
  patch: Patch;
  review: boolean;
}

function MarkdownField({ draft, patch, review }: DraftFields) {
  const Preview = review ? AnswerMarkdown : MarkdownText;
  const [previewing, show] = useState(false);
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
            show(!previewing);
          }}
        >
          {previewing ? "Write" : "Preview"}
        </Button>
      </div>
      <Problem text={action.problem} />
      {previewing ? (
        <Preview text={draft.body} />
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

interface SettingsProps extends DraftFields {
  canShare: boolean;
  homes: NoteObject[];
  note: NoteView | undefined;
}
function HomePicker({ draft, patch, canShare, homes, note }: SettingsProps) {
  const chosen = homes.find((h) => h.id === draft.home);
  const preserved = note?.preserved === true;
  const global = canShare && draft.type !== "Preference";
  const items = homes.filter((h) => h.canEdit && draft.type !== "Preference");
  const standalone =
    preserved || global
      ? [{ value: "standalone", label: `Standalone · ${preserved ? note.audience : "Workspace"}` }]
      : [];
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <TypePicker draft={draft} patch={patch} />
        <label className="flex min-w-0 items-center gap-2">
          Home
          <Choice
            label="Home"
            disabled={preserved}
            className="max-w-80"
            value={draft.home}
            options={[
              { value: "personal", label: "Personal · Only you" },
              ...standalone,
              ...homeOptions(items, homes),
            ]}
            onChange={(home) => {
              patch({ home, onChange: false });
            }}
          />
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
      {props.review ? (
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
        <Choice
          label="When Dipper reads it"
          value={draft.inclusion}
          options={["Reference", "Always include"].map((value) => ({ label: value, value }))}
          onChange={(next) => {
            patch({ inclusion: next === "Reference" ? "Reference" : "Always include" });
          }}
        />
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
  const review = props.review === true;
  const [note] = useState(loaded);
  const [draft, update] = useState(() => noteFields(note ?? initial ?? blankNote()));
  const patch: Patch = (fields) => {
    update((current) => ({ ...current, ...fields }));
  };
  const action = useAction();
  const moving = note !== undefined && note.home !== draft.home;
  const personal = privateHome(draft.home, homes, note);
  const complete = draft.title.trim() !== "" && draft.body.trim() !== "";
  const actions = (
    <>
      <Button type="button" variant="ghost" disabled={action.busy} onClick={cancel}>
        Cancel
      </Button>
      <Button type="submit" disabled={action.busy || !complete}>
        {review ? "Save edits" : personal ? "Save privately" : "Save shared note"}
      </Button>
    </>
  );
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
      {!review && (
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-lg font-semibold">{titleFor(note)}</h2>
          {actions}
        </div>
      )}
      <Title draft={draft} patch={patch} />
      <MarkdownField draft={draft} patch={patch} review={review} />
      <Settings {...{ draft, patch, canShare, homes, note, review }} />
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
      {review && <div className="flex flex-wrap justify-end gap-2">{actions}</div>}
    </form>
  );
}

function TypePicker({ draft, patch }: { draft: NoteInput; patch: Patch }) {
  return (
    <label>
      Note type{" "}
      <Choice
        label="Note type"
        value={draft.type}
        options={noteTypes.map((value) => ({ label: value, value }))}
        onChange={(value) => {
          const type = noteTypes.find((t) => t === value);
          if (type !== undefined) {
            patch({
              type,
              ...(type === "Preference" ? { home: "personal", onChange: false } : {}),
            });
          }
        }}
      />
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
