import type { HomeFolder, HomeTile } from "@dipper/core/browser";
import { PencilIcon, XIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useDesk } from "./desk.ts";
import { Dialogs } from "./dialogs.tsx";
import { between, useGrow, usePanelFocus, useStage, type Frame, type Stage } from "./frames.ts";
import { Gallery } from "./gallery.tsx";
import { ShortcutButton } from "./tiles.tsx";
import { AppWindow } from "./window.tsx";

function beside({ from, area }: Stage, count: number): Frame {
  const w = Math.min(320, area.w - 16);
  const h = Math.min(60 + Math.max(1, Math.ceil(count / 3)) * 112, area.h - 16);
  const left = from.x + from.w + 14;
  return {
    w,
    h,
    x: between(8, left + w <= area.w - 8 ? left : from.x - w - 14, area.w - w - 8),
    y: between(8, from.y + from.h / 2 - h / 2, area.h - h - 8),
  };
}

function Folder({
  folder,
  stage,
}: {
  readonly folder: HomeFolder;
  readonly stage: Stage;
}): ReactNode {
  const { show, close, desktop } = useDesk();
  const grow = useGrow(stage.from, beside(stage, folder.inside.length));
  const ref = usePanelFocus();
  return (
    <motion.section
      {...grow}
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-label={folder.name}
      data-home-panel=""
      className="pointer-events-auto absolute flex flex-col rounded-card border bg-popover p-2 text-popover-foreground shadow-pop outline-none"
    >
      <div className="flex shrink-0 items-center gap-1 pl-2">
        <h2 className="grow truncate text-body font-semibold">{folder.name}</h2>
        {desktop.canSave ? (
          <Button
            size="icon"
            variant="ghost"
            aria-label="Rename folder"
            onClick={() => {
              show({ kind: "rename", id: folder.id });
            }}
          >
            <PencilIcon />
          </Button>
        ) : null}
        <Button size="icon" variant="ghost" aria-label="Close folder" onClick={close}>
          <XIcon />
        </Button>
      </div>
      {folder.inside.length ? (
        <div className="grid grid-cols-3 overflow-y-auto px-1">
          {folder.inside.map((icon) => (
            <div key={icon.id} className="group/tile relative h-28 min-w-0 p-0.5">
              <ShortcutButton item={icon} />
            </div>
          ))}
        </div>
      ) : (
        <p className="m-auto max-w-52 text-center text-body text-fg-2">
          Move a shortcut here from its menu or drag it onto this folder.
        </p>
      )}
    </motion.section>
  );
}

function anchor(items: HomeTile[], id: string | undefined): string | undefined {
  const owner = items.find(
    (item) => item.kind === "folder" && item.inside.some((inside) => inside.id === id),
  );
  return owner?.id ?? id;
}
export function Panels(): ReactNode {
  const {
    open,
    scale,
    desktop: {
      layout: { items },
    },
  } = useDesk();
  const id = open?.kind === "app" ? open.face : undefined;
  const folder = items.find((item) => open?.kind === "folder" && item.id === open.id);
  const [ref, stage] = useStage(folder ? folder.id : anchor(items, id));
  return (
    <>
      <div ref={ref} className="pointer-events-none absolute inset-0 z-20" style={{ zoom: scale }}>
        <AnimatePresence initial={false}>
          {folder?.kind === "folder" && stage ? (
            <Folder key={folder.id} folder={folder} stage={stage} />
          ) : null}
          {open?.kind === "app" && stage ? (
            <AppWindow key={`${open.source.kind}-${open.source.target}`} open={open} {...stage} />
          ) : null}
        </AnimatePresence>
      </div>
      <Extras />
    </>
  );
}

function Extras(): ReactNode {
  const { open } = useDesk();
  if (!open) {
    return null;
  }
  if (open.kind === "app" || open.kind === "folder") {
    return null;
  }
  return open.kind === "add" ? <Gallery first={open.first} /> : <Dialogs open={open} />;
}
