// The keys that load data (concept/connectors.md#the-key): where each stands, with its form in place.
import { listed, type SourceKey } from "@dipper/core/browser";
import { PlusIcon } from "lucide-react";
import { useRef, type ReactNode, type RefObject } from "react";
import { DropdownMenuItem } from "../../../../vendor/shadcn/dropdown-menu.tsx";
import { MENU_ITEM } from "../../../components/more-menu.tsx";
import { SourceIcon } from "../../../components/source-icon.tsx";
import { Tag } from "../../../components/tag.tsx";
import { ConnectionKeyForm } from "./connection-form.tsx";
import type { NewSource } from "./new-connection.tsx";
import { EntryRow, KeyStanding, OpenFormButton } from "./entry-row.tsx";
import { sourceKeyText, type Reader } from "./names.ts";
import { connectionForm } from "./opened.ts";
import type { PartProps } from "./page-state.ts";
import { useFirstOf, useRowForm } from "./row-form.ts";
import { RowMenu } from "./row-menu.tsx";

interface ListProps extends PartProps {
  readonly connections: readonly SourceKey[];
  /** Whether this person can enter keys here: they signed in as themselves. */
  readonly canEnter: boolean;
  readonly refresh: () => Promise<unknown>;
  readonly onAnother: (source: NewSource) => void;
  /** Has the focus once a row goes. */
  readonly staying: RefObject<HTMLElement | null>;
}

export function ConnectionRows({ connections, ...props }: ListProps): ReactNode {
  return connections.length === 0 ? null : (
    <ul className="divide-y">
      {connections.map((connection) => (
        <ConnectionRow key={connection.file} {...props} connection={connection} />
      ))}
    </ul>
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

type ConnectionRowProps = Omit<ListProps, "connections"> & { readonly connection: SourceKey };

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
      tags={<Tag>Loads data</Tag>}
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
          {...{ api, source, connection, toast }}
          name={label}
          onSaved={saved}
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
