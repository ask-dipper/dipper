// The form that saves an outside API and its key, or puts a new key in place of a saved one
// (concept/connections.md#saving-one). The address and the key are saved as one, so a changed
// address always needs its key again.
import { BEARER, type ConnectionView } from "@dipper/core/browser";
import { useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { Input } from "../../../../vendor/shadcn/input.tsx";
import type { NewConnection } from "../../../ai-api.ts";
import { ActionDialog } from "../../../components/action-dialog.tsx";
import { idFrom } from "../mcp-server-form.tsx";
import { hostOf } from "./names.ts";
import { Field } from "./provider-dialog.tsx";

export type SavedApi = Omit<NewConnection, "replace">;

interface ApiDialogProps {
  /** The one whose key to replace, with what Dipper still knows of it. Unset to add one. */
  readonly saved: (Pick<ConnectionView, "id"> & Partial<ConnectionView>) | undefined;
  /** The IDs that are in use. */
  readonly taken: readonly string[];
  readonly onSave: (saved: SavedApi) => Promise<void>;
  readonly onClose: () => void;
  readonly returnFocusTo: RefObject<HTMLElement | null>;
}

interface Draft {
  readonly title: string;
  readonly url: string;
  readonly header: string;
  readonly reads: string;
}

const EMPTY: Draft = { title: "", url: "", header: BEARER, reads: "" };

const draftOf = ({
  title = "",
  url = "",
  header = BEARER,
  reads = [],
}: Partial<ConnectionView>): Draft => ({ title, url, header, reads: reads.join(", ") });

const isHttps = (url: string): boolean => URL.parse(url.trim())?.protocol === "https:";

const pathsIn = (text: string): string[] =>
  text
    .split(/[\s,]+/u)
    .filter((path) => path !== "")
    .map((path) => (path.startsWith("/") ? path : `/${path}`));

/** What to save, with the key as it is in its field. */
function savedFrom(id: string, { title, url, header, reads }: Draft, key: string): SavedApi {
  return {
    connection: id,
    title: title.trim(),
    url: url.trim(),
    header: header.trim() === "" ? BEARER : header.trim(),
    reads: pathsIn(reads),
    key: key.trim(),
  };
}

function words(saved: ApiDialogProps["saved"]) {
  return saved === undefined
    ? {
        title: "Add an API",
        description:
          "Published functions can then read from it, and anyone who can run one sees what it returns.",
        submit: { label: "Add API", busy: "Saving…" },
      }
    : {
        title: `Edit ${saved.title ?? saved.id}`,
        description:
          "The key is saved with its address, so enter the key again to change anything here.",
        submit: { label: "Save", busy: "Saving…" },
      };
}

export function ApiDialog(props: ApiDialogProps): ReactNode {
  const { saved, taken, onSave, ...dialog } = props;
  const [draft, setDraft] = useState(saved === undefined ? EMPTY : draftOf(saved));
  const key = useRef<HTMLInputElement>(null);
  const id = saved?.id ?? idFrom(draft.title, taken);
  return (
    <ActionDialog
      {...words(saved)}
      disabled={draft.title.trim() === "" || !isHttps(draft.url)}
      onSubmit={async () => {
        if (key.current !== null) {
          await onSave(savedFrom(id, draft, key.current.value));
          key.current.value = "";
        }
      }}
      {...dialog}
    >
      <ApiFields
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

interface ApiFieldsProps {
  readonly id: string;
  readonly draft: Draft;
  readonly keyInput: RefObject<HTMLInputElement | null>;
  readonly set: (change: Partial<Draft>) => void;
}

function ApiFields({ id, draft, keyInput, set }: ApiFieldsProps): ReactNode {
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
        hint="Nothing outside this address can be reached. Leave out the part that names what to read."
        onChange={(url) => {
          set({ url });
        }}
      />
      <KeyField input={keyInput} url={draft.url} />
      <Field
        label="Header that carries the key"
        value={draft.header}
        placeholder={BEARER}
        hint="Its documentation says how. Leave {key} where the key goes, as in X-Api-Key: {key}."
        onChange={(header) => {
          set({ header });
        }}
      />
      <Field
        label="Paths where a POST only reads (optional)"
        value={draft.reads}
        placeholder="/reports/search"
        hint="Some APIs take a search as a POST. Dipper refuses a POST to any other path."
        onChange={(reads) => {
          set({ reads });
        }}
      />
    </>
  );
}

function KeyField({
  input,
  url,
}: {
  readonly input: RefObject<HTMLInputElement | null>;
  readonly url: string;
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
        Make a read-only key in the tool, so it couldn’t change anything even outside Dipper.
        {goes} It’s kept encrypted, and nobody can read it again.
      </p>
    </div>
  );
}
