// The form for a source's key, in the chat's card and on the settings page
// (concept/connectors.md#the-key): its fields, the hosts it goes to, and Save. What a person enters
// stays in this form until it goes to the command that keeps it, and it is never shown again.
import { publicHostField, type KeyForm, type KeySet, type KeyStatus } from "@dipper/core/browser";
import {
  useEffect,
  useId,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Input } from "../../vendor/shadcn/input.tsx";
import { Label } from "../../vendor/shadcn/label.tsx";
import { useAction } from "../data/action.ts";
import { Problem } from "../states/problem.tsx";
import { useKeyValues, type KeyValue } from "./key-values.ts";

export type KeyEntryField = KeyForm["fields"][number];

/** Writes the key from the form's values. */
export type SetKey = (
  source: string,
  values: Readonly<Record<string, string>>,
  confirmed: Pick<KeyForm, "file" | "hosts">,
  connection?: string,
) => Promise<KeySet>;

/** Escape leaves a form that can be left. */
export function onEscape(leave: (() => void) | undefined) {
  return (event: KeyboardEvent): void => {
    if (event.key === "Escape" && leave !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      leave();
    }
  };
}

/** Resolve the destination once for both display and submission. Old cards may have unsafe fields. */
function displayedHosts(form: KeyForm, values: Readonly<Record<string, string>>): string[] {
  return form.hosts.map((host) => {
    const match = /^the (\w[\w ]*) you enter((?:\.[a-zA-Z0-9-]+)*)$/u.exec(host);
    const name = match?.[1]?.replaceAll(" ", "_");
    const field = publicHostField(form.fields, name);
    if (field === undefined) {
      return host;
    }
    const typed = values[field.name]?.trim();
    return typed === undefined || typed === "" ? host : typed + (match?.[2] ?? "");
  });
}

function ChooseKeyFile({
  label,
  onChange,
}: {
  readonly label: string;
  readonly onChange: (value: File) => void;
}): ReactNode {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={picker}
        type="file"
        hidden
        accept=".json,application/json"
        aria-label={`Choose JSON file for ${label}`}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file !== undefined) {
            onChange(file);
          }
        }}
      />
      <Button type="button" variant="outline" onClick={() => picker.current?.click()}>
        Choose file
      </Button>
    </>
  );
}

// A controlled password input mirrors the key into its HTML value attribute.
// Keep it in the live input only, including when a file replaces a pasted key.
function inputProps(field: KeyEntryField, text: string, onChange: (value: string) => void) {
  if (!field.secret) {
    return { type: "text", value: text };
  }
  return {
    type: "password",
    ref: (input: HTMLInputElement | null) => {
      if (input !== null && input.value !== text) {
        input.value = text;
      }
    },
    onPaste: (event: ClipboardEvent<HTMLInputElement>) => {
      if (field.kind === "json") {
        const pasted = event.clipboardData.getData("text/plain");
        // A single-line password field can truncate a formatted JSON paste.
        if (/[\r\n]/u.test(pasted)) {
          event.preventDefault();
          onChange(pasted);
        }
      }
    },
  };
}

/** What a field asks for, and what went wrong with a file chosen for it or with the key in it. */
function FieldNotes({
  id,
  field,
  entry,
}: {
  readonly id: string;
  readonly field: KeyEntryField;
  readonly entry: KeyValue;
}): ReactNode {
  return (
    <div id={id} className="flex flex-col gap-1.5">
      <p className="text-[12px] wrap-anywhere text-fg-3">
        {field.description}
        {field.kind === "json" && field.secret
          ? " Paste the key or select a JSON file from this device."
          : null}
      </p>
      {entry.reading === true ? (
        <p role="status" className="text-xs text-fg-2">
          Reading file…
        </p>
      ) : null}
      <Problem text={entry.problem} />
    </div>
  );
}

