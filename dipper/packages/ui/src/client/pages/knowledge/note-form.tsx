import { useId, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Label } from "../../../vendor/shadcn/label.tsx";
import { TextArea } from "../../components/text-area.tsx";
import { useAction } from "../../data/action.ts";
import type { NoteWords } from "../../knowledge-api.ts";
import { Problem } from "../../states/problem.tsx";
import { NamesField } from "./names-field.tsx";

interface FormProps {
  readonly save: string;
  /** Whether there is something new and complete to save. */
  readonly ready: boolean;
  readonly children: ReactNode;
  readonly onSave: () => Promise<unknown>;
  readonly onCancel: () => void;
}

function Form({ save, ready, children, onSave, onCancel }: FormProps): ReactNode {
  const { busy, problem, run } = useAction({ again: true });
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) {
          run(onSave);
        }
      }}
    >
      {children}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy || !ready}>
          {save}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <Problem text={problem} />
    </form>
  );
}

const NO_WORDS: NoteWords = { title: "", text: "", topics: [], aliases: [] };

const same = (one: NoteWords, other: NoteWords): boolean =>
  JSON.stringify([one.title, one.text, one.topics, one.aliases]) ===
  JSON.stringify([other.title, other.text, other.topics, other.aliases]);

interface NoteFormProps extends Pick<FormProps, "save" | "onCancel"> {
  readonly label: string;
  readonly placeholder?: string;
  readonly starts?: NoteWords;
  /** What stands under the title, such as why it needs another look. */
  readonly titleHint?: string | undefined;
  readonly topics?: readonly string[];
  /** What stands under the fields, such as who will read it. */
  readonly children?: ReactNode;
  /** Choices beside the words: whether they are complete, and whether they differ from before. */
  readonly choices?: { readonly ready: boolean; readonly changed: boolean };
  readonly onSave: (words: NoteWords) => Promise<unknown>;
}

function TitleField({
  title,
  hint,
  onChange,
}: {
  readonly title: string;
  readonly hint: string | undefined;
  readonly onChange: (title: string) => void;
}): ReactNode {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>Title</Label>
      <Input
        autoFocus
        id={id}
        maxLength={240}
        aria-describedby={hint === undefined ? undefined : `${id}-hint`}
        value={title}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {hint === undefined ? null : (
        <p id={`${id}-hint`} className="text-caption text-fg-3">
          {hint}
        </p>
      )}
    </div>
  );
}

/** What helps people find the note: what it belongs with, and what else it is called. */
function FindFields({
  words,
  topics,
  onChange,
}: {
  readonly words: NoteWords;
  readonly topics: readonly string[];
  readonly onChange: (part: Partial<NoteWords>) => void;
}): ReactNode {
  return (
    <div className="flex flex-wrap gap-3">
      <NamesField
        label="Topics"
        hint="Add a topic, then press Enter"
        names={words.topics}
        known={topics}
        onChange={(names) => {
          onChange({ topics: names });
        }}
      />
      <NamesField
        label="Also called"
        hint="Add another name, then press Enter"
        names={words.aliases}
        onChange={(names) => {
          onChange({ aliases: names });
        }}
      />
    </div>
  );
}

/** A note's title, words, topics and other names, for a new one or to put one right. */
export function NoteForm({
  label,
  placeholder,
  starts = NO_WORDS,
  titleHint,
  topics = [],
  children,
  choices = { ready: true, changed: false },
  onSave,
  ...props
}: NoteFormProps): ReactNode {
  const id = useId();
  const [words, setWords] = useState(starts);
  const change = (part: Partial<NoteWords>): void => {
    setWords((held) => ({ ...held, ...part }));
  };
  const sent = { ...words, title: words.title.trim(), text: words.text.trim() };
  return (
    <Form
      {...props}
      ready={
        sent.title !== "" &&
        sent.text !== "" &&
        choices.ready &&
        (choices.changed || !same(sent, starts))
      }
      onSave={async () => onSave(sent)}
    >
      <TitleField
        title={words.title}
        hint={titleHint}
        onChange={(title) => {
          change({ title });
        }}
      />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={id}>{label}</Label>
        <TextArea
          id={id}
          placeholder={placeholder}
          className="min-h-24"
          value={words.text}
          onChange={(event) => {
            change({ text: event.target.value });
          }}
        />
      </div>
      <FindFields {...{ words, topics }} onChange={change} />
      {children}
    </Form>
  );
}
