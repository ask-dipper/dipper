// The provider keys of Settings → AI chat (concept/models-and-usage.md#setting-up-chat). A key goes
// from this form straight to Dipper's server, and the page never gets one back.
import type { AiProvider, AiSetupView } from "@dipper/core/browser";
import { useRef, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import type { Api } from "../../api.ts";
import { ConfirmRemove } from "../../components/confirm-remove.tsx";
import { useAction } from "../../data/action.ts";
import type { Clock } from "../../data/clock.ts";
import { dayOf } from "../../data/when.ts";
import { Problem } from "../../states/problem.tsx";
import { Row, Rows, Section } from "./parts.tsx";

interface KeysProps {
  readonly api: Pick<Api, "saveAiKey" | "removeAiKey">;
  readonly providers: readonly AiProvider[];
  readonly clock: Clock;
  /** Whether this person signed in themselves. A key isn't taken from someone picked on this machine. */
  readonly signedIn: boolean;
  readonly onChange: (view: AiSetupView) => void;
}

export function AiKeys({ providers, signedIn, ...rest }: KeysProps): ReactNode {
  return (
    <Section title="Provider keys">
      <Rows>
        {providers.map((provider) => (
          <ProviderRow key={provider.id} provider={provider} signedIn={signedIn} {...rest} />
        ))}
      </Rows>
      <p className="border-t px-5 py-3.5 text-[12.5px] text-pretty text-fg-3">
        {signedIn
          ? "Create a key for this workspace in the provider’s console, with a spending limit there. Dipper keeps it in a private file on its own server and sends it only to that provider. Removing it here doesn’t cancel it, so revoke it in the console too."
          : "Sign in as yourself to save a key. You’re viewing as someone else on this machine."}
      </p>
    </Section>
  );
}

function keyText({ key }: AiProvider, { now, timezone }: Clock): string {
  if (key.source === "none") {
    return "No key";
  }
  if (key.source === "server") {
    return "Set by whoever runs Dipper";
  }
  const by = key.setBy === undefined ? "" : ` by ${key.setBy}`;
  const on = key.setAt === undefined ? "" : ` on ${dayOf(key.setAt, now, timezone)}`;
  return `Key saved${by}${on}`;
}

type ProviderRowProps = Omit<KeysProps, "providers"> & { readonly provider: AiProvider };

function ProviderRow({ provider, api, clock, signedIn, onChange }: ProviderRowProps): ReactNode {
  const [editing, setEditing] = useState(false);
  const { id, name, key } = provider;
  const saved = key.source === "workspace";
  if (editing) {
    return (
      <Row label={name}>
        <KeyEntry
          name={name}
          save={async (value) => {
            onChange(await api.saveAiKey(id, value));
          }}
          onDone={() => {
            setEditing(false);
          }}
        />
      </Row>
    );
  }
  const edit = (
    <Button
      size="sm"
      variant="outline"
      disabled={!signedIn}
      aria-label={`${saved ? "Replace" : "Add"} ${name} key`}
      onClick={() => {
        setEditing(true);
      }}
    >
      {saved ? "Replace" : "Add key"}
    </Button>
  );
  return (
    <Row label={name}>
      <span className="min-w-0 flex-1 wrap-anywhere">{keyText(provider, clock)}</span>
      {saved ? (
        <ConfirmRemove
          name={`${name} key`}
          beside={edit}
          onConfirm={async () => {
            onChange(await api.removeAiKey(id));
          }}
        />
      ) : (
        edit
      )}
    </Row>
  );
}

interface KeyEntryProps {
  readonly name: string;
  readonly save: (key: string) => Promise<void>;
  readonly onDone: () => void;
}

/** React never holds the key: the live input does, unnamed, until it is saved. */
function KeyEntry({ name, save, onDone }: KeyEntryProps): ReactNode {
  const input = useRef<HTMLInputElement>(null);
  const { busy, problem, run } = useAction();
  return (
    <form
      className="flex min-w-0 flex-1 flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        run(async () => {
          await save(input.current?.value ?? "");
          onDone();
        });
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Input
          ref={input}
          type="password"
          aria-label={`${name} API key`}
          placeholder="Paste the API key"
          required
          autoFocus
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          className="h-8 max-w-xs flex-1"
        />
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? "Saving…" : "Save key"}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onDone}>
          Cancel
        </Button>
      </div>
      <Problem text={problem} />
    </form>
  );
}
