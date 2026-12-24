// The Apps page's folders (concept/interface.md, "Apps page"): a row for each, which opens to its
// apps, set in a little, and closes again. A folder is only the name its apps share, so one whose
// apps a person can't see never reaches their list.
import { ChevronRightIcon, FolderIcon, FolderOpenIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { readKept, writeKept } from "../browser/stored.ts";
import { counted } from "../data/format.ts";
import { GRID_WITH_MENU, Row, RowsCard, type RowContext } from "./app-rows.tsx";
import { keyOf, type Folder, type Item } from "./rows.ts";

const OPEN = "dipper.open-folders";

const openFolders = (): Set<string> => new Set(readKept(OPEN)?.split("\n") ?? []);

/** Whether the folder is open, closed at first, and as this browser last left it after that. */
function useOpen(key: string): [boolean, () => void] {
  const [open, setOpen] = useState(() => openFolders().has(key));
  return [
    open,
    () => {
      const keys = openFolders();
      if (open) {
        keys.delete(key);
      } else {
        keys.add(key);
      }
      writeKept(OPEN, [...keys].join("\n"));
      setOpen(!open);
    },
  ];
}

function FolderRow({ folder, context }: { folder: Folder; context: RowContext }): ReactNode {
  const [open, toggle] = useOpen(folder.key);
  const id = useId();
  const Shown = open ? FolderOpenIcon : FolderIcon;
  return (
    <li data-kind="folder">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={toggle}
        className={cn(
          "grid w-full items-center gap-x-3.5 px-4 py-3 text-left outline-none hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-inset",
          GRID_WITH_MENU,
        )}
      >
        <span
          aria-hidden="true"
          className="flex size-9 items-center justify-center rounded-control bg-sunken text-fg-2"
        >
          <Shown className="size-[18px]" />
        </span>
        <span className="flex min-w-0 items-center gap-2">
          <span data-title className="truncate text-[14px] font-semibold text-foreground">
            {folder.name}
          </span>
          <span className="shrink-0 text-[12.5px] text-fg-3 tabular-nums">
            {counted(folder.apps.length, "app")}
          </span>
        </span>
        <ChevronRightIcon
          aria-hidden="true"
          className={cn(
            "col-start-3 size-4 justify-self-center text-fg-3 transition-transform motion-reduce:transition-none @3xl:col-start-4",
            open && "rotate-90",
          )}
        />
      </button>
      <ul id={id} hidden={!open} aria-label={folder.name} className="divide-y border-t">
        {open
          ? folder.apps.map((app) => (
              <Row key={app.id} kind="app" app={app} context={context} inset />
            ))
          : null}
      </ul>
    </li>
  );
}

interface FolderedRowsProps {
  readonly rows: readonly (Folder | Item)[];
  readonly context: RowContext;
  /** Whether each app's row says which folder it is in. */
  readonly named: boolean;
}

/** Folders, hubs, and apps in one list, in the order given. */
export function FolderedRows({ rows, context, named }: FolderedRowsProps): ReactNode {
  return (
    <RowsCard>
      {rows.map((row) =>
        row.kind === "folder" ? (
          <FolderRow key={`folder:${row.key}`} folder={row} context={context} />
        ) : (
          <Row key={keyOf(row)} {...row} context={context} named={named} />
        ),
      )}
    </RowsCard>
  );
}
