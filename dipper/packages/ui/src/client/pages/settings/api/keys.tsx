// Every key Dipper reaches other tools with, in one list with one button to add one: to load a
// tool's data (concept/connectors.md#the-key), and for functions to read or to make changes
// (concept/connections.md). What a key is for never changes, so each row says it.
import type { SayOf } from "@dipper/wording";
import { useCallback, useRef, useState, type ReactNode, type RefObject } from "react";
import type { ConnectionList, SourceKey, SourceKeyList } from "@dipper/core/browser";
import { usePageChat } from "../../../page-chat.ts";
import { connectPath } from "../../../navigation/connect-path.ts";
import { navigate } from "../../../navigation/location.tsx";
import { SearchBox } from "../../../components/search-box.tsx";
import { Loaded } from "../../../states/loaded.tsx";
import { Section } from "../parts.tsx";
import { AddKey, type AddKeyProps } from "./add-key.tsx";
import type { SavedConnection } from "./connection-dialog.tsx";
import { ConnectionRows } from "./connections.tsx";
import { SourceKeyRows } from "./source-keys.tsx";
import { useFresh, type Fresh } from "./fresh.ts";
import { LoadingRows } from "./loading.tsx";
import { NewSourceKey, type NewSource } from "./new-source-key.tsx";
import { NEW_SOURCE_KEY } from "./opened.ts";
import type { PartProps } from "./page-state.ts";
import { useFirstOf } from "./row-form.ts";
import { useWording } from "../../../wording/level.tsx";
import { SETTINGS } from "../../../wording/settings.ts";

/** From this many keys on, a field narrows the list. */
const MANY = 8;

interface KeysProps extends PartProps {
  /** The card's heading. */
  readonly title: string;
  /** Whether this person can enter keys for loading here: they signed in as themselves. */
  readonly canEnter: boolean;
  /** Whether this person can build a connector, which developers do in chat. */
  readonly builds: boolean;
}

/** What the agent is asked for a connector the library lacks. */
const buildRequest = (tool: string, say: SayOf<typeof SETTINGS>): string =>
  tool === "" ? say("buildConnector") : say("buildConnectorFor", { tool });

/** The source whose first key is being entered. */
interface Adding {
  readonly source: NewSource;
  readonly turn: number;
}

/** What this person can add a key for loading to, and how they have another connector built. */
function useForLoading(
  list: SourceKeyList | undefined,
  { canEnter, builds }: Pick<KeysProps, "canEnter" | "builds">,
): Pick<AddKeyProps, "sources" | "onBuild"> {
  const say = useWording(SETTINGS);
  const ask = usePageChat()?.ask;
  if (list?.set_up !== true || !canEnter) {
    return { sources: [], onBuild: undefined };
  }
  const onBuild = (tool: string): void => {
    ask?.({ text: buildRequest(tool, say) });
  };
  return { sources: list.others, onBuild: builds && ask !== undefined ? onBuild : undefined };
}

export function KeysSection(props: KeysProps): ReactNode {
  const { api, opened, toast, title } = props;
  const sources = useFresh(useCallback(async () => api.listSourceKeys(), [api]));
  const connections = useFresh(useCallback(async () => api.listConnections(), [api]));
  const [adding, setAdding] = useState<Adding>();
  const add = useRef<HTMLButtonElement>(null);
  const section = useRef<HTMLElement>(null);
  const staying = useFirstOf(add, section);
  const loading = loaded(sources);
  const functions = loaded(connections);
  const forLoading = useForLoading(loading, props);
  const start = (source: NewSource): void => {
    if (source.guided === true) {
      navigate(connectPath(source.source));
      return;
    }
    // A new turn starts over, even for the source whose form is open.
    setAdding((before) => ({ source, turn: (before?.turn ?? 0) + 1 }));
    opened.open(NEW_SOURCE_KEY);
  };
  const save = async (saved: SavedConnection, replace: boolean): Promise<void> => {
    await api.saveConnection({ ...saved, replace });
    await connections.refresh();
    toast(`${saved.title} saved.`, { success: true });
  };
  return (
    <Section
      ref={section}
      title={title}
      aside={
        <AddKey
          {...forLoading}
          functions={functions?.canSave === true}
          taken={idsOf(functions)}
          buttonRef={add}
          onSource={start}
          onSave={async (saved) => save(saved, false)}
        />
      }
    >
      <p className="border-b px-5 py-3.5 text-body text-pretty text-fg-2">
        A key only does what it was added for. One for loading or reading can’t change anything in
        the tool.
      </p>
      {adding !== undefined && opened.id === NEW_SOURCE_KEY ? (
        <NewSourceKey
          {...props}
          key={adding.turn}
          adding={adding.source}
          taken={namesOf(loading?.connections ?? [], adding.source)}
          refresh={sources.refresh}
          onClose={() => {
            opened.close();
            add.current?.focus();
          }}
        />
      ) : null}
      <KeyList {...props} {...{ sources, connections, staying, save }} onAnother={start} />
    </Section>
  );
}

