import { homeSizes, type HomeShortcut, type HomeTile } from "@dipper/core/browser";
import {
  ArrowUpRightIcon,
  FolderInputIcon,
  FolderOutputIcon,
  PencilIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  type LucideIcon,
} from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import { DropdownMenuItem } from "../../../vendor/shadcn/dropdown-menu.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { MoreMenu, MENU_ITEM } from "../../components/more-menu.tsx";
import { useDesk, type Desk } from "./desk.ts";
import { MenuItem, RightClick } from "./menus.tsx";

type Item = HomeShortcut | HomeTile;
interface Action {
  icon: LucideIcon;
  label: string;
  run: () => void;
}

function takeOff(desk: Desk, item: Item): void {
  if (
    (item.kind === "folder" && item.inside.length > 0) ||
    (item.kind === "note" && item.text.trim() !== "")
  ) {
    desk.show({ kind: "remove", id: item.id });
  } else {
    desk.edit({ op: "remove", id: item.id });
  }
}

function addFiling(list: Action[], desk: Desk, item: Item): void {
  const { id } = item;
  if ("target" in item) {
    list.push({
      icon: FolderInputIcon,
      label: "Move to folder",
      run: () => {
        desk.show({ kind: "file", id });
      },
    });
    if (!("x" in item)) {
      list.push({
        icon: FolderOutputIcon,
        label: "Move out of folder",
        run: () => {
          desk.edit({ op: "move", id });
          desk.close();
        },
      });
    }
  }
}

function actions(desk: Desk, item: Item): Action[] {
  const { id, kind } = item;
  const list: Action[] = [];
  if ("target" in item) {
    list.push({
      icon: ArrowUpRightIcon,
      label: "Open",
      run: () => {
        desk.launch(item);
      },
    });
  }
  if (!desk.desktop.canSave) {
    return list;
  }
  if ("target" in item || kind === "folder") {
    list.push({
      icon: PencilIcon,
      label: "Rename on Home",
      run: () => {
        desk.show({ kind: "rename", id });
      },
    });
  }
  addFiling(list, desk, item);
  if (kind === "component") {
    list.push({
      icon: SlidersHorizontalIcon,
      label: "Widget filters",
      run: () => {
        desk.show({ kind: "inputs", id });
      },
    });
  }
  list.push({
    icon: Trash2Icon,
    label: "Remove from Home",
    run: () => {
      takeOff(desk, item);
    },
  });
  return list;
}

interface ActionsProps {
  readonly item: Item;
  readonly name: string;
  readonly children: ReactNode;
}

export function TileActions({ item, name, children }: ActionsProps): ReactNode {
  const desk = useDesk();
  const list = actions(desk, item);
  if (list.length === 0 || !desk.desktop.canSave) {
    return children;
  }
  const menu = list.map(({ icon, label, run }) => (
    <MenuItem key={label} icon={icon} onSelect={run}>
      {label}
    </MenuItem>
  ));
  return (
    <>
      <RightClick menu={menu}>{children}</RightClick>
      <MoreMenu
        label={`Options for ${name}`}
        className={cn(
          "absolute z-10 size-7 bg-card shadow-card [@media(hover:hover)]:opacity-0 group-hover/tile:opacity-100 group-focus-within/tile:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100",
          // Touch screens show this all the time. Leave the upper right free for the badge.
          "target" in item || item.kind === "folder" ? "top-1.5 left-1" : "top-2.5 right-2.5",
        )}
      >
        {list.map(({ icon: Icon, label, run }) => (
          <DropdownMenuItem key={label} className={MENU_ITEM} onSelect={run}>
            <Icon aria-hidden="true" className="size-4" />
            {label}
          </DropdownMenuItem>
        ))}
      </MoreMenu>
    </>
  );
}

const ARROWS: Readonly<Record<string, readonly ["x" | "y", "w" | "h", number]>> = {
  ArrowLeft: ["x", "w", -1],
  ArrowRight: ["x", "w", 1],
  ArrowUp: ["y", "h", -1],
  ArrowDown: ["y", "h", 1],
};
export function sizable(item: HomeTile): boolean {
  const { min, max } = homeSizes(item);
  return min[0] !== max[0] || min[1] !== max[1];
}

export function keyMove(event: KeyboardEvent, desk: Desk, item: HomeTile): void {
  if (!desk.desktop.canSave || event.target !== event.currentTarget) {
    return;
  }
  if (event.key === "Delete") {
    event.preventDefault();
    takeOff(desk, item);
    return;
  }
  const key = ARROWS[event.key];
  if (key === undefined || !event.altKey || desk.narrow) {
    return;
  }
  event.preventDefault();
  const field = event.shiftKey ? key[1] : key[0];
  const { x, y, w, h } = item;
  const next = { x, y, w, h, [field]: item[field] + key[2] };
  const sized = homeSizes(item);
  next.w = Math.min(sized.max[0], Math.max(sized.min[0], next.w));
  next.h = Math.min(sized.max[1], Math.max(sized.min[1], next.h));
  next.x = Math.min(12 - next.w, Math.max(0, next.x));
  next.y = Math.min(6 - next.h, Math.max(0, next.y));
  desk.edit({ op: "move", id: item.id, ...next });
}
