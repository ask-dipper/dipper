// The keys that load data (concept/connectors.md#the-key): where each stands, with its form in place.
import type { SayOf } from "@dipper/wording";
import { listed, type SourceKey } from "@dipper/core/browser";
import {
  DatabaseIcon,
  KeyRoundIcon,
  PencilLineIcon,
  PlusIcon,
  type LucideIcon,
} from "lucide-react";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { DropdownMenuItem } from "../../../../vendor/shadcn/dropdown-menu.tsx";
import { MENU_ITEM } from "../../../components/more-menu.tsx";
import { SourceIcon } from "../../../components/source-icon.tsx";
import { Tag } from "../../../components/tag.tsx";
import { TurnOnData } from "../../../components/turn-on-data.tsx";
import { RenameConnection } from "./rename-connection.tsx";
import { SourceKeyForm } from "./source-key-form.tsx";
import type { NewSource } from "./new-source-key.tsx";
import { EntryRow, KeyStanding, OpenFormButton } from "./entry-row.tsx";
import { sourceKeyText, type Reader } from "./names.ts";
import { sourceKeyForm, turnOnForm } from "./opened.ts";
import type { PartProps } from "./page-state.ts";
import { useFirstOf, useRowForm } from "./row-form.ts";
import { RowMenu, type RowMenuProps } from "./row-menu.tsx";
import { useWording } from "../../../wording/level.tsx";
import { SETTINGS } from "../../../wording/settings.ts";

interface ListProps extends PartProps {
  readonly keys: readonly SourceKey[];
  /** Whether this person can enter keys here: they signed in as themselves. */
  readonly canEnter: boolean;
  /** Whether this person is a developer, who can name a connection. */
  readonly builds: boolean;
  readonly refresh: () => Promise<unknown>;
  readonly onAnother: (source: NewSource) => void;
  /** Has the focus once a row goes. */
  readonly staying: RefObject<HTMLElement | null>;
}

export function SourceKeyRows({ keys, ...props }: ListProps): ReactNode {
  return keys.length === 0 ? null : (
    <ul className="divide-y">
      {keys.map((row) => (
        <SourceKeyRow key={row.file} {...props} row={row} />
      ))}
    </ul>
  );
}

