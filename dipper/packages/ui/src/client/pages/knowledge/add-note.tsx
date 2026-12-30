import type { AppSummary } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api, Session } from "../../api.ts";
import { CARD } from "../../components/card-style.ts";
import { Choice } from "../../inputs/fields.tsx";
import { DeliveryFields, useDelivery } from "./delivery-fields.tsx";
import { NoteForm } from "./note-form.tsx";

interface AddNoteProps {
  readonly api: Pick<Api, "addNote" | "listAccess">;
  /** Only an admin chooses who can read a note and when Dipper reads it. */
  readonly session: Session;
  readonly apps: readonly AppSummary[];
  readonly topics: readonly string[];
  readonly onDone: (saved: boolean) => void;
}

/** Who can read the note, given what it is about and who the admin picked. */
function readers(app: string, limited: boolean): string {
  if (limited) {
    return app === ""
      ? "Only the people you pick can read it."
      : "Only the people you pick can read it, and only if they can open the app.";
  }
  return app === ""
    ? "Everyone who uses Dipper here can read it."
    : "Anyone who can open the app can read it.";
}

export function AddNote({ api, session, apps, topics, onDone }: AddNoteProps): ReactNode {
  const [app, setApp] = useState("");
  const { delivery, onChange, sent, ...choices } = useDelivery(session);
  const limited = delivery.audience !== undefined;
  return (
    <section aria-label="Add a note" className={cn(CARD, "p-5")}>
      <NoteForm
        label="The note"
        placeholder="What should Dipper know? For example, why a number moved or what you decided."
        save={limited ? "Save for these people" : "Save for everyone"}
        choices={choices}
        topics={topics}
        onCancel={() => {
          onDone(false);
        }}
        onSave={async (words) => {
          await api.addNote({ ...words, ...sent, ...(app === "" ? {} : { app }) });
          onDone(true);
        }}
      >
        <div className="flex flex-wrap items-center gap-3">
          <Choice
            label="About"
            value={app}
            options={[
              { value: "", label: "The whole company" },
              ...apps.map(({ id, title }) => ({ value: id, label: title })),
            ]}
            onChange={setApp}
          />
          <p className="text-caption text-fg-3">{readers(app, limited)}</p>
        </div>
        {session.admin ? <DeliveryFields {...{ api, session, delivery, onChange }} /> : null}
      </NoteForm>
    </section>
  );
}
