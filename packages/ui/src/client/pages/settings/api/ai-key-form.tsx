// The form for an AI provider's key or Jev's (concept/models-and-usage.md#providers-and-keys). The
// key is checked with the provider as it is saved. It stays in the password field, never in the
// page's HTML, and goes when the form closes.
import type { AiKeySaved } from "@dipper/core/browser";
import { ArrowUpRightIcon } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import { FieldInput, onEscape } from "../../../components/key-entry.tsx";
import { useAction } from "../../../data/action.ts";
import { Problem } from "../../../states/problem.tsx";
import { hostOf } from "./names.ts";
import type { ApiSettingsApi } from "./page-state.ts";

/** Whose key it is and where it goes. */
export interface KeyFor {
  readonly provider: string;
  readonly name: string;
  readonly baseUrl: string;
  readonly keysUrl?: string | undefined;
}

interface AiKeyFormProps {
  readonly api: Pick<ApiSettingsApi, "setAiKey">;
  readonly to: KeyFor;
  readonly onSaved: (saved: AiKeySaved) => Promise<void>;
  readonly onCancel: () => void;
}

/** Puts the focus in the form's field. */
function useFocusSoon(): RefObject<HTMLFormElement | null> {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    // A dialog that opened this form gives the focus back as it closes. Take it after that.
    const timer = setTimeout(() => form.current?.querySelector("input")?.focus());
    return () => {
      clearTimeout(timer);
    };
  }, []);
  return form;
}

export function AiKeyForm({ api, to, onSaved, onCancel }: AiKeyFormProps): ReactNode {
  const { provider, name, baseUrl, keysUrl } = to;
  const [key, setKey] = useState("");
  const { busy, problem, run } = useAction();
  const form = useFocusSoon();
  useEffect(() => {
    // The refused key is selected, so pasting the right one replaces it.
    if (problem !== undefined) {
      const input = form.current?.querySelector("input");
      input?.focus();
      input?.select();
    }
  }, [problem, form]);
  const submit = (event: SyntheticEvent): void => {
    event.preventDefault();
    if (key.trim() !== "") {
      run(async () => onSaved(await api.setAiKey({ provider, key: key.trim(), baseUrl })));
    }
  };
  const field = {
    name: "key",
    label: `${name} key`,
    description: `It goes only to ${hostOf(baseUrl)}. Dipper encrypts it and never shows it again.`,
    secret: true,
    kind: "text",
    required: true,
  } as const;
  return (
    <form
      ref={form}
      className="flex max-w-xl animate-row-in flex-col gap-3 motion-reduce:animate-none"
      onSubmit={submit}
      onKeyDown={onEscape(busy ? undefined : onCancel)}
    >
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-1.5">
        <FieldInput
          field={field}
          entry={{ text: key }}
          onChange={(value) => {
            setKey(typeof value === "string" ? value : "");
          }}
        />
        <Problem text={problem} />
      </fieldset>
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={busy || key.trim() === ""}>
          {busy ? "Checking the key…" : "Save key"}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        {keysUrl === undefined ? null : <GetKey name={name} href={keysUrl} />}
      </div>
    </form>
  );
}

function GetKey({ name, href }: { readonly name: string; readonly href: string }): ReactNode {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="ml-auto inline-flex items-center gap-1 rounded-sm text-[13px] text-fg-2 underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring"
    >
      Get a key
      <span className="sr-only">from {name}, in a new tab</span>
      <ArrowUpRightIcon aria-hidden="true" className="size-3.5" />
    </a>
  );
}
