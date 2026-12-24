// The panel beside an open conversation: what it asks of the person, then the apps, files, and
// links its messages carry, and where it came from. Charts stay in the message, next to the words
// about them.
import type { ReactNode } from "react";
import { Avatar } from "../../components/avatar.tsx";
import { PEOPLE } from "./data.ts";
import { Attachments } from "./parts.tsx";
import type { Attachment, Conversation, PersonId } from "./model.ts";

function Part({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2.5 p-5">
      <h3 className="text-[13px] font-medium text-fg-2">{title}</h3>
      {children}
    </section>
  );
}

/** What the messages carry apart from their charts. */
const carried = ({ entries }: Conversation): readonly Attachment[] =>
  entries.flatMap((entry) =>
    entry.kind === "message" ? (entry.attached ?? []).filter(({ kind }) => kind !== "answer") : [],
  );

export function Details({
  conversation,
  me,
  onOpen,
  children,
}: {
  readonly conversation: Conversation;
  readonly me: PersonId;
  readonly onOpen: (title: string) => void;
  /** The request, while it waits for this person. */
  readonly children: ReactNode;
}): ReactNode {
  const { source, people } = conversation;
  const items = carried(conversation);
  return (
    <aside
      aria-label="Details"
      className="flex max-h-[45%] min-w-0 shrink-0 flex-col divide-y overflow-y-auto border-t bg-card xl:max-h-none xl:w-80 xl:border-t-0 xl:border-l"
    >
      {children}
      {items.length === 0 ? null : (
        <Part title="Attached">
          <Attachments items={items} me={me} onOpen={onOpen} />
        </Part>
      )}
      {source.kind === "people" ? (
        <Part title="People">
          <ul className="flex flex-col gap-2">
            {people.map((person) => (
              <li key={person} className="flex items-center gap-2.5 text-[13.5px]">
                <Avatar email={PEOPLE[person].email} name={PEOPLE[person].name} size={24} />
                <span className="min-w-0 truncate">
                  {PEOPLE[person].name}
                  {person === me ? <span className="text-fg-3"> (you)</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </Part>
      ) : (
        <Part title={source.kind === "routine" ? "Sent by your routine" : "Sent by your alert"}>
          <button
            type="button"
            onClick={() => {
              onOpen(source.name);
            }}
            className="-mx-2 flex min-w-0 flex-col rounded-control px-2 py-1.5 text-left outline-none hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring"
          >
            <span className="text-[13.5px] font-medium">{source.name}</span>
            {source.kind === "routine" ? (
              <span className="text-[12.5px] text-fg-2">{source.when}</span>
            ) : null}
          </button>
        </Part>
      )}
    </aside>
  );
}
