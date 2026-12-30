import type { AppSummary } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api } from "../../api.ts";
import { CARD } from "../../components/card-style.ts";
import { Choice } from "../../inputs/fields.tsx";
import { NoteForm } from "./note-form.tsx";

interface AddNoteProps {
  readonly api: Pick<Api, "addNote">;
  readonly apps: readonly AppSummary[];
  readonly topics: readonly string[];
  readonly onDone: (saved: boolean) => void;
}

export function AddNote({ api, apps, topics, onDone }: AddNoteProps): ReactNode {
  const [app, setApp] = useState("");
  return (
    <section aria-label="Add a note" className={cn(CARD, "p-5")}>
      <NoteForm
        label="The note"
        placeholder="What should Dipper know? For example, why a number moved or what you decided."
        save="Save for everyone"
        topics={topics}
        onCancel={() => {
          onDone(false);
        }}
        onSave={async (words) => {
          await api.addNote({ ...words, ...(app === "" ? {} : { app }) });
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
          <p className="text-caption text-fg-3">
            {app === ""
              ? "Everyone who uses Dipper here can read it."
              : "Anyone who can open the app can read it."}
          </p>
        </div>
      </NoteForm>
    </section>
  );
}
