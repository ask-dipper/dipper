// A source's key form in the chat (concept/connectors.md#the-key). The agent asks for it with
// source.key.form; the person fills it in here, and what they enter goes from this form to
// source.key.set, straight to Pipelines' settings folder. It never reaches the agent, and it is
// never shown again: the card then says only that a key is set, by whom, and when.
import { Problem } from "../states/problem.tsx";
import { publicHostField, type KeyForm, type KeySet, type KeyStatus } from "@dipper/core/browser";
import {
  useId,
  useRef,
  useState,
  type ClipboardEvent,
  type SyntheticEvent,
  type ReactNode,
} from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Input } from "../../vendor/shadcn/input.tsx";
import { Label } from "../../vendor/shadcn/label.tsx";
import { useAction } from "../data/action.ts";
import { dayOf } from "../data/when.ts";
import { PLAIN_LOOK, useAnswerTools } from "./answer-tools.ts";
import { useKeyValues, type KeyValue } from "./key-values.ts";

type Field = KeyForm["fields"][number];

/** Writes the key from the form's values. */
export type SetKey = (
  source: string,
  values: Readonly<Record<string, string>>,
  confirmed: Pick<KeyForm, "file" | "hosts">,
  connection?: string,
) => Promise<KeySet>;

/** Who set the key and on which day in the client's time zone, or that none is set. */
function statusText(key: KeyStatus, timezone: string): string {
  if (!key.set) {
    return "No key is set yet.";
  }
  const when = key.setAt === undefined ? "" : ` on ${dayOf(key.setAt, new Date(), timezone)}`;
  return `A key is set${key.setBy === undefined ? "" : ` by ${key.setBy}`}${when}.`;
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
function inputProps(field: Field, text: string, onChange: (value: string) => void) {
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

function FieldInput({
  field,
  entry = { text: "" },
  onChange,
}: {
  readonly field: Field;
  readonly entry: KeyValue | undefined;
  readonly onChange: (value: string | File) => void;
}): ReactNode {
  const id = useId();
  const common = {
    id,
    // Leave fields unnamed so a native form submission cannot include keys.
    required: field.required,
    autoComplete: "off",
    spellCheck: false,
  } as const;
  const isJson = field.kind === "json";
  const secretJson = isJson && field.secret;
  return (
    <div className="flex min-w-0 flex-col gap-1">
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
      <p className="text-[12px] wrap-anywhere text-fg-3">
        {field.description}
        {secretJson ? " Paste the key or select a JSON file from this device." : null}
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

const keyProblem = (error: unknown): string =>
  error instanceof Error ? error.message : "The key wasn't saved.";

/** The form itself: its fields, where the key goes, and Save. Calls `saved` once it is set. */
function KeyEntry({
  form,
  setKey,
  saved,
}: {
  readonly form: KeyForm;
  readonly setKey: SetKey;
  readonly saved: (key: KeyStatus) => void;
}): ReactNode {
  const { values, entries, change, blocked } = useKeyValues();
  const { busy, problem: error, run } = useAction({ message: keyProblem });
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
    <form className="flex min-w-0 flex-col gap-3" onSubmit={submit}>
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
        {form.fields.map((field) => (
          <FieldInput
            key={field.name}
            field={field}
            entry={entries[field.name]}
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
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy || blocked}>
          {busy ? "Saving…" : "Save key"}
        </Button>
      </div>
    </form>
  );
}

interface KeyFormCardProps {
  readonly form: KeyForm;
  readonly setKey: SetKey;
}

export function KeyFormCard({ form, setKey }: KeyFormCardProps): ReactNode {
  const [status, setStatus] = useState<KeyStatus>(form.key);
  const [open, setOpen] = useState(!form.key.set);
  const { look } = useAnswerTools();
  const { timezone } = look.state === "loaded" ? look.value : PLAIN_LOOK;
  return (
    <section
      aria-label={`Key for ${form.source}`}
      className="flex min-w-0 flex-col gap-3 rounded-panel border bg-background p-4 text-sm"
    >
      <header className="flex min-w-0 flex-col gap-1">
        <h3 className="text-base font-semibold wrap-anywhere text-foreground">
          Key for {form.sources.join(", ")}
        </h3>
        <p className="text-[13px] text-pretty wrap-anywhere text-fg-2">
          {statusText(status, timezone)}
        </p>
      </header>
      {open ? (
        <KeyEntry
          form={form}
          setKey={setKey}
          saved={(key) => {
            setStatus(key);
            setOpen(false);
          }}
        />
      ) : (
        <div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setOpen(true);
            }}
          >
            Replace key
          </Button>
        </div>
      )}
    </section>
  );
}
