// Adding a provider Dipper doesn't come with, and changing where a provider's requests go
// (concept/models-and-usage.md#providers-and-keys). A key belongs to one address, so the dialog says
// when a change means entering it again.
import type { AiApi, AiProvider, AiProviderInput } from "@dipper/core/browser";
import { useId, useState, type ReactNode, type RefObject } from "react";
import { Checkbox } from "../../../../vendor/shadcn/checkbox.tsx";
import { Input } from "../../../../vendor/shadcn/input.tsx";
import { ActionDialog } from "../../../components/action-dialog.tsx";
import { Choice } from "../../../inputs/fields.tsx";
import { hostOf } from "./names.ts";

const FORMATS: readonly { readonly value: AiApi; readonly label: string }[] = [
  { value: "openai-completions", label: "OpenAI chat completions (most providers)" },
  { value: "openai-responses", label: "OpenAI responses" },
  { value: "anthropic-messages", label: "Anthropic messages" },
];

interface ProviderDialogProps {
  /** The provider to change, or undefined to add one. */
  readonly provider: AiProvider | undefined;
  readonly onSave: (input: AiProviderInput) => Promise<void>;
  readonly onClose: () => void;
  readonly returnFocusTo: RefObject<HTMLElement | null>;
}

/** The whole address, or undefined unless it is one a request can go to. */
function addressOf(typed: string): string | undefined {
  // Without the check, localhost:8000 is an address whose scheme is "localhost".
  const url = URL.canParse(typed) ? new URL(typed) : undefined;
  return url?.protocol === "https:" || url?.protocol === "http:"
    ? url.href.replace(/\/+$/u, "")
    : undefined;
}

/** What the address typed so far means for the key, in one line. */
function addressHint(typed: string, keyless: boolean, provider: AiProvider | undefined): string {
  const address = addressOf(typed);
  if (address === undefined) {
    return "Start with https:// and leave out the last part, such as /chat/completions.";
  }
  if (provider?.key.source === "saved" && address !== addressOf(provider.baseUrl)) {
    const next = keyless ? "" : `, so you enter the key for ${hostOf(typed)} next`;
    return `Changing the address deletes the saved key${next}.`;
  }
  return `Every question to this provider goes to ${hostOf(typed)}.`;
}

function words(provider: AiProvider | undefined) {
  if (provider === undefined) {
    return {
      title: "Add a provider",
      description:
        "Any service that takes OpenAI or Anthropic requests, such as your own gateway or a model you host.",
      submit: { label: "Add provider", busy: "Adding…" },
    };
  }
  return {
    title: provider.custom ? `Edit ${provider.name}` : `Change the ${provider.name} address`,
    description: provider.custom
      ? "Change its name, how Dipper talks to it, or where its requests go."
      : `Send ${provider.name} requests somewhere else, such as a regional address or your own gateway.`,
    submit: { label: "Save", busy: "Saving…" },
  };
}

interface Draft {
  readonly name: string;
  readonly api: AiApi;
  readonly baseUrl: string;
  readonly keyless: boolean;
}

const EMPTY: Draft = { name: "", api: "openai-completions", baseUrl: "", keyless: false };

const draftOf = ({ name, api, baseUrl, keyless }: AiProvider): Draft => ({
  name,
  api: api ?? EMPTY.api,
  baseUrl,
  keyless,
});

export function ProviderDialog(props: ProviderDialogProps): ReactNode {
  const { provider, onSave, onClose, returnFocusTo } = props;
  const [draft, setDraft] = useState(provider === undefined ? EMPTY : draftOf(provider));
  const set = (change: Partial<Draft>): void => {
    setDraft({ ...draft, ...change });
  };
  const custom = provider?.custom !== false;
  const baseUrl = draft.baseUrl.trim();
  const name = draft.name.trim();
  const id = provider === undefined ? {} : { id: provider.id };
  const whole = addressOf(baseUrl) !== undefined && (name !== "" || !custom);
  return (
    <ActionDialog
      {...words(provider)}
      disabled={!whole}
      returnFocusTo={returnFocusTo}
      onSubmit={async () =>
        onSave(custom ? { ...id, ...draft, name, baseUrl } : { ...id, baseUrl })
      }
      onClose={onClose}
    >
      {custom ? <NameAndFormat draft={draft} set={set} /> : null}
      <Field
        label="Base URL"
        value={draft.baseUrl}
        placeholder="https://ai.acme.com/v1"
        hint={addressHint(baseUrl, custom && draft.keyless, provider)}
        onChange={(typed) => {
          set({ baseUrl: typed });
        }}
      />
      {custom ? (
        <Keyless
          checked={draft.keyless}
          onChange={(keyless) => {
            set({ keyless });
          }}
        />
      ) : null}
    </ActionDialog>
  );
}

interface NameAndFormatProps {
  readonly draft: Draft;
  readonly set: (change: Partial<Draft>) => void;
}

function NameAndFormat({ draft, set }: NameAndFormatProps): ReactNode {
  return (
    <>
      <Field
        label="Name"
        value={draft.name}
        placeholder="Acme gateway"
        maxLength={60}
        onChange={(name) => {
          set({ name });
        }}
      />
      <div className="flex flex-col gap-1.5 text-label font-medium">
        <span aria-hidden="true">Request format</span>
        <Choice
          label="Request format"
          value={draft.api}
          options={FORMATS}
          className="min-h-9 w-full"
          onChange={(picked) => {
            set({ api: FORMATS.find(({ value }) => value === picked)?.value ?? draft.api });
          }}
        />
      </div>
    </>
  );
}

interface FieldProps {
  readonly label: string;
  readonly value: string;
  readonly placeholder: string;
  readonly hint?: string | undefined;
  readonly maxLength?: number;
  readonly onChange: (value: string) => void;
}

/** A labelled text field, with a line under it that says what the value means. */
export function Field({
  label,
  value,
  placeholder,
  hint,
  maxLength,
  onChange,
}: FieldProps): ReactNode {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-label font-medium">
        {label}
      </label>
      <Input
        id={id}
        className="h-9 placeholder:text-fg-3"
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        autoComplete="off"
        spellCheck={false}
        aria-describedby={hint === undefined ? undefined : `${id}-hint`}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {hint === undefined ? null : (
        <p id={`${id}-hint`} className="min-h-9 text-caption text-pretty wrap-anywhere text-fg-3">
          {hint}
        </p>
      )}
    </div>
  );
}

function Keyless({
  checked,
  onChange,
}: {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}): ReactNode {
  const id = useId();
  return (
    <span className="flex items-center gap-2 text-label">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(on) => {
          onChange(on === true);
        }}
      />
      <label htmlFor={id}>It takes no key, such as a model on your own network</label>
    </span>
  );
}
