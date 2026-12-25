// A source's key form in the chat (concept/connectors.md#the-key). The agent asks for it with
// source.key.form; the person fills it in here, and what they enter goes from this form to
// source.key.set, straight to Dipper Connectors' settings folder. It never reaches the agent, and it is
// never shown again: the card then says only that a key is set, by whom, and when.
import type { KeyForm, KeyStatus } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { KeyEntry, type SetKey } from "../components/key-entry.tsx";
import { dayOf } from "../data/when.ts";
import { PLAIN_LOOK, useAnswerTools } from "./answer-tools.ts";

/** Who set the key and on which day in the client's time zone, or that none is set. */
function statusText(key: KeyStatus, timezone: string): string {
  if (!key.set) {
    return "No key is set yet.";
  }
  const when = key.setAt === undefined ? "" : ` on ${dayOf(key.setAt, new Date(), timezone)}`;
  return `A key is set${key.setBy === undefined ? "" : ` by ${key.setBy}`}${when}.`;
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
      className="flex min-w-0 flex-col gap-3 rounded-card border bg-background p-4 text-body"
    >
      <header className="flex min-w-0 flex-col gap-1">
        <h3 className="text-lead font-semibold wrap-anywhere text-foreground">
          Key for {form.sources.join(", ")}
        </h3>
        <p className="text-label text-pretty wrap-anywhere text-fg-2">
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
