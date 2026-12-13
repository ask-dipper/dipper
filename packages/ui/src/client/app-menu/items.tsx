// The "⋯" menu's items for one app (concept/interface.md#app-and-hub-pages): Pin to Home and
// Copy link for everyone, then what core says the person may do. Rename, Icon and color,
// Visibility, Owner, Lock, and Archive each commit to the client repo like a publish. The items fit any shadcn dropdown
// menu, such as the top bar's or a row's on the Apps page, inside an <AppMenuProvider>.
import { pathOf } from "@dipper/core/browser";
import {
  AlignLeftIcon,
  ArchiveIcon,
  ArchiveRestoreIcon,
  GlobeIcon,
  HistoryIcon,
  Link2Icon,
  LockIcon,
  LockOpenIcon,
  PaletteIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  UserRoundIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { DropdownMenuItem, DropdownMenuSeparator } from "../../vendor/shadcn/dropdown-menu.tsx";
import { MENU_ITEM } from "../components/more-menu.tsx";
import type { ShowToast } from "../components/toast.tsx";
import { useAppMenu } from "./context.tsx";
import type { DialogKind } from "./dialogs.tsx";
import type { MenuApp, MenuCallbacks } from "./types.ts";
import { useMenuWork } from "./work.ts";

export interface AppMenuItemsProps extends MenuCallbacks {
  readonly app: MenuApp;
  /** Whether the person pinned the app to Home, from pin.list. */
  readonly pinned: boolean;
  /**
   * True on the app's own page: Copy link copies the page's address, with its input values.
   * Otherwise it copies the app's plain link.
   */
  readonly current?: boolean;
}

export function AppMenuItems(props: AppMenuItemsProps): ReactNode {
  const { app, pinned, current = false, ...callbacks } = props;
  const { pin, pinning, copy, restore, restoring, show } = useActions(app, callbacks);
  return (
    <>
      {app.archived === undefined ? (
        <Item
          icon={pinned ? PinOffIcon : PinIcon}
          disabled={pinning}
          onSelect={() => {
            pin(pinned);
          }}
        >
          {pinned ? "Unpin from Home" : "Pin to Home"}
        </Item>
      ) : null}
      <Item
        icon={Link2Icon}
        onSelect={() => {
          copy(current);
        }}
      >
        Copy link
      </Item>
      <SettingsItems app={app} show={show} />
      {app.can.restore ? (
        <Item icon={ArchiveRestoreIcon} disabled={restoring} onSelect={restore}>
          Restore
        </Item>
      ) : null}
    </>
  );
}

/** What the items do: run a command, copy a link, or open a dialog. */
function useActions(app: MenuApp, callbacks: MenuCallbacks) {
  const { api, open, notify } = useAppMenu();
  const pin = useMenuWork(api, `pin:app:${app.id}`, notify);
  const restore = useMenuWork(api, `restore:app:${app.id}`, notify);
  return {
    pinning: pin.busy,
    pin: (pinned: boolean): void => {
      pin.run(async () => {
        callbacks.onPinned(await (pinned ? api.unpinApp(app.id) : api.pinApp(app.id)));
      });
    },
    copy: (current: boolean): void => {
      const here = window.location.href;
      copyLink(current ? here : new URL(pathOf({ page: "app", app: app.id }), here).href, notify);
    },
    restoring: restore.busy,
    restore: (): void => {
      restore.run(async () => {
        callbacks.onChanged(await api.restoreApp(app.id));
      });
    },
    show: (kind: DialogKind) => (): void => {
      open({ kind, app, callbacks });
    },
  };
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
    { shown: can.edit, kind: "rename", icon: PencilIcon, label: "Rename…" },
    { shown: can.edit, kind: "description", icon: AlignLeftIcon, label: "Edit description…" },
    { shown: can.edit, kind: "icon", icon: PaletteIcon, label: "Icon and color…" },
    { shown: can.setVisibility, kind: "visibility", icon: GlobeIcon, label: "Visibility…" },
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

/** Copies a link and says whether it worked. */
export function copyLink(link: string, notify: ShowToast): void {
  copyText(link).then(
    () => {
      notify("Link copied", { success: true });
    },
    () => {
      notify("Couldn't copy the link. Copy it from the address bar.");
    },
  );
}

async function copyText(text: string): Promise<void> {
  // navigator.clipboard is missing outside a secure context, such as plain http on another host.
  if (typeof navigator.clipboard === "undefined") {
    throw new Error("No clipboard here.");
  }
  await navigator.clipboard.writeText(text);
}
