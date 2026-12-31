// An event may have explanations, observations or corrections. The person who wrote each note
// says what it means. Only look them up on request, with today's access to every subject.
import type { ContextItem } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import type { Api, Session } from "../../api.ts";
import { More } from "../../components/more.tsx";
import type { KnowledgeEntry } from "../../data/knowledge-link.ts";
import { Loaded } from "../../states/loaded.tsx";
import { useListing } from "./listing.ts";
import { DeliveryFields, useDelivery } from "./delivery-fields.tsx";
import { NoteForm } from "./note-form.tsx";
import { ShowMore } from "./show-more.tsx";

export type EventNotesApi = Pick<Api, "searchContext" | "addNote" | "listAccess">;

interface Props {
  readonly api: EventNotesApi;
  readonly entry: ContextItem;
  readonly session: Session;
  readonly again: number;
  readonly onOpen: (entry: KnowledgeEntry) => void;
  /** Only a current, open event offers to add a note. */
  readonly onAdded?: () => void;
}

function WriteNote({
  api,
  entry,
  session,
  event,
  onAdded,
}: Pick<Props, "api" | "entry" | "session"> & {
  readonly event: string;
  readonly onAdded: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const { delivery, onChange, sent, ...choices } = useDelivery(session);
  const close = () => {
    setAdding(false);
  };
  return adding ? (
    <NoteForm
      label="The note"
      choices={choices}
      save="Share note"
      starts={{ title: "", text: "", topics: entry.topics, aliases: [] }}
      onCancel={close}
      onSave={async (words) => {
        await api.addNote({ ...words, ...sent, event });
        close();
        onAdded();
      }}
    >
      <p className="text-caption text-fg-3">
        {delivery.audience === undefined
          ? "Anyone who can see this event can read the note."
          : "Only the people you pick can read it, and only if they can see this event."}
      </p>
      {session.admin ? <DeliveryFields {...{ api, session, delivery, onChange }} /> : null}
    </NoteForm>
  ) : (
    <Button
      className="self-start"
      size="sm"
      variant="outline"
      onClick={() => {
        setAdding(true);
      }}
    >
      Add a note about this event
    </Button>
  );
}

function Notes({
  api,
  entry,
  session,
  again,
  event,
  onOpen,
  onAdded,
}: Props & { readonly event: string }) {
  const { load, more } = useListing(
    useCallback(
      async (after?: string) =>
        api.searchContext({ type: "note", subject: { kind: "event", id: event } }, after),
      [api, event],
    ),
    again,
  );
  return (
    <div className="flex flex-col gap-2 text-label">
      <Loaded load={load}>
        {({ items, unavailable, next }) => (
          <>
            {unavailable.length > 0 ? <p role="status">{unavailable.join(" ")}</p> : null}
            {items.length === 0 && unavailable.length === 0 ? (
              <p className="text-fg-3">No notes to show.</p>
            ) : null}
            {items.map(({ id, revision, title, corrected, supersededBy }) => (
              <button
                key={id}
                type="button"
                className="text-left wrap-anywhere text-foreground underline underline-offset-2 hover:text-fg-2"
                onClick={() => {
                  onOpen({ id, revision });
                }}
              >
                {title}
                {supersededBy !== undefined ? " (replaced)" : corrected ? " (corrected)" : ""}
              </button>
            ))}
            {next === undefined ? null : <ShowMore {...more} />}
          </>
        )}
      </Loaded>
      {onAdded === undefined ? null : <WriteNote {...{ api, entry, session, event, onAdded }} />}
    </div>
  );
}

export function EventNotes(props: Props): ReactNode {
  const event = props.entry.subjects.find(({ kind }) => kind === "event");
  return event === undefined ? null : (
    <More label="Notes about this event">
      <Notes {...props} event={event.id} />
    </More>
  );
}
