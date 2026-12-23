// The key of each data connection (concept/connectors.md#the-key): where it stands, with its form in
// place, and the sources a key can be added for.
import { listed, type SourceKey, type SourceKeyList } from "@dipper/core/browser";
import { PlusIcon } from "lucide-react";
import { useCallback, useRef, useState, type ReactNode, type RefObject } from "react";
import { DropdownMenuItem } from "../../../../vendor/shadcn/dropdown-menu.tsx";
import { MENU_ITEM } from "../../../components/more-menu.tsx";
import { SearchBox } from "../../../components/search-box.tsx";
import { SourceIcon } from "../../../components/source-icon.tsx";
import { Loaded } from "../../../states/loaded.tsx";
import { Section } from "../parts.tsx";
import { ConnectionKeyForm } from "./connection-form.tsx";
import { LoadingRows } from "./loading.tsx";
import { AddConnection, NewConnection, type NewSource } from "./new-connection.tsx";
import { EntryRow, KeyStanding, OpenFormButton } from "./entry-row.tsx";
import { useFresh } from "./fresh.ts";
import { sourceKeyText, type Reader } from "./names.ts";
import { connectionForm, NEW_CONNECTION } from "./opened.ts";
import type { PartProps } from "./page-state.ts";
import { useFirstOf, useRowForm } from "./row-form.ts";
import { RowMenu } from "./row-menu.tsx";

/** From this many connections on, a field narrows the list. */
const MANY = 8;

export interface ConnectionsProps extends PartProps {
  /** Whether this person can enter keys here: they signed in as themselves. */
  readonly canEnter: boolean;
}

export function ConnectionsSection(props: ConnectionsProps): ReactNode {
  const { api, opened, canEnter } = props;
  const { load, refresh } = useFresh(useCallback(async () => api.listSourceKeys(), [api]));
  const [adding, setAdding] = useState<{ readonly source: NewSource; readonly turn: number }>();
  const add = useRef<HTMLButtonElement>(null);
  const section = useRef<HTMLElement>(null);
  const staying = useFirstOf(add, section);
  const list = load.state === "loaded" ? load.value : undefined;
  const start = (source: NewSource): void => {
    // A new turn starts over, even for the source whose form is open.
    setAdding((before) => ({ source, turn: (before?.turn ?? 0) + 1 }));
    opened.open(NEW_CONNECTION);
  };
  return (
    <Section
      ref={section}
      title="Data connections"
      aside={
        list?.set_up === true && canEnter && list.others.length > 0 ? (
          <AddConnection others={list.others} buttonRef={add} onPick={start} />
        ) : undefined
      }
    >
      {adding !== undefined && opened.id === NEW_CONNECTION ? (
        <NewConnection
          {...props}
          key={adding.turn}
          adding={adding.source}
          taken={namesOf(list?.connections ?? [], adding.source)}
          refresh={refresh}
          onClose={() => {
            opened.close();
            add.current?.focus();
          }}
        />
      ) : null}
      <Loaded load={load} skeleton={<LoadingRows count={4} />}>
        {(value) => (
          <Connections
            {...props}
            list={value}
            refresh={refresh}
            onAnother={start}
            staying={staying}
          />
        )}
      </Loaded>
    </Section>
  );
}

/** The names a source's connections have already. */
const namesOf = (connections: readonly SourceKey[], { source }: NewSource): string[] =>
  connections.flatMap((each) =>
    each.source === source && each.connection !== undefined ? [each.connection] : [],
  );

interface ListProps extends ConnectionsProps {
  readonly list: SourceKeyList;
  readonly refresh: () => Promise<unknown>;
  readonly onAnother: (source: NewSource) => void;
  /** Has the focus once a row goes. */
  readonly staying: RefObject<HTMLElement | null>;
}

function Empty({ children }: { readonly children: string }): ReactNode {
  return <p className="px-5 py-6 text-[13.5px] text-pretty text-fg-3">{children}</p>;
}

function Connections({ list, ...props }: ListProps): ReactNode {
  const [typed, setTyped] = useState("");
  if (!list.set_up) {
    return (
      <Empty>
        Data sources aren’t set up in this workspace yet. Whoever hosts Dipper connects Pipelines
        first, and then each connection’s key goes here.
      </Empty>
    );
  }
  if (list.connections.length === 0) {
    return <Empty>No connections yet. Add one to bring in your first source.</Empty>;
  }
  const wanted = typed.trim().toLowerCase();
  const shown = list.connections.filter(({ label, sources }) =>
    [label, ...sources].join(" ").toLowerCase().includes(wanted),
  );
  return (
    <>
      {list.connections.length > MANY ? (
        <div className="border-b px-5 py-3">
          <SearchBox
            label="Find a connection"
            words={typed}
            onWords={setTyped}
            className="max-w-72"
          />
        </div>
      ) : null}
      {shown.length === 0 ? <Empty>No connection by that name.</Empty> : null}
      <ul className="divide-y">
        {shown.map((connection) => (
          <ConnectionRow key={connection.file} {...props} connection={connection} />
        ))}
      </ul>
    </>
  );
}

