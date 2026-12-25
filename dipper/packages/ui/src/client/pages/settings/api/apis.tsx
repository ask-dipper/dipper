// The outside APIs that functions reach (concept/connections.md): each one's address, who saved its
// key, and the form that saves one. A key goes from the field to the command, and never comes back.
import type { ConnectionList, ConnectionView } from "@dipper/core/browser";
import { PencilIcon, PlusIcon } from "lucide-react";
import { useCallback, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import { DropdownMenuItem } from "../../../../vendor/shadcn/dropdown-menu.tsx";
import { MENU_ITEM } from "../../../components/more-menu.tsx";
import { SourceIcon } from "../../../components/source-icon.tsx";
import { Loaded } from "../../../states/loaded.tsx";
import { Section } from "../parts.tsx";
import { ApiDialog, type SavedApi } from "./api-dialog.tsx";
import { EntryRow, KeyStanding } from "./entry-row.tsx";
import { useFresh } from "./fresh.ts";
import { LoadingRows } from "./loading.tsx";
import { hostOf, savedText } from "./names.ts";
import type { PartProps } from "./page-state.ts";
import { RowMenu } from "./row-menu.tsx";

type ApisProps = Omit<PartProps, "opened">;

export function ApisSection(props: ApisProps): ReactNode {
  const { api, toast } = props;
  const { load, refresh } = useFresh(useCallback(async () => api.listApis(), [api]));
  const [adding, setAdding] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  const list = load.state === "loaded" ? load.value : undefined;
  const taken = [...(list?.connections.map(({ id }) => id) ?? []), ...(list?.unreadable ?? [])];
  const save = async (saved: SavedApi, replace: boolean): Promise<void> => {
    await api.saveApi({ ...saved, replace });
    await refresh();
    toast(`${saved.title} saved.`, { success: true });
  };
  const remove = async (id: string): Promise<void> => {
    await api.removeApi(id);
    await refresh();
    toast("Key removed.", { success: true });
  };
  return (
    <Section
      title="Outside APIs"
      aside={
        list?.canSave === true ? (
          <Button
            ref={add}
            size="sm"
            variant="ghost"
            className="-my-1 text-label text-fg-2"
            onClick={() => {
              setAdding(true);
            }}
          >
            <PlusIcon />
            Add API
          </Button>
        ) : undefined
      }
    >
      <p className="border-b px-5 py-3.5 text-body text-pretty text-fg-2">
        Functions can use these with a key they never see. A key for reading can’t change anything,
        and one for making changes is a separate key.
      </p>
      <Loaded load={load} skeleton={<LoadingRows count={2} />}>
        {(value) => <Apis {...props} list={value} save={save} remove={remove} addRef={add} />}
      </Loaded>
      {adding ? (
        <ApiDialog
          saved={undefined}
          taken={taken}
          returnFocusTo={add}
          onSave={async (saved) => save(saved, false)}
          onClose={() => {
            setAdding(false);
          }}
        />
      ) : null}
    </Section>
  );
}

interface ListProps extends ApisProps {
  readonly list: ConnectionList;
  readonly save: (saved: SavedApi, replace: boolean) => Promise<void>;
  readonly remove: (id: string) => Promise<void>;
  /** Add API, which has the focus once a row goes. */
  readonly addRef: RefObject<HTMLButtonElement | null>;
}

function Apis({ list, ...props }: ListProps): ReactNode {
  if (list.connections.length === 0 && list.unreadable.length === 0) {
    return <p className="px-5 py-6 text-body text-pretty text-fg-3">None yet.</p>;
  }
  return (
    <ul className="divide-y">
      {list.connections.map((each) => (
        <ApiRow key={each.id} {...props} id={each.id} saved={each} canSave={list.canSave} />
      ))}
      {list.unreadable.map((id) => (
        <ApiRow key={id} {...props} id={id} saved={undefined} canSave={list.canSave} />
      ))}
    </ul>
  );
}

/** Who may use one that makes changes. Anyone may use one that reads. */
function doesText({ changes, users }: ConnectionView): string {
  if (changes !== true) {
    return "Reads";
  }
  const named = (users?.people.length ?? 0) + (users?.groups.length ?? 0);
  return named === 0
    ? "Makes changes, for developers and admins"
    : `Makes changes, for developers, admins and ${String(named)} named by an admin`;
}

function aboutText(connection: ConnectionView): string {
  const { url, usedBy } = connection;
  const [first] = usedBy;
  const users =
    first === undefined
      ? "No function uses it yet"
      : usedBy.length === 1
        ? `Used by ${first}`
        : `Used by ${String(usedBy.length)} functions`;
  return `${hostOf(url)} · ${doesText(connection)} · ${users}`;
}

interface ApiRowProps extends Omit<ListProps, "list"> {
  readonly id: string;
  /** Unset when its key can't be opened any more, and then its address can't be either. */
  readonly saved: ConnectionView | undefined;
  readonly canSave: boolean;
}

function Standing({ saved, reader }: Pick<ApiRowProps, "saved" | "reader">): ReactNode {
  return saved === undefined ? (
    <KeyStanding standing="unreadable">No longer works. The server’s secret changed.</KeyStanding>
  ) : (
    <KeyStanding standing="saved">
      {savedText({ setBy: saved.savedBy, setAt: saved.savedAt }, reader)}
    </KeyStanding>
  );
}

function ApiRow({ id, saved, canSave, reader, save, remove, addRef }: ApiRowProps): ReactNode {
  const [editing, setEditing] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  const name = saved?.title ?? id;
  const used = saved !== undefined && saved.usedBy.length > 0;
  return (
    <>
      <EntryRow
        icon={<SourceIcon kind="library" name={id} />}
        name={name}
        about={saved === undefined ? "Save it again to use it" : aboutText(saved)}
        standing={<Standing saved={saved} reader={reader} />}
        actions={
          canSave ? (
            <RowMenu
              name={name}
              menuRef={menu}
              after={addRef}
              remove={{
                effect: used
                  ? "The functions that use it stop working."
                  : "Dipper forgets its address too.",
                onRemove: async () => remove(id),
              }}
            >
              <DropdownMenuItem
                className={MENU_ITEM}
                onSelect={() => {
                  setEditing(true);
                }}
              >
                <PencilIcon className="size-4" />
                Edit or replace key…
              </DropdownMenuItem>
            </RowMenu>
          ) : null
        }
      />
      {editing ? (
        <ApiDialog
          saved={saved ?? { id }}
          taken={[]}
          returnFocusTo={menu}
          onSave={async (changed) => save(changed, true)}
          onClose={() => {
            setEditing(false);
          }}
        />
      ) : null}
    </>
  );
}