/** Whether what reads the key is on, and what that is when the row's name doesn't say. */
function aboutText({ sources, on, pipe }: SourceKey, say: SayOf<typeof SETTINGS>): string {
  const state = on ? "Turned on" : "Not turned on yet";
  const whose = pipe ? say("ownPipe") : sources.length > 1 ? `For ${listed(sources)}` : undefined;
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

type SourceKeyRowProps = Omit<ListProps, "keys"> & { readonly row: SourceKey };

/** What the row's menu does to the connection, each followed by the list read again. */
function changesOf({
  api,
  row: { source, connection },
  builds,
  refresh,
  toast,
}: SourceKeyRowProps): Pick<SourceKeyMenuProps, "onRemove" | "onRename"> {
  const done = async (said: string): Promise<void> => {
    await refresh();
    toast(said, { success: true });
  };
  return {
    onRemove: async () => {
      await api.removeSourceKey(source, connection);
      await done("Key removed.");
    },
    onRename:
      builds && connection !== undefined
        ? async (name) => {
            await api.nameSourceConnection(source, connection, name);
            await done(name === null ? "Name removed." : `Now called ${name}.`);
          }
        : undefined,
  };
}

/** What this person can do in the row, and the two forms that open under it. */
function useSourceRow({
  opened,
  toast,
  canEnter,
  builds,
  row,
  refresh,
  staying,
}: SourceKeyRowProps) {
  const { connection, label, on, key, file } = row;
  const form = useRowForm(opened, sourceKeyForm(file));
  const turnOn = useRowForm(opened, turnOnForm(file));
  const after = useFirstOf(form.button, turnOn.button, staying);
  // A connection's tables are chosen in chat, and a pipe is on once it is published.
  const picks = builds && !row.pipe && connection === undefined;
  const saved = async (here: () => boolean): Promise<void> => {
    await refresh();
    form.setNote(on ? undefined : nextStep(row, builds));
    if (here()) {
      form.close();
      if (picks && !on) {
        opened.open(turnOnForm(file));
      }
    }
    toast(`${label} key saved.`, { success: true });
  };
  return { form, turnOn, after, editable: row.form && canEnter, picks: picks && key.set, saved };
}

type RowState = ReturnType<typeof useSourceRow>;

/** The next thing to do: turn it on once its key is saved, or else change its key. */
function RowButton({ row, state }: { readonly row: SourceKey; readonly state: RowState }) {
  const { form, turnOn, editable, picks } = state;
  if (picks && !row.on) {
    return <OpenFormButton form={turnOn} label="Turn on" name={row.label} quiet={false} />;
  }
  return editable ? (
    <OpenFormButton
      form={form}
      label={row.key.set ? "Replace key" : "Add key"}
      name={row.label}
      quiet={row.key.set}
    />
  ) : null;
}

/** The form that is open under the row, if one is. */
function RowForms({ state, ...props }: SourceKeyRowProps & { readonly state: RowState }) {
  const { api, opened, toast, refresh, row } = props;
  const { source, connection, label, file } = row;
  const { form, turnOn, after, editable, picks, saved } = state;
  if (form.open && editable) {
    return (
      <SourceKeyForm
        {...{ api, source, connection, toast }}
        name={label}
        onSaved={saved}
        onCancel={form.cancel}
      />
    );
  }
  return turnOn.open && picks ? (
    <TurnOnData
      {...{ api, file, toast }}
      name={label}
      onTurnedOn={refresh}
      onClose={() => {
        opened.close();
        after.current?.focus();
      }}
    />
  ) : null;
}

function SourceKeyRow(props: SourceKeyRowProps): ReactNode {
  const say = useWording(SETTINGS);
  const { opened, reader, row, onAnother } = props;
  const state = useSourceRow(props);
  const { editable, picks } = state;
  // Whichever of the two the row's button doesn't open is in its menu.
  const other = !picks
    ? undefined
    : row.on
      ? { icon: DatabaseIcon, label: "Turn on more data…", form: turnOnForm(row.file) }
      : editable
        ? { icon: KeyRoundIcon, label: "Replace key…", form: sourceKeyForm(row.file) }
        : undefined;
  return (
    <EntryRow
      icon={<SourceIcon kind={row.pipe ? "pipe" : "library"} name={row.connector ?? row.source} />}
      name={row.label}
      tags={<Tag>Loads data</Tag>}
      about={aboutText(row, say)}
      note={state.form.note}
      standing={<Standing row={row} reader={reader} />}
      actions={
        <>
          <RowButton row={row} state={state} />
          <SourceKeyMenu
            row={row}
            editable={editable}
            after={state.after}
            onAnother={onAnother}
            {...changesOf(props)}
          >
            {other === undefined ? null : (
              <Item
                icon={other.icon}
                onSelect={() => {
                  opened.open(other.form);
                }}
              >
                {other.label}
              </Item>
            )}
          </SourceKeyMenu>
        </>
      }
    >
      <RowForms {...props} state={state} />
    </EntryRow>
  );
}

/** What is left once a key is saved for something that isn't on. */
function nextStep({ connection, label }: SourceKey, builds: boolean): string | undefined {
  if (!builds) {
    return `Next, a developer turns ${label} on.`;
  }
  return connection === undefined ? undefined : `Next, ask Dipper in chat to turn ${label} on.`;
}

interface SourceKeyMenuProps {
  readonly row: SourceKey;
  readonly editable: boolean;
  /** Has the focus once the menu goes with the key, or the row does. */
  readonly after: RefObject<HTMLElement | null>;
  readonly onAnother: (source: NewSource) => void;
  /** The menu's first item, when the row has one of its own. */
  readonly children: ReactNode;
  readonly onRemove: () => Promise<void>;
  /** For a connection this person can name. */
  readonly onRename: ((name: string | null) => Promise<void>) | undefined;
}

const removalOf = (on: boolean, onRemove: () => Promise<void>): RowMenuProps["remove"] => ({
  effect: "Data that is already loaded stays.",
  // A source that is on needs its key to load.
  first: on ? "Turn the source off first" : undefined,
  onRemove,
});

function SourceKeyMenu(props: SourceKeyMenuProps): ReactNode {
  const { row, editable, after, onAnother, onRemove, onRename } = props;
  const { source, source_label: sourceLabel, connection, label, on, key } = row;
  // The form opens over the list once the menu has closed, so it can take the focus and be seen.
  const another = useRef(false);
  const menu = useRef<HTMLButtonElement>(null);
  const [naming, setNaming] = useState(false);
  return (
    <>
      <RowMenu
        menuRef={menu}
        name={label}
        after={after}
        onCloseAutoFocus={(event) => {
          if (another.current) {
            event.preventDefault();
            another.current = false;
            onAnother({ source, label: sourceLabel, connections: true });
          }
        }}
        remove={key.set ? removalOf(on, onRemove) : undefined}
      >
        {props.children}
        {onRename === undefined ? null : (
          <Item
            icon={PencilLineIcon}
            onSelect={() => {
              setNaming(true);
            }}
          >
            Rename connection…
          </Item>
        )}
        {editable && connection !== undefined ? (
          <Item
            icon={PlusIcon}
            onSelect={() => {
              another.current = true;
            }}
          >
            Add another connection…
          </Item>
        ) : null}
      </RowMenu>
      {naming && onRename !== undefined ? (
        <RenameConnection
          row={row}
          onRename={onRename}
          onClose={() => {
            setNaming(false);
          }}
          returnFocusTo={menu}
        />
      ) : null}
    </>
  );
}

interface ItemProps {
  readonly icon: LucideIcon;
  readonly onSelect: () => void;
  readonly children: ReactNode;
}

function Item({ icon: Icon, onSelect, children }: ItemProps): ReactNode {
  return (
    <DropdownMenuItem className={MENU_ITEM} onSelect={onSelect}>
      <Icon className="size-4" />
      {children}
    </DropdownMenuItem>
  );
}
