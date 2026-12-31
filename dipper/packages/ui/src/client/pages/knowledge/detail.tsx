// One entry beside the list: its whole text, where it came from, when Dipper reads it, what changed
// in it, and ways to put it right. Developers and admins also get the entry as Dipper keeps it.
import type { AppSummary, ContextDocument, NoteView } from "@dipper/core/browser";
import { XIcon } from "lucide-react";
import { useCallback, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Session } from "../../api.ts";
import { CARD } from "../../components/card-style.ts";
import { More } from "../../components/more.tsx";
import { Tag } from "../../components/tag.tsx";
import type { Clock } from "../../data/clock.ts";
import type { KnowledgeEntry } from "../../data/knowledge-link.ts";
import { memberLabel } from "../../data/member-label.ts";
import { useLoad } from "../../data/load.ts";
import { Loaded } from "../../states/loaded.tsx";
import { NoteActions, OtherActions, type ActionsApi } from "./actions.tsx";
import { EntryText } from "./changes.tsx";
import { audienceWords, deliveryOf, deliveryWords } from "./delivery.ts";
import { aboutWords, fromWords, KINDS, USES, whenWords, writerOf } from "./entries.ts";
import { History, type HistoryApi } from "./history.tsx";
import { EventNotes, type EventNotesApi } from "./event-notes.tsx";

export type DetailApi = ActionsApi & HistoryApi & EventNotesApi;

interface PanelProps {
  readonly api: DetailApi;
  readonly session: Session;
  readonly builder: boolean;
  readonly clock: Clock;
  readonly apps: readonly AppSummary[];
  /** Topics other entries have, offered while the person types. */
  readonly topics: readonly string[];
  /** Counts the changes made on the page, each of which reads the entry again. */
  readonly again: number;
  readonly onOpen: (entry: KnowledgeEntry) => void;
  readonly onTopic: (topic: string) => void;
  /** Reads the list and the entry again after a change. */
  readonly onChanged: () => void;
  readonly onClose: () => void;
}

interface EntryProps extends PanelProps {
  readonly entry: ContextDocument;
}

function Fact({ name, children }: { readonly name: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-caption font-medium text-fg-3">{name}</h3>
      <div className="text-label wrap-anywhere text-foreground">{children}</div>
    </div>
  );
}

function OpenLink({
  children,
  onClick,
}: {
  readonly children: ReactNode;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-left font-medium wrap-anywhere text-foreground underline underline-offset-2 hover:text-fg-2"
    >
      {children}
    </button>
  );
}

/** The panel every entry opens in, a draft's too. */
function Panel({
  label,
  tag,
  title,
  onClose,
  children,
}: {
  readonly label: string;
  readonly tag: string;
  readonly title?: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <aside
      aria-label={label}
      className={cn(CARD, "flex min-w-0 flex-col gap-4 p-5 max-lg:order-first")}
    >
      <div className="flex items-center justify-between">
        <Tag>{tag}</Tag>
        <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}>
          <XIcon aria-hidden />
        </Button>
      </div>
      {title === undefined ? null : (
        <h2 className="text-lead font-semibold wrap-anywhere text-foreground">{title}</h2>
      )}
      {children}
    </aside>
  );
}

/** Whether this is what Dipper goes by today, with nothing said against it. */
const holds = ({ state, supersededBy, corrected }: ContextDocument): boolean =>
  state === "published" && supersededBy === undefined && corrected !== true;

/** What no longer holds, first, so nobody reads on without knowing. */
function Standing(props: EntryProps): ReactNode {
  const { entry, onOpen } = props;
  const { id, state, supersededBy, corrected, note } = entry;
  return (
    <div className="flex flex-col gap-2 rounded-control bg-warning-bg px-3 py-2.5 text-label text-foreground">
      {state === "replaced" ? (
        <p>
          This is an earlier version.{" "}
          <OpenLink
            onClick={() => {
              onOpen({ id });
            }}
          >
            See it as it is today
          </OpenLink>
        </p>
      ) : null}
      {state === "withdrawn" ? <p>This was removed, so Dipper no longer uses it.</p> : null}
      {supersededBy === undefined ? null : (
        <p>
          Another entry took its place:{" "}
          <OpenLink
            onClick={() => {
              onOpen({ id: supersededBy });
            }}
          >
            {note?.supersededBy?.title ?? "Open it"}
          </OpenLink>
        </p>
      )}
      {corrected === true ? <Corrections {...props} /> : null}
    </div>
  );
}

