// The form that saves a connection, an outside API and its key, or puts a new key in place of a saved one
// (concept/connections.md#saving-one). The address and the key are saved as one, so a changed
// address always needs its key again.
import { BEARER, type ConnectionView } from "@dipper/core/browser";
import { useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { Input } from "../../../../vendor/shadcn/input.tsx";
import type { NewConnection } from "../../../ai-api.ts";
import { ActionDialog } from "../../../components/action-dialog.tsx";
import { TextArea } from "../../../components/text-area.tsx";
import { idFrom } from "../mcp-server-form.tsx";
import { hostOf } from "./names.ts";
import { Field } from "./provider-dialog.tsx";

export type SavedConnection = Omit<NewConnection, "replace">;

interface ConnectionDialogProps {
  /** The one whose key to replace, with what Dipper still knows of it. Unset to add one. */
  readonly saved: (Pick<ConnectionView, "id"> & Partial<ConnectionView>) | undefined;
  /** What a new key is for. A saved one keeps what it was saved for. */
  readonly does?: Does;
  /** The IDs that are in use. */
  readonly taken: readonly string[];
  readonly onSave: (saved: SavedConnection) => Promise<void>;
  readonly onClose: () => void;
  readonly returnFocusTo: RefObject<HTMLElement | null>;
}

/** What the key is for, which never changes once it is saved. */
export type Does = "reads" | "changes";

const ADDING: Readonly<Record<Does, { readonly title: string; readonly description: string }>> = {
  reads: {
    title: "Add a key for reading",
    description:
      "Anyone who can run a function can read with it, and nobody sees it. Dipper refuses any change.",
  },
  changes: {
    title: "Add a key for making changes",
    description:
      "Only developers and admins can run a function that uses it, and people an admin names in chat. Nobody sees it.",
  },
};

const KEY_HINTS: Readonly<Record<Does, string>> = {
  reads: "Make a read-only key in the tool, so it couldn’t change anything even outside Dipper.",
  changes: "Make a key in the tool that can do only this job, and nothing else.",
};

interface Draft {
  readonly title: string;
  readonly url: string;
  readonly header: string;
  /** One on each line, as name: value. */
  readonly headers: string;
  readonly reads: string;
  readonly does: Does;
}

const draftOf = (
  {
    title = "",
    url = "",
    header = BEARER,
    headers = {},
    reads = [],
    changes,
  }: Partial<ConnectionView>,
  does: Does = changes === true ? "changes" : "reads",
): Draft => ({
  ...{ title, url, header, does },
  headers: Object.entries(headers)
    .map(([name, value]) => `${name}: ${value}`)
    .join("\n"),
  reads: reads.join(", "),
});

const isHttps = (url: string): boolean => URL.parse(url.trim())?.protocol === "https:";

const pathsIn = (text: string): string[] =>
  text
    .split(/[\s,]+/u)
    .filter((path) => path !== "")
    .map((path) => (path.startsWith("/") ? path : `/${path}`));

/** The headers named, one on each line. A line with no colon is a name with no value, which is refused. */
function headersIn(text: string): Pick<SavedConnection, "headers"> {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  const headers = lines.map((line) => {
    const [name = "", ...value] = line.split(":");
    return [name.trim(), value.join(":").trim()] as const;
  });
  return headers.length === 0 ? {} : { headers: Object.fromEntries(headers) };
}

/** What to save, with the key as it is in its field. */
function savedFrom(
  id: string,
  { title, url, header, headers, reads, does }: Draft,
  key: string,
): SavedConnection {
  return {
    connection: id,
    title: title.trim(),
    url: url.trim(),
    header: header.trim() === "" ? BEARER : header.trim(),
    ...headersIn(headers),
    reads: pathsIn(reads),
    changes: does === "changes",
    key: key.trim(),
  };
}

function words(saved: ConnectionDialogProps["saved"], does: Does) {
  return saved === undefined
    ? {
        ...ADDING[does],
        submit: { label: "Add key", busy: "Saving…" },
      }
    : {
        title: `Edit ${saved.title ?? saved.id}`,
        description:
          "The key is saved with its address, so enter the key again to change anything here.",
        submit: { label: "Save", busy: "Saving…" },
      };
}

export function ConnectionDialog(props: ConnectionDialogProps): ReactNode {
  const { saved, does, taken, onSave, ...dialog } = props;
  const [draft, setDraft] = useState(() => draftOf(saved ?? {}, does));
  const key = useRef<HTMLInputElement>(null);
  const id = saved?.id ?? idFrom(draft.title, taken);
  return (
    <ActionDialog
      {...words(saved, draft.does)}
      disabled={draft.title.trim() === "" || !isHttps(draft.url)}
      onSubmit={async () => {
        if (key.current !== null) {
          await onSave(savedFrom(id, draft, key.current.value));
          key.current.value = "";
        }
      }}
      {...dialog}
    >
      <ConnectionFields
        id={id}
        draft={draft}
        keyInput={key}
        set={(change) => {
          setDraft({ ...draft, ...change });
        }}
      />
    </ActionDialog>
  );
}

interface ConnectionFieldsProps {
  readonly id: string;
  readonly draft: Draft;
  readonly keyInput: RefObject<HTMLInputElement | null>;
  readonly set: (change: Partial<Draft>) => void;
}

function ConnectionFields({ id, draft, keyInput, set }: ConnectionFieldsProps): ReactNode {
  return (
    <>
      <Field
        label="Name"
        value={draft.title}
        placeholder="Klaviyo"
        maxLength={60}
        hint={draft.title.trim() === "" ? undefined : `A function calls it ${id}.`}
        onChange={(title) => {
          set({ title });
        }}
      />
      <Field
        label="Address"
        value={draft.url}
        placeholder="https://a.klaviyo.com/api"
        hint="Nothing outside this address can be reached. Leave out the part that names what to ask for."
        onChange={(url) => {
          set({ url });
        }}
      />
      <KeyField input={keyInput} url={draft.url} hint={KEY_HINTS[draft.does]} />
      <Field
        label="Header that carries the key"
        value={draft.header}
        placeholder={BEARER}
        hint="Its documentation says how. Leave {key} where the key goes, as in X-Api-Key: {key}."
        onChange={(header) => {
          set({ header });
        }}
      />
      <HeadersField
        value={draft.headers}
        onChange={(headers) => {
          set({ headers });
        }}
      />
      <Field
        label="Paths where a POST only reads (optional)"
        value={draft.reads}
        placeholder="/reports/search"
        hint={`Some APIs take a search as a POST. ${draft.does === "changes" ? "A POST to any other path counts as a change." : "Dipper refuses a POST to any other path."}`}
        onChange={(reads) => {
          set({ reads });
        }}
      />
    </>
  );
}

function HeadersField({
  value,
  onChange,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
}): ReactNode {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-label font-medium">
        Other headers (optional)
      </label>
      <TextArea
        id={id}
        rows={2}
        value={value}
        placeholder="revision: 2026-10-15"
        spellCheck={false}
        aria-describedby={`${id}-hint`}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      <p id={`${id}-hint`} className="text-caption text-pretty text-fg-3">
        Some APIs want one on every request, such as their version. Put each on its own line. People
        can read these, so never put a secret here.
      </p>
    </div>
  );
}

function KeyField({
  input,
  url,
  hint,
}: {
  readonly input: RefObject<HTMLInputElement | null>;
  readonly url: string;
  /** What kind of key to make. */
  readonly hint: string;
}): ReactNode {
  const id = useId();
  const goes = isHttps(url) ? ` Dipper sends it only to ${hostOf(url.trim())}.` : "";
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-label font-medium">
        Key
      </label>
      {/* Uncontrolled and unnamed, so neither the page's state nor its HTML ever holds it. */}
      <Input
        ref={input}
        id={id}
        type="password"
        required
        minLength={8}
        autoComplete="off"
        spellCheck={false}
        className="h-9"
        aria-describedby={`${id}-hint`}
      />
      <p id={`${id}-hint`} className="text-caption text-pretty wrap-anywhere text-fg-3">
        {hint}
        {goes} It’s kept encrypted, and nobody can read it again.
      </p>
    </div>
  );
}