/** One field of a key: a password field for a secret, whose text never reaches the page's HTML. */
export function FieldInput({
  field,
  entry = { text: "" },
  autoFocus,
  onChange,
}: {
  readonly field: KeyEntryField;
  readonly entry: KeyValue | undefined;
  readonly autoFocus?: boolean | undefined;
  readonly onChange: (value: string | File) => void;
}): ReactNode {
  const id = useId();
  const common = {
    id,
    "aria-describedby": `${id}-notes`,
    "aria-invalid": entry.problem !== undefined,
    // Leave fields unnamed so a native form submission cannot include keys.
    required: field.required,
    autoComplete: "off",
    spellCheck: false,
    autoFocus,
  } as const;
  const isJson = field.kind === "json";
  const secretJson = isJson && field.secret;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id} className="wrap-anywhere">
        {field.label}
        {field.required ? null : <span className="font-normal text-fg-3"> (optional)</span>}
      </Label>
      {isJson && !field.secret ? (
        <textarea
          {...common}
          value={entry.text}
          rows={4}
          className="w-full min-w-0 rounded border bg-background px-2 py-1.5 font-mono text-[12px]"
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      ) : (
        <div className="flex min-w-0 items-center gap-2">
          <Input
            {...common}
            {...inputProps(field, entry.text, onChange)}
            onChange={(event) => {
              onChange(event.target.value);
            }}
          />
          {secretJson ? <ChooseKeyFile label={field.label} onChange={onChange} /> : null}
        </div>
      )}
      <FieldNotes id={`${id}-notes`} field={field} entry={entry} />
    </div>
  );
}

const keyProblem = (error: unknown): string =>
  error instanceof Error ? error.message : "The key wasn't saved.";

interface SaveKeyProps {
  readonly busy: boolean;
  readonly blocked: boolean;
  readonly onCancel: (() => void) | undefined;
}

function SaveKey({ busy, blocked, onCancel }: SaveKeyProps): ReactNode {
  return (
    <div className="flex gap-2">
      <Button type="submit" size="sm" disabled={busy || blocked}>
        {busy ? "Saving…" : "Save key"}
      </Button>
      {onCancel === undefined ? null : (
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      )}
    </div>
  );
}

/**
 * A form whose fields are off while it saves, which loses the focus. After a refusal its first
 * field takes it, unless the person has gone somewhere else.
 */
function useFocusAgain(problem: string | undefined): RefObject<HTMLFormElement | null> {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const { activeElement, body } = document;
    if (problem !== undefined && (activeElement === null || activeElement === body)) {
      form.current?.querySelector<HTMLElement>("input, textarea")?.focus();
    }
  }, [problem]);
  return form;
}

/** The form itself: its fields, where the key goes, and Save. Calls `saved` once it is set. */
export function KeyEntry({
  form,
  setKey,
  saved,
  onCancel,
}: {
  readonly form: KeyForm;
  readonly setKey: SetKey;
  readonly saved: (key: KeyStatus) => void;
  /** Leaves the form with nothing saved. With it, the first field takes the focus. */
  readonly onCancel?: () => void;
}): ReactNode {
  const { values, entries, change, blocked } = useKeyValues();
  const { busy, problem: error, run } = useAction({ message: keyProblem });
  const entry = useFocusAgain(error);
  const confirmed = { file: form.file, hosts: displayedHosts(form, values) };
  const submit = (event: SyntheticEvent): void => {
    event.preventDefault();
    if (blocked) {
      return;
    }
    run(async () => {
      const set =
        form.connection === undefined
          ? await setKey(form.source, values, confirmed)
          : await setKey(form.source, values, confirmed, form.connection);
      saved(set.key);
    });
  };
  return (
    <form
      ref={entry}
      className="flex min-w-0 flex-col gap-3"
      onSubmit={submit}
      onKeyDown={onEscape(busy ? undefined : onCancel)}
    >
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
        {form.fields.map((field, index) => (
          <FieldInput
            key={field.name}
            field={field}
            entry={entries[field.name]}
            autoFocus={onCancel !== undefined && index === 0}
            onChange={(value) => {
              change(field.name, value);
            }}
          />
        ))}
      </fieldset>
      <p className="rounded bg-sunken px-3 py-2 text-[12.5px] text-pretty wrap-anywhere">
        It goes only to {confirmed.hosts.join(", ")}. Dipper encrypts the key for Pipelines. It
        stays out of chat.
      </p>
      <Problem text={error} className="text-[13px] text-destructive" />
      <SaveKey busy={busy} blocked={blocked} onCancel={onCancel} />
    </form>
  );
}
