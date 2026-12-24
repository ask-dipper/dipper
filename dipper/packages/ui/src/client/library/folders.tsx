// The Apps page's folders (concept/interface.md, "Apps page"): a row for each, which opens to its
// apps, set in a little, and closes again. A folder is only the name its apps share, so one whose
// apps a person can't see never reaches their list.
import { ChevronRightIcon, FolderIcon, FolderOpenIcon, PencilIcon } from "lucide-react";
import { useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { DropdownMenuItem } from "../../vendor/shadcn/dropdown-menu.tsx";
import { Input } from "../../vendor/shadcn/input.tsx";
import { Label } from "../../vendor/shadcn/label.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { readKept, writeKept } from "../browser/stored.ts";
import { MAX_FOLDER } from "../app-menu/folder-dialog.tsx";
import { ActionDialog } from "../components/action-dialog.tsx";
import { MENU_ITEM } from "../components/more-menu.tsx";
import { reportWrote } from "../data/change-signal.ts";
import { counted } from "../data/format.ts";
import {
  GRID_WITH_MENU,
  MenuButton,
  Row,
  RowsCard,
  WHOLE_ROW,
  type RowContext,
} from "./app-rows.tsx";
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

/** Keeps a renamed folder open, or closed, under its new name. */
function carryOpen(from: string, to: string): void {
  const keys = openFolders();
  if (keys.delete(from.toLowerCase())) {
    keys.add(to.toLowerCase());
    writeKept(OPEN, [...keys].join("\n"));
  }
}

interface RenameFolderProps {
  readonly name: string;
  readonly rename: (folder: string, to: string) => Promise<void>;
}

/** The folder's "⋯" menu, and the dialog its one item opens. */
function FolderMenu({ name, rename }: RenameFolderProps): ReactNode {
  const [renaming, setRenaming] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <MenuButton title={name} triggerRef={trigger}>
        <DropdownMenuItem
          className={MENU_ITEM}
          onSelect={() => {
            setRenaming(true);
          }}
        >
          <PencilIcon />
          Rename folder…
        </DropdownMenuItem>
      </MenuButton>
      {renaming ? (
        <RenameFolder
          name={name}
          rename={rename}
          returnFocusTo={trigger}
          onClose={() => {
            setRenaming(false);
          }}
        />
      ) : null}
    </>
  );
}

function RenameFolder(
  props: RenameFolderProps & {
    readonly returnFocusTo: RefObject<HTMLButtonElement | null>;
    readonly onClose: () => void;
  },
): ReactNode {
  const { name, rename, returnFocusTo, onClose } = props;
  const id = useId();
  const [typed, setTyped] = useState(name);
  const next = typed.trim();
  return (
    <ActionDialog
      title={`Rename ${name}`}
      description="The new name applies straight away, for everyone and every app in the folder."
      submit={{ label: "Rename", busy: "Renaming…" }}
      disabled={next === "" || next === name}
      onSubmit={async () => {
        await rename(name, next);
        carryOpen(name, next);
        reportWrote();
      }}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor={id}>Folder name</Label>
        <Input
          id={id}
          value={typed}
          maxLength={MAX_FOLDER}
          autoFocus
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
      </div>
    </ActionDialog>
  );
}

function FolderRow({ folder, context }: { folder: Folder; context: RowContext }): ReactNode {
  const [open, toggle] = useOpen(folder.key);
  const id = useId();
  const Shown = open ? FolderOpenIcon : FolderIcon;
  return (
    <li data-kind="folder">
      <div
        className={cn(
          "relative grid items-center gap-x-3.5 px-4 py-3 hover:bg-hover",
          GRID_WITH_MENU,
        )}
      >
        <span
          aria-hidden="true"
          className="flex size-9 items-center justify-center rounded-control bg-sunken text-fg-2"
        >
          <Shown className="size-[18px]" />
        </span>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={toggle}
          className={cn(
            "flex min-w-0 items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring",
            WHOLE_ROW,
          )}
        >
          <span data-title className="truncate text-[14px] font-semibold text-foreground">
            {folder.name}
          </span>
          <span className="shrink-0 text-[12.5px] text-fg-3 tabular-nums">
            {counted(folder.apps.length, "app")}
          </span>
          <ChevronRightIcon
            aria-hidden="true"
            className={cn(
              "size-4 shrink-0 text-fg-3 transition-transform motion-reduce:transition-none",
              open && "rotate-90",
            )}
          />
        </button>
        {context.renameFolder === undefined ? null : (
          <FolderMenu name={folder.name} rename={context.renameFolder} />
        )}
      </div>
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
