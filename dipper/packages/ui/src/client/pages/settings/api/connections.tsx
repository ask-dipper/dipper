// The keys functions reach other tools with (concept/connections.md): each one's address, who saved
// it, and the form that changes it. A key goes from the field to the command, and never comes back.
import type { SayOf } from "@dipper/wording";
import type { ConnectionList, ConnectionView } from "@dipper/core/browser";
import { PencilIcon } from "lucide-react";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { DropdownMenuItem } from "../../../../vendor/shadcn/dropdown-menu.tsx";
import { MENU_ITEM } from "../../../components/more-menu.tsx";
import { SourceIcon } from "../../../components/source-icon.tsx";
import { Tag } from "../../../components/tag.tsx";
import { ConnectionDialog, type SavedConnection } from "./connection-dialog.tsx";
import { EntryRow, KeyStanding } from "./entry-row.tsx";
import { hostOf, savedText } from "./names.ts";
import type { PartProps } from "./page-state.ts";
import { RowMenu } from "./row-menu.tsx";
import { useWording } from "../../../wording/level.tsx";
import { SETTINGS } from "../../../wording/settings.ts";

interface ListProps extends Pick<PartProps, "api" | "reader" | "toast"> {
  readonly list: ConnectionList;
  readonly refresh: () => Promise<unknown>;
  readonly save: (saved: SavedConnection, replace: boolean) => Promise<void>;
  /** Has the focus once a row goes. */
  readonly staying: RefObject<HTMLElement | null>;
}

export function ConnectionRows({ list, ...props }: ListProps): ReactNode {
  if (list.connections.length === 0 && list.unreadable.length === 0) {
    return null;
  }
  return (
    <ul className="divide-y">
      {list.connections.map((each) => (
        <ConnectionRow key={each.id} {...props} id={each.id} saved={each} canSave={list.canSave} />
      ))}
      {list.unreadable.map((id) => (
        <ConnectionRow key={id} {...props} id={id} saved={undefined} canSave={list.canSave} />
      ))}
    </ul>
  );
}

/** Who may use one that makes changes. Anyone may use one that reads. */
function whoText({ changes, users }: ConnectionView): string[] {
  if (changes !== true) {
    return [];
  }
  const named = (users?.people.length ?? 0) + (users?.groups.length ?? 0);
  return [
    named === 0
      ? "For developers and admins"
      : `For developers, admins and ${String(named)} named by an admin`,
  ];
}

function aboutText(connection: ConnectionView, say: SayOf<typeof SETTINGS>): string {
  const { url, usedBy } = connection;
  const [first] = usedBy;
  const users =
    first === undefined
      ? say("keyUnused")
      : usedBy.length === 1
        ? `Used by ${first}`
        : say("keyUsers", { count: String(usedBy.length) });
  return [hostOf(url), ...whoText(connection), users].join(" · ");
}

const doesText = ({ changes }: ConnectionView): string =>
  changes === true ? "Makes changes" : "Reads";

/** The key's name where its row's tag isn't beside it: a tool can have a key for each use. */
const keyName = (id: string, saved: ConnectionView | undefined): string =>
  saved === undefined ? id : `${saved.title} (${saved.changes === true ? "changes" : "reading"})`;

interface ConnectionRowProps extends Omit<ListProps, "list"> {
  readonly id: string;
  /** Unset when its key can't be opened any more, and then its address can't be either. */
  readonly saved: ConnectionView | undefined;
  readonly canSave: boolean;
}

function Standing({ saved, reader }: Pick<ConnectionRowProps, "saved" | "reader">): ReactNode {
  return saved === undefined ? (
    <KeyStanding standing="unreadable">No longer works. The server’s secret changed.</KeyStanding>
  ) : (
    <KeyStanding standing="saved">
      {savedText({ setBy: saved.savedBy, setAt: saved.savedAt }, reader)}
    </KeyStanding>
  );
}

function ConnectionRow(props: ConnectionRowProps): ReactNode {
  const say = useWording(SETTINGS);
  const { id, saved, canSave, reader, save } = props;
  const [editing, setEditing] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  return (
    <>
      <EntryRow
        icon={<SourceIcon kind="library" name={id} />}
        name={saved?.title ?? id}
        tags={saved === undefined ? undefined : <Tag>{doesText(saved)}</Tag>}
        about={saved === undefined ? "Save it again to use it" : aboutText(saved, say)}
        standing={<Standing saved={saved} reader={reader} />}
        actions={
          canSave ? (
            <ConnectionMenu
              {...props}
              menuRef={menu}
              onEdit={() => {
                setEditing(true);
              }}
            />
          ) : null
        }
      />
      {editing ? (
        <ConnectionDialog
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

interface ConnectionMenuProps extends ConnectionRowProps {
  readonly menuRef: RefObject<HTMLButtonElement | null>;
  readonly onEdit: () => void;
}

function ConnectionMenu(props: ConnectionMenuProps): ReactNode {
  const { api, id, saved, toast, refresh, staying, menuRef, onEdit } = props;
  const used = saved !== undefined && saved.usedBy.length > 0;
  return (
    <RowMenu
      name={keyName(id, saved)}
      menuRef={menuRef}
      after={staying}
      remove={{
        effect: used
          ? "The functions that use it stop working."
          : "Dipper forgets its address too.",
        onRemove: async () => {
          await api.removeConnection(id);
          await refresh();
          toast("Key removed.", { success: true });
        },
      }}
    >
      <DropdownMenuItem className={MENU_ITEM} onSelect={onEdit}>
        <PencilIcon className="size-4" />
        Edit or replace key…
      </DropdownMenuItem>
    </RowMenu>
  );
}
