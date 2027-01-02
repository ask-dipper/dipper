// The "⋯" menu's items for one app (concept/interface.md#app-and-hub-pages): Pin to Home and
// Copy link for everyone, then what core says the person may do. Edit details, Folder,
// Visibility, Owner, Lock, and Archive each commit to the client repo like a publish. The items fit any shadcn dropdown
// menu, such as the top bar's or a row's on the Apps page, inside an <AppMenuProvider>.
import { pathOf } from "@dipper/core/browser";
import {
  ArchiveIcon,
  Trash2Icon,
  ArchiveRestoreIcon,
  FolderIcon,
  UsersIcon,
  HistoryIcon,
  Link2Icon,
  LockIcon,
  LockOpenIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  ScrollTextIcon,
  UserRoundIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { DropdownMenuItem, DropdownMenuSeparator } from "../../vendor/shadcn/dropdown-menu.tsx";
import { copy } from "../components/copy.ts";
import { MENU_ITEM } from "../components/more-menu.tsx";
import type { ShowToast } from "../components/toast.tsx";
import { useAppMenu } from "./context.tsx";
import type { DialogKind } from "./dialogs.tsx";
import type { MenuApp, MenuCallbacks } from "./types.ts";
import { useMenuWork } from "./work.ts";

export interface AppMenuItemsProps extends MenuCallbacks {
  readonly app: MenuApp;
  /** Whether the person pinned the app to Home. Undefined until pin.list succeeds. */
  readonly pinned: boolean | undefined;
  /**
   * True on the app's own page: Copy link copies the page's address, with its input values.
   * Otherwise it copies the app's plain link.
   */
  readonly current?: boolean;
}

export function AppMenuItems(props: AppMenuItemsProps): ReactNode {
  const { app, pinned, current = false, ...callbacks } = props;
  const { api, open, notify } = useAppMenu();
  const pin = useMenuWork(api, `pin:app:${app.id}`, notify);
  const restore = useMenuWork(api, `restore:app:${app.id}`, notify);
  const togglePin = (): void => {
    pin.run(async () => {
      callbacks.onPinned(await (pinned === true ? api.unpinApp(app.id) : api.pinApp(app.id)));
    });
  };
  const restoreApp = (): void => {
    restore.run(async () => {
      callbacks.onChanged(await api.restoreApp(app.id));
    });
  };
  const show = (kind: DialogKind) => (): void => {
    open({ kind, app, callbacks });
  };
  const link = (
    <CopyLinkItem current={current} path={pathOf({ page: "app", app: app.id })} notify={notify} />
  );
  // Pins and settings need a published file, so an app that is only a draft has neither yet. Its
  // instructions are in the draft.
  if (app.draft?.published === false) {
    return (
      <>
        {link}
        <DropdownMenuSeparator />
        {app.can.edit ? (
          <Item icon={ScrollTextIcon} onSelect={show("instructions")}>
            Instructions…
          </Item>
        ) : null}
        <Item icon={Trash2Icon} onSelect={show("discard")} destructive>
          Delete draft…
        </Item>
      </>
    );
  }
  return (
    <>
      {app.archived === undefined && pinned !== undefined ? (
        <Item icon={pinned ? PinOffIcon : PinIcon} disabled={pin.busy} onSelect={togglePin}>
          {pinned ? "Unpin from Home" : "Pin to Home"}
        </Item>
      ) : null}
      {link}
      <SettingsItems app={app} show={show} />
      {app.can.restore ? (
        <Item icon={ArchiveRestoreIcon} disabled={restore.busy} onSelect={restoreApp}>
          Restore
        </Item>
      ) : null}
    </>
  );
}

interface Setting {
  readonly shown: boolean;
  readonly kind: DialogKind;
  readonly icon: LucideIcon;
  readonly label: string;
}

/** The items that change the app's file, each for the people core says may. */
function SettingsItems(props: { app: MenuApp; show: (kind: DialogKind) => () => void }) {
  const { app, show } = props;
  const { can } = app;
  const lock: Omit<Setting, "shown"> = app.locked
    ? { kind: "unlock", icon: LockOpenIcon, label: "Unlock…" }
    : { kind: "lock", icon: LockIcon, label: "Lock…" };
  const settings: readonly Setting[] = [
    { shown: can.settings, kind: "details", icon: PencilIcon, label: "Edit details…" },
    {
      shown: can.edit,
      kind: "instructions",
      icon: ScrollTextIcon,
      label: "Instructions…",
    },
    { shown: can.settings, kind: "folder", icon: FolderIcon, label: "Move to folder…" },
    { shown: can.setVisibility, kind: "visibility", icon: UsersIcon, label: "Share…" },
    { shown: can.setOwner, kind: "owner", icon: UserRoundIcon, label: "Owner…" },
    { shown: can.lock, ...lock },
  ];
  const shown = settings.filter((setting) => setting.shown);
  return (
    <>
      {shown.length > 0 ? <DropdownMenuSeparator /> : null}
      {shown.map(({ kind, icon, label }) => (
        <Item key={kind} icon={icon} onSelect={show(kind)}>
          {label}
        </Item>
      ))}
      {can.edit && app.workbookRevision === undefined ? (
        <Item icon={HistoryIcon} onSelect={show("history")}>
          History…
        </Item>
      ) : null}
      {can.archive ? (
        <>
          <DropdownMenuSeparator />
          <Item icon={ArchiveIcon} onSelect={show("archive")} destructive>
            Archive…
          </Item>
          <Item icon={Trash2Icon} onSelect={show("remove")} destructive>
            Delete app…
          </Item>
        </>
      ) : null}
    </>
  );
}

interface ItemProps {
  readonly icon: LucideIcon;
  readonly onSelect: () => void;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly children: ReactNode;
}

export function Item({
  icon: Icon,
  onSelect,
  destructive = false,
  disabled = false,
  children,
}: ItemProps): ReactNode {
  return (
    <DropdownMenuItem
      className={MENU_ITEM}
      variant={destructive ? "destructive" : "default"}
      onSelect={onSelect}
      disabled={disabled}
    >
      <Icon />
      {children}
    </DropdownMenuItem>
  );
}

/** Keep the open tab and filters on the page itself. A row copies the plain link. */
export function CopyLinkItem({
  current,
  path,
  notify,
}: {
  readonly current: boolean;
  readonly path: string;
  readonly notify: ShowToast;
}): ReactNode {
  function copyLink(): void {
    const here = window.location.href;
    copy(current ? here : new URL(path, here).href).then(
      () => {
        notify("Link copied", { success: true });
      },
      () => {
        notify("Couldn't copy the link. Copy it from the address bar.");
      },
    );
  }
  return (
    <Item icon={Link2Icon} onSelect={copyLink}>
      Copy link
    </Item>
  );
}