const loaded = <T,>({ load }: Pick<Fresh<T>, "load">): T | undefined =>
  load.state === "loaded" ? load.value : undefined;

/** The names a source's connections have already. */
const namesOf = (connections: readonly SourceKey[], { source }: NewSource): string[] =>
  connections.flatMap((each) =>
    each.source === source && each.connection !== undefined ? [each.connection] : [],
  );

const idsOf = (list: ConnectionList | undefined): string[] =>
  list === undefined ? [] : [...list.connections.map(({ id }) => id), ...list.unreadable];

const countOf = (
  sources: SourceKeyList | undefined,
  connections: ConnectionList | undefined,
): number => (sources?.connections.length ?? 0) + idsOf(connections).length;

interface KeyListProps extends KeysProps {
  readonly sources: Fresh<SourceKeyList>;
  readonly connections: Fresh<ConnectionList>;
  /** Has the focus once a row goes. */
  readonly staying: RefObject<HTMLElement | null>;
  readonly save: (saved: SavedConnection, replace: boolean) => Promise<void>;
  readonly onAnother: (source: NewSource) => void;
}

/** Each part shows as soon as it is read, so one that fails or is slow doesn't hide the other. */
function KeyList({ sources, connections, save, onAnother, ...props }: KeyListProps): ReactNode {
  const count = countOf(loaded(sources), loaded(connections));
  const [typed, setTyped] = useState("");
  const wanted = count > MANY ? typed.trim().toLowerCase() : "";
  const has = (...words: readonly string[]): boolean =>
    words.join(" ").toLowerCase().includes(wanted);
  const loading = matchingSources(loaded(sources), has);
  const functions = matchingConnections(loaded(connections), has);
  const read = sources.load.state === "loaded" && connections.load.state === "loaded";
  return (
    <>
      {count > MANY ? (
        <div className="border-b px-5 py-3">
          <SearchBox label="Find a key" words={typed} onWords={setTyped} className="max-w-72" />
        </div>
      ) : null}
      <div className="divide-y">
        <Loaded load={sources.load} skeleton={<LoadingRows count={4} />}>
          {({ set_up: setUp }) =>
            setUp ? (
              <SourceKeyRows
                {...props}
                keys={loading?.connections ?? []}
                refresh={sources.refresh}
                onAnother={onAnother}
              />
            ) : (
              <Note>
                To load a tool’s data, ask whoever hosts this workspace to set up Dipper Connectors.
                Then you can enter the tool’s key here.
              </Note>
            )
          }
        </Loaded>
        <Loaded load={connections.load} skeleton={<LoadingRows count={2} />}>
          {() =>
            functions === undefined ? null : (
              <ConnectionRows
                {...props}
                list={functions}
                refresh={connections.refresh}
                save={save}
              />
            )
          }
        </Loaded>
        {read && countOf(loading, functions) === 0 ? (
          <Nothing count={count} setUp={loading?.set_up === true} />
        ) : null}
      </div>
    </>
  );
}

type Has = (...words: readonly string[]) => boolean;

const matchingSources = (list: SourceKeyList | undefined, has: Has): SourceKeyList | undefined =>
  list && {
    ...list,
    connections: list.connections.filter(({ label, connection = "", sources }) =>
      has(label, connection, ...sources),
    ),
  };

const matchingConnections = (
  list: ConnectionList | undefined,
  has: Has,
): ConnectionList | undefined =>
  list && {
    ...list,
    connections: list.connections.filter(({ id, title, url }) => has(id, title, url)),
    unreadable: list.unreadable.filter((id) => has(id)),
  };

function Nothing({ count, setUp }: { readonly count: number; readonly setUp: boolean }): ReactNode {
  if (count > 0) {
    return <Note>No key by that name.</Note>;
  }
  return setUp ? <Note>No keys yet. Add one to bring in your first tool’s data.</Note> : null;
}

function Note({ children }: { readonly children: ReactNode }): ReactNode {
  return <p className="px-5 py-6 text-body text-pretty text-fg-3">{children}</p>;
}