/** Whether what reads the key is on, and what that is when the row's name doesn't say. */
function aboutText({ sources, on, pipe }: SourceKey): string {
  const state = on ? "Turned on" : "Not turned on yet";
  const whose = pipe ? "Your own pipe" : sources.length > 1 ? `For ${listed(sources)}` : undefined;
  return whose === undefined ? state : `${state} · ${whose}`;
}

function Standing({
  row: { key, form },
  reader,
}: {
  readonly row: SourceKey;
  readonly reader: Reader;
}): ReactNode {
  const standing = key.set ? (key.setBy === undefined ? "server" : "saved") : "none";
  return <KeyStanding standing={standing}>{sourceKeyText(key, form, reader)}</KeyStanding>;
}

type ConnectionRowProps = Omit<ListProps, "list"> & { readonly connection: SourceKey };

function ConnectionRow(props: ConnectionRowProps): ReactNode {
  const { api, opened, reader, toast, canEnter, connection: row, refresh, onAnother } = props;
  const { source, connection, label, on, key } = row;
  const form = useRowForm(opened, connectionForm(row.file));
  const after = useFirstOf(form.button, props.staying);
  const editable = row.form && canEnter;
  const saved = async (here: () => boolean): Promise<void> => {
    await refresh();
    form.setNote(on ? undefined : `Next, ask Dipper in chat to turn ${label} on.`);
    if (here()) {
      form.close();
    }
    toast(`${label} key saved.`, { success: true });
  };
  const remove = async (): Promise<void> => {
    await api.removeSourceKey(source, connection);
    await refresh();
    toast("Key removed.", { success: true });
  };
  return (
    <EntryRow
      icon={<SourceIcon kind={row.pipe ? "pipe" : "library"} name={row.connector ?? source} />}
      name={label}
      about={aboutText(row)}
      note={form.note}
      standing={<Standing row={row} reader={reader} />}
      actions={
        <>
          {editable ? (
            <OpenFormButton
              form={form}
              label={key.set ? "Replace key" : "Add key"}
              name={label}
              quiet={key.set}
            />
          ) : null}
          <ConnectionMenu
            row={row}
            editable={editable}
            after={after}
            onAnother={onAnother}
            onRemove={remove}
          />
        </>
      }
    >
      {form.open && editable ? (
        <ConnectionKeyForm
          api={api}
          name={label}
          source={source}
          connection={connection}
          onSaved={saved}
          toast={toast}
          onCancel={form.cancel}
        />
      ) : null}
    </EntryRow>
  );
}

interface ConnectionMenuProps {
  readonly row: SourceKey;
  readonly editable: boolean;
  /** Has the focus once the menu goes with the key, or the row does. */
  readonly after: RefObject<HTMLElement | null>;
  readonly onAnother: (source: NewSource) => void;
  readonly onRemove: () => Promise<void>;
}

function ConnectionMenu(props: ConnectionMenuProps): ReactNode {
  const { row, editable, after, onAnother, onRemove } = props;
  const { source, source_label: sourceLabel, connection, label, on, key } = row;
  // The form opens over the list once the menu has closed, so it can take the focus and be seen.
  const another = useRef(false);
  return (
    <RowMenu
      name={label}
      after={after}
      onCloseAutoFocus={(event) => {
        if (another.current) {
          event.preventDefault();
          another.current = false;
          onAnother({ source, label: sourceLabel, connections: true });
        }
      }}
      remove={
        key.set
          ? {
              effect: "Data that is already loaded stays.",
              // A source that is on needs its key to load.
              first: on ? "Turn the source off first" : undefined,
              onRemove,
            }
          : undefined
      }
    >
      {editable && connection !== undefined ? (
        <DropdownMenuItem
          className={MENU_ITEM}
          onSelect={() => {
            another.current = true;
          }}
        >
          <PlusIcon className="size-4" />
          Add another connection…
        </DropdownMenuItem>
      ) : null}
    </RowMenu>
  );
}
