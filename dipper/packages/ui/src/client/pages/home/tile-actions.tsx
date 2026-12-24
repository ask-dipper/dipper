import {
  arrange,
  DESK_COLUMNS,
  DESK_ROWS,
  homeSizes,
  homeTileAt,
  type HomeEdit,
  type HomeShortcut,
  type HomeTile,
} from "@dipper/core/browser";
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
import { wontFit } from "./edits.ts";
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
          "absolute top-1.5 z-10 size-7 bg-card shadow-card [@media(hover:hover)]:opacity-0 group-hover/tile:opacity-100 group-focus-within/tile:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100",
          // Touch screens show this all the time. Leave the upper right free for the badge.
          "target" in item || item.kind === "folder" ? "left-1" : "right-1.5",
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

function resized(item: HomeTile, side: "w" | "h", by: number): HomeEdit | undefined {
  const { id, x, y, w, h } = item;
  const next = homeTileAt(item, { x, y, w, h, [side]: item[side] + by });
  return next[side] === item[side]
    ? undefined
    : { op: "move", id, x: next.x, y: next.y, w: next.w, h: next.h };
}

/** One cell over, or the first spot past a larger widget the item would only step back from. */
function stepped(desk: Desk, item: HomeTile, along: "x" | "y", by: number): HomeEdit | undefined {
  const { id, x, y } = item;
  let problem: string | undefined;
  const last = along === "x" ? DESK_COLUMNS - item.w : DESK_ROWS - item.h;
  for (let at = item[along] + by; at >= 0 && at <= last; at += by) {
    const change = { op: "move", id, x, y, [along]: at } as const;
    try {
      const moved = arrange(desk.current(), change).items.find((each) => each.id === id);
      if (moved !== undefined && Math.sign(moved[along] - item[along]) === by) {
        return change;
      }
    } catch (error) {
      problem = wontFit(error);
    }
  }
  if (problem !== undefined) {
    desk.toast(problem);
  }
  return undefined;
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
  const [along, size, by] = key;
  const edit = event.shiftKey ? resized(item, size, by) : stepped(desk, item, along, by);
  if (edit !== undefined) {
    desk.edit(edit);
  }
}
