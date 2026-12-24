import type { HomeFolder, HomeShortcut, HomeTile } from "@dipper/core/browser";
import { MoveDiagonal2Icon } from "lucide-react";
import { createPortal } from "react-dom";
import type { KeyboardEvent, PointerEvent, ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { tileName, titleOf, useDesk } from "./desk.ts";
import { useDrag } from "./drag.ts";
import { Face } from "./icons.tsx";
import { keyMove, sizable, TileActions } from "./tile-actions.tsx";
import { Widget } from "./widgets.tsx";

const FOCUS =
  "size-full rounded-card outline-none focus-visible:ring-[3px] focus-visible:ring-ring";
const KEYS =
  "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown Alt+Shift+ArrowLeft Alt+Shift+ArrowRight Alt+Shift+ArrowUp Alt+Shift+ArrowDown Delete";

export function ShortcutButton({ item }: { readonly item: HomeShortcut | HomeFolder }): ReactNode {
  const desk = useDesk();
  const { begin } = useDrag();
  const name = item.kind === "folder" ? item.name : titleOf(desk, item);
  const movable = !desk.narrow && desk.desktop.canSave && "x" in item;
  const open = (): void => {
    if (item.kind !== "folder") {
      desk.launch(item);
      return;
    }
    if (desk.open?.kind === "folder" && desk.open.id === item.id) {
      desk.close();
    } else {
      desk.show({ kind: "folder", id: item.id });
    }
  };
  return (
    <TileActions item={item} name={name}>
      <button
        type="button"
        data-home-trigger=""
        className={cn(
          FOCUS,
          "select-none hover:bg-card/25",
          !desk.narrow && desk.desktop.canSave && "touch-none",
        )}
        aria-keyshortcuts={movable ? KEYS : undefined}
        title={item.kind === "link" ? item.target : name}
        onKeyDown={(event) => {
          if ("x" in item) {
            keyMove(event, desk, item);
          }
        }}
        onPointerDown={(event) => {
          begin(event, item, "x" in item ? "move" : "inside");
        }}
        onClick={open}
      >
        <Face item={item} />
      </button>
    </TileActions>
  );
}

function Resize({ item, name }: { readonly item: HomeTile; readonly name: string }): ReactNode {
  const { begin } = useDrag();
  return (
    <span
      aria-hidden="true"
      data-resize={item.id}
      title={`Resize ${name}`}
      onPointerDown={(event) => {
        event.preventDefault();
        begin(event, item, "resize");
      }}
      className="absolute right-1 bottom-1 z-10 flex size-7 touch-none cursor-nwse-resize items-center justify-center rounded-card bg-card text-fg-3 [@media(hover:hover)]:opacity-0 group-hover/tile:opacity-100 group-focus-within/tile:opacity-100"
    >
      <MoveDiagonal2Icon className="size-3.5" />
    </span>
  );
}

function Card({ item }: { readonly item: HomeTile }): ReactNode {
  const desk = useDesk();
  const { begin } = useDrag();
  const name = tileName(desk, item);
  const move = desk.desktop.canSave && !desk.narrow;
  const down = (event: PointerEvent<HTMLDivElement>): void => {
    const { target, currentTarget } = event;
    // React also sends presses in a widget's menus and dialogs, which draw outside the tile.
    if (
      !(target instanceof Element) ||
      !currentTarget.contains(target) ||
      target.closest(
        "button, a, input, textarea, select, [role=button], [contenteditable], [data-interactive]",
      )
    ) {
      return;
    }
    begin(event, item, "move");
  };
  const key = (event: KeyboardEvent): void => {
    keyMove(event, desk, item);
  };
  return (
    <>
      <TileActions item={item} name={name}>
        <div
          role="group"
          tabIndex={move ? 0 : undefined}
          aria-label={`${name} widget`}
          aria-keyshortcuts={move ? KEYS : undefined}
          onKeyDown={key}
          onPointerDown={down}
          className={cn(FOCUS, "desk-cell p-1.5", move && "touch-none cursor-grab")}
        >
          <Widget item={item} />
        </div>
      </TileActions>
      {move && sizable(item) ? <Resize name={name} item={item} /> : null}
    </>
  );
}

interface TileProps {
  readonly item: HomeTile;
  readonly cols: number;
  readonly rows: number;
}

export function DeskTile({ item, cols, rows }: TileProps): ReactNode {
  const { drag } = useDrag();
  const active = drag?.item.id === item.id && !drag.resizing;
  const into = drag?.into === item.id;
  const icon = "target" in item || item.kind === "folder";
  return (
    <div
      data-tile={item.id}
      data-kind={item.kind}
      className={cn(
        "desk-tile group/tile absolute rounded-card",
        into && "bg-card/50 ring-2 ring-card",
        active && "opacity-35",
        item.kind === "bird" && "z-[1]",
      )}
      style={{
        left: `${String((item.x * 100) / cols)}%`,
        top: `${String((item.y * 100) / rows)}%`,
        width: `${String((item.w * 100) / cols)}%`,
        height: `${String((item.h * 100) / rows)}%`,
      }}
    >
      {icon ? <ShortcutButton item={item} /> : <Card item={item} />}
    </div>
  );
}

export function InHand(): ReactNode {
  const { drag } = useDrag();
  const desk = useDesk();
  if (!drag) {
    return null;
  }
  const { item, x, y, into, resizing, problem } = drag;
  if (resizing && problem === undefined) {
    return null;
  }
  return createPortal(
    <div
      aria-hidden="true"
      className="pointer-events-none fixed top-0 left-0 z-[100]"
      style={{ transform: `translate(${String(x)}px,${String(y)}px)` }}
    >
      {problem !== undefined ? (
        <span className="block max-w-60 rounded-control bg-foreground p-3 text-sm text-background shadow-pop">
          {problem}
        </span>
      ) : "target" in item || item.kind === "folder" ? (
        <div
          className={cn(
            "desk-in-hand h-28 w-28 -translate-1/2",
            into !== undefined && "desk-going-in",
          )}
        >
          <Face item={item} />
        </div>
      ) : (
        <div className="-translate-1/2 rounded-card bg-card px-5 py-4 text-sm font-medium shadow-pop">
          {tileName(desk, item)}
        </div>
      )}
    </div>,
    document.body,
  );
}