function Corrections({ entry: { note }, session, onOpen }: EntryProps): ReactNode {
  return (
    <div>
      <p>Someone corrected this. Read the correction with it.</p>
      <ul>
        {(note?.correctedBy ?? []).map(({ id, revision, title, author }) => (
          <li key={revision}>
            <OpenLink
              onClick={() => {
                onOpen({ id: `note:${id}` });
              }}
            >
              {title}
            </OpenLink>{" "}
            by {writerOf(author, session.current)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Topics({ entry: { topics }, onTopic }: EntryProps): ReactNode {
  return topics.length === 0 ? null : (
    <Fact name="Topics">
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {topics.map((topic) => (
          <OpenLink
            key={topic}
            onClick={() => {
              onTopic(topic);
            }}
          >
            {topic}
          </OpenLink>
        ))}
      </div>
    </Fact>
  );
}

/** What only an event has: who it is for, and a page about it. */
function EventFacts({ entry: { event } }: EntryProps): ReactNode {
  const scope = Object.entries(event?.scope ?? {});
  return (
    <>
      {scope.length === 0 ? null : (
        <Fact name="Only for">
          {scope.map(([name, values]) => `${memberLabel(name)}: ${values.join(", ")}`).join("; ")}
        </Fact>
      )}
      {event?.link === undefined ? null : (
        <Fact name="More about it">
          <a
            className="underline underline-offset-2"
            href={event.link}
            target="_blank"
            rel="noreferrer"
          >
            {event.link}
          </a>
        </Fact>
      )}
    </>
  );
}

/** What a note has beside its words: what backs it up, and the note it corrects. */
function NoteFacts({ entry, session, onOpen }: EntryProps): ReactNode {
  const { evidenceLabels = [], corrects } = entry.note ?? {};
  const { corrects: corrected } = entry;
  return (
    <>
      {evidenceLabels.length === 0 ? null : (
        <Fact name="Backed up by">{evidenceLabels.join(", ")}</Fact>
      )}
      {corrects === undefined || corrected === undefined ? null : (
        <Fact name="Corrects">
          <OpenLink
            onClick={() => {
              onOpen({ id: corrected, revision: corrects.revision });
            }}
          >
            {corrects.title}
          </OpenLink>{" "}
          by {writerOf(corrects.author, session.current)}
        </Fact>
      )}
    </>
  );
}

/** An entry anyone who can open what it is about can read has nothing to say here. */
const Readers = ({
  audience,
}: {
  readonly audience: ContextDocument["audience"] | undefined;
}): ReactNode =>
  audience === undefined ? null : (
    <Fact name="Who can read it">Only {audienceWords(audience)}</Fact>
  );

const usedWords = ({ activation, alwaysFor }: ContextDocument): string =>
  activation === "automatic"
    ? USES.automatic.long
    : deliveryWords(deliveryOf({ activation, alwaysFor }));

function Facts(props: EntryProps): ReactNode {
  const { entry, session, clock, apps } = props;
  const when = whenWords(entry, clock);
  const from = fromWords(entry, session.current, clock);
  return (
    <>
      {when === undefined ? null : <Fact name="When">{when}</Fact>}
      <Fact name="About">{aboutWords(entry, apps)}</Fact>
      <Topics {...props} />
      {entry.aliases.length === 0 ? null : (
        <Fact name="Also called">{entry.aliases.join(", ")}</Fact>
      )}
      <EventFacts {...props} />
      <NoteFacts {...props} />
      {entry.summary === undefined ? null : (
        <Fact name="Short version, which Dipper may read instead">{entry.summary}</Fact>
      )}
      {from === "" ? null : (
        <Fact name="From">
          {from}
          {entry.source === "" || entry.author === undefined ? null : (
            <span className="block text-caption text-fg-3">{entry.source}</span>
          )}
        </Fact>
      )}
      <Readers audience={entry.audience} />
      <Fact name="When Dipper reads it">{usedWords(entry)}</Fact>
    </>
  );
}

function Actions(props: EntryProps): ReactNode {
  const { entry } = props;
  // An earlier version is there to read. What is wrong is put right in the one that holds today.
  if (entry.state !== "published" || entry.supersededBy !== undefined) {
    return null;
  }
  return entry.note === undefined ? (
    <OtherActions {...props} />
  ) : (
    <NoteActions key={entry.revision} {...props} note={entry.note} />
  );
}

function Entry(props: EntryProps): ReactNode {
  const { api, entry, session, builder, clock, again, onOpen, onClose } = props;
  const { one } = KINDS[entry.type];
  return (
    <Panel label={one} tag={one} title={entry.title} onClose={onClose}>
      {holds(entry) ? null : <Standing {...props} />}
      {entry.description === undefined ? null : (
        <p className="text-body wrap-anywhere text-foreground">{entry.description}</p>
      )}
      {entry.text.trim() === "" ? null : <EntryText text={entry.text} />}
      <Actions {...props} />
      {entry.type === "event" && entry.state === "published" ? (
        <EventNotes {...{ api, entry, session, again, onOpen }} onAdded={props.onChanged} />
      ) : null}
      <Facts {...props} />
      <More label="What changed">
        <History {...{ api, clock, again, onOpen }} id={entry.id} me={session.current} />
      </More>
      {builder ? (
        <More label="Raw entry">
          <pre className="max-h-80 overflow-auto rounded-chip bg-sunken p-3 font-mono text-caption whitespace-pre-wrap wrap-anywhere text-fg-2">
            {JSON.stringify(entry, null, 2)}
          </pre>
        </More>
      ) : null}
    </Panel>
  );
}

/** Opens an entry, or one exact version of it, whether or not the list shows it. */
export function Detail({
  open: { id, revision },
  ...props
}: PanelProps & { readonly open: KnowledgeEntry }): ReactNode {
  const { api, again, onClose } = props;
  const load = useLoad(
    useCallback(async () => api.getContext(id, revision), [api, id, revision]),
    { again },
  );
  if (load.state === "loaded") {
    return <Entry {...props} entry={load.value} />;
  }
  return (
    <Panel label="Entry" tag="Entry" onClose={onClose}>
      {load.state === "failed" && load.code === "not_found" ? (
        <p className="text-body text-fg-2">This entry isn’t here any more, or you can’t open it.</p>
      ) : (
        <Loaded load={load}>{() => null}</Loaded>
      )}
    </Panel>
  );
}

/** A note only its author can read. Dipper doesn't go by it until they share it. */
export function DraftDetail({
  draft,
  ...props
}: PanelProps & { readonly draft: NoteView }): ReactNode {
  const { apps, onClose } = props;
  const { title, text, subjects, topics = [], aliases = [] } = draft;
  return (
    <Panel label="Draft" tag="Draft, only you can see it" title={title} onClose={onClose}>
      <EntryText text={text} />
      <NoteActions {...props} note={draft} />
      <Fact name="About">{aboutWords({ type: "note", subjects }, apps)}</Fact>
      {topics.length === 0 ? null : <Fact name="Topics">{topics.join(", ")}</Fact>}
      {aliases.length === 0 ? null : <Fact name="Also called">{aliases.join(", ")}</Fact>}
      <Readers audience={draft.audience} />
      <Fact name="When it’s shared">{deliveryWords(deliveryOf(draft))}</Fact>
    </Panel>
  );
}
