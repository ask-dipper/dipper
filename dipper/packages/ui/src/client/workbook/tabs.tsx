import { MAX_SHEETS, SheetName } from "@dipper/core/browser";
import {
  DatabaseIcon,
  Link2Icon,
  LockKeyholeIcon,
  PlusIcon,
  FileSpreadsheetIcon,
  FileUpIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Value } from "typebox/value";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Input } from "../../vendor/shadcn/input.tsx";
import { Label } from "../../vendor/shadcn/label.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { useToast } from "../components/toast.tsx";
import { useAdminHelp } from "../data/admin-help.ts";
import { CHAT_ON, WHY_NO_CHAT } from "../data/chat-off.ts";
import { errorMessage } from "../data/load.ts";
import { adminsCan } from "../data/person.ts";
import { Link } from "../navigation/router.tsx";
import { TabMenu } from "./tab-menu.tsx";
import type { SheetTab, Manage } from "./structure.ts";
import { usePageChat } from "../page-chat.ts";
import { ActionDialog } from "../components/action-dialog.tsx";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import type { Snapshot } from "./csv.ts";
import { CsvFile, CsvPreview } from "./csv-preview.tsx";
import { Problem } from "../states/problem.tsx";
import { useWording } from "../wording/level.tsx";
import { WORKBOOK } from "../wording/workbook.ts";

interface SheetActions {
  readonly blank: (name: string) => void;
  readonly available: number;
  readonly upload: (name: string, csv: string) => Promise<void>;
}

interface TabsProps {
  readonly gridId: string;
  readonly tabs: readonly SheetTab[];
  readonly active: string;
  readonly select: (id: string) => void;
  readonly manage?: Manage | undefined;
  readonly actions?: SheetActions | undefined;
}

/** Why company data is off in the menu, and who can change that: an admin gets the way there. */
function NoData({ id }: { readonly id: string }): ReactNode {
  const say = useWording(WORKBOOK);
  const { chatOff, admin, admins } = useAdminHelp();
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel
        id={id}
        className="flex max-w-64 flex-col gap-1 text-caption font-normal wrap-anywhere text-fg-2"
      >
        <span>
          {say("needsChat")} {chatOff === undefined ? null : WHY_NO_CHAT[chatOff]}
        </span>
        {chatOff === undefined || admin ? null : (
          <span>{adminsCan(CHAT_ON[chatOff].can, admins)}</span>
        )}
      </DropdownMenuLabel>
      {chatOff !== undefined && admin ? (
        <DropdownMenuItem asChild>
          <Link href="/settings/api">{CHAT_ON[chatOff].link}</Link>
        </DropdownMenuItem>
      ) : null}
    </>
  );
}

type Mode = "blank" | "csv";
function NewTab({ open, full }: { readonly open: (mode: Mode) => void; readonly full: boolean }) {
  const say = useWording(WORKBOOK);
  const chat = usePageChat();
  const why = useId();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="Add sheet"
          title={full ? "A workbook can have up to 20 sheets." : "Add sheet"}
          disabled={full}
          className="mx-1 size-8 shrink-0"
        >
          <PlusIcon className="size-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        className="min-w-44"
        aria-describedby={chat ? undefined : why}
      >
        <DropdownMenuItem
          onSelect={() => {
            open("blank");
          }}
        >
          <FileSpreadsheetIcon aria-hidden="true" />
          Blank sheet
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!chat}
          onSelect={() => {
            chat?.ask({ text: "" });
          }}
          title={chat ? say("describeData") : undefined}
        >
          <DatabaseIcon aria-hidden="true" />
          {say("addData")}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            open("csv");
          }}
        >
          <FileUpIcon aria-hidden="true" />
          Upload CSV
        </DropdownMenuItem>
        {chat ? null : <NoData id={why} />}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function tabProblem(duplicate: boolean, invalid: boolean) {
  if (duplicate) {
    return "A sheet already has this name.";
  }
  if (invalid) {
    return "Use a name without brackets, slashes, colons, asterisks or question marks.";
  }
  return undefined;
}

function nextName(taken: ReadonlySet<string>): string {
  let n = taken.size + 1;
  while (taken.has(`sheet${String(n)}`)) {
    n += 1;
  }
  return `Sheet${String(n)}`;
}

interface NewSheetProps {
  readonly tabs: readonly SheetTab[];
  readonly actions: SheetActions;
}

function AddSheet(props: NewSheetProps) {
  const [mode, open] = useState<Mode>();
  return (
    <>
      <NewTab open={open} full={props.tabs.length >= MAX_SHEETS} />
      {mode ? (
        <SheetDialog
          {...props}
          mode={mode}
          close={() => {
            open(undefined);
          }}
        />
      ) : null}
    </>
  );
}

export function NameField({
  name,
  setName,
  problem,
}: {
  readonly name: string;
  readonly setName: (name: string) => void;
  readonly problem: string | undefined;
}): ReactNode {
  const id = useId();
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>Sheet name</Label>
      <Input
        id={id}
        value={name}
        maxLength={31}
        onFocus={(event) => {
          event.target.select();
        }}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <Problem text={problem} />
    </div>
  );
}

const sheetPrompts = {
  blank: {
    title: "Add a blank sheet",
    description: "Use the sheet name in formulas, like =Sheet1!A1.",
    submit: { label: "Add blank sheet", busy: "Adding…" },
  },
  csv: {
    title: "Import a CSV",
    description:
      "Add an editable copy to this workbook. Formulas in the CSV stay as text. The copy won’t refresh.",
    submit: { label: "Import sheet", busy: "Importing…" },
  },
};

function SheetDialog({
  tabs,
  actions,
  mode,
  close,
}: NewSheetProps & { readonly mode: Mode; readonly close: () => void }) {
  const taken = new Set(tabs.map((t) => t.name.toLowerCase()));
  const csv = mode === "csv";
  const [name, setName] = useState(() => (csv ? "" : nextName(taken)));
  const [table, show] = useState<Snapshot>();
  const title = name.trim();
  const valid = Value.Check(SheetName, title);
  const problem = tabProblem(taken.has(title.toLowerCase()), !valid && title !== "");
  const submit = async () => {
    if (table) {
      await actions.upload(title, table.csv);
    } else if (!csv) {
      actions.blank(title);
    }
  };
  return (
    <ActionDialog
      {...sheetPrompts[mode]}
      disabled={!valid || Boolean(problem) || (csv && !table)}
      onClose={close}
      onSubmit={submit}
    >
      {csv ? <CsvFile available={actions.available} setName={setName} show={show} /> : null}
      {csv && !table ? null : <NameField name={name} setName={setName} problem={problem} />}
      {table ? <CsvPreview table={table} /> : null}
    </ActionDialog>
  );
}

interface TabDialogProps {
  readonly tab: SheetTab;
  readonly tabs: readonly SheetTab[];
  readonly action: "rename" | "delete";
  readonly manage: Manage;
  readonly close: () => void;
}
function TabDialog({ tab, tabs, action, manage, close }: TabDialogProps) {
  const [text, change] = useState(tab.name);
  const sheetId = tab.id;
  if (action === "delete") {
    const info =
      tab.kind === "warehouse" || tab.kind === "output"
        ? "Only this tab will be removed. The source stays in place."
        : "This removes every cell on this sheet, including formulas and formatting.";
    return (
      <ActionDialog
        title={`Delete ${tab.name}?`}
        description={info}
        destructive
        submit={{ label: "Delete sheet", busy: "Deleting…" }}
        onClose={close}
        onSubmit={async () => manage({ op: "deleteSheet", sheetId, name: tab.name })}
      />
    );
  }
  const name = text.trim();
  const duplicate = tabs.some(
    (t) => t.id !== sheetId && t.name.toLowerCase() === name.toLowerCase(),
  );
  const problem = tabProblem(duplicate, name !== "" && !Value.Check(SheetName, name));
  return (
    <ActionDialog
      title="Rename sheet"
      description="Formulas that reference this tab will follow the new name."
      submit={{ label: "Rename sheet", busy: "Renaming…" }}
      disabled={name === "" || name === tab.name || Boolean(problem)}
      onSubmit={async () => manage({ op: "renameSheet", sheetId, name })}
      onClose={close}
    >
      <NameField name={text} setName={change} problem={problem} />
    </ActionDialog>
  );
}

interface TabButtonProps {
  readonly tab: SheetTab;
  readonly active: boolean;
  readonly gridId: string;
  readonly select: (id: string) => void;
  readonly navigate: (offset: number) => void;
  readonly open: (() => void) | undefined;
}
function TabButton({ tab, active, gridId, select, navigate, open }: TabButtonProps) {
  return (
    <button
      type="button"
      role="tab"
      draggable={Boolean(open)}
      aria-description={tab.locked === true ? "Locked" : undefined}
      aria-selected={active}
      aria-controls={gridId}
      tabIndex={active ? 0 : -1}
      aria-haspopup={open ? "menu" : undefined}
      className={cn(
        "flex h-10 shrink-0 items-center gap-1.5 px-4 text-body font-medium text-fg-2 hover:bg-hover -outline-offset-3 aria-selected:text-foreground",
        active && open && "pr-0.5",
      )}
      onContextMenu={(event) => {
        if (open) {
          event.preventDefault();
          open();
        }
      }}
      onKeyDown={(event) => {
        if (open && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
          event.preventDefault();
          open();
        } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          navigate(event.key === "ArrowRight" ? 1 : -1);
        }
      }}
      onClick={() => {
        select(tab.id);
      }}
    >
      {tab.kind === "warehouse" ? <DatabaseIcon className="size-3.5" aria-hidden="true" /> : null}
      {tab.kind === "output" ? <Link2Icon className="size-3.5" aria-hidden="true" /> : null}
      {tab.locked === true ? <LockKeyholeIcon className="size-3.5" aria-hidden="true" /> : null}
      {tab.name}
    </button>
  );
}

function dropBoundary(event: DragEvent<HTMLDivElement>, index: number) {
  const box = event.currentTarget.getBoundingClientRect();
  return event.clientX < box.left + box.width / 2 ? index : index + 1;
}

// Only accept drags that started in this tab strip. An external drop must
// never supply a sheet ID. Keep the ordinary buttons for keyboard and touch.
function useTabDrag(
  tabs: readonly SheetTab[],
  manage: Manage | undefined,
  warn: (message: string) => void,
) {
  const source = useRef<string | undefined>(undefined);
  const [boundary, mark] = useState<number>();
  function clear() {
    source.current = undefined;
    mark(undefined);
  }
  return (index: number) => {
    if (!manage || tabs.length < 2) {
      return {};
    }
    return {
      "data-drop":
        boundary === index
          ? "left"
          : boundary === tabs.length && index === tabs.length - 1
            ? "right"
            : undefined,
      onDragStart(event: DragEvent<HTMLDivElement>) {
        source.current = tabs[index]?.id;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("application/x-dipper-sheet", "move");
      },
      onDragEnd: clear,
      onDragLeave: () => {
        mark(undefined);
      },
      onDragOver(event: DragEvent<HTMLDivElement>) {
        if (source.current !== undefined) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          mark(dropBoundary(event, index));
        }
      },
      onDrop(event: DragEvent<HTMLDivElement>) {
        const from = tabs.findIndex((tab) => tab.id === source.current);
        const tab = tabs[from];
        clear();
        if (!tab) {
          return;
        }
        event.preventDefault();
        const to = dropBoundary(event, index);
        const position = to > from ? to : to + 1;
        if (position !== from + 1) {
          void manage({ op: "moveSheet", sheetId: tab.id, position }).catch((error: unknown) => {
            warn(errorMessage(error));
          });
        }
      },
    };
  };
}

interface TabProps extends TabsProps {
  readonly drag: ReturnType<typeof useTabDrag>;
  readonly tab: SheetTab;
  readonly navigate: (offset: number) => void;
  readonly warn: (message: string) => void;
}
function Tab({ gridId, tab, tabs, active, select, manage, navigate, warn, drag }: TabProps) {
  const [open, toggle] = useState(false);
  const [dialog, setDialog] = useState<TabDialogProps["action"]>();
  const selected = tab.id === active;
  const openMenu = () => {
    toggle(true);
  };
  const rename = () => {
    setDialog("rename");
  };
  const remove = () => {
    setDialog("delete");
  };
  const close = () => {
    setDialog(undefined);
  };
  return (
    <div
      {...drag(tabs.indexOf(tab))}
      className={cn(
        "relative flex shrink-0 items-center border-r",
        "data-[drop]:before:pointer-events-none data-[drop]:before:absolute data-[drop]:before:inset-y-0 data-[drop]:before:w-0.5 data-[drop]:before:bg-info data-[drop=left]:before:left-0 data-[drop=right]:before:right-0",
        selected && "bg-selected shadow-[inset_0_-2px_0_var(--theme-info)]",
      )}
    >
      <TabButton
        tab={tab}
        gridId={gridId}
        active={selected}
        select={select}
        navigate={navigate}
        open={manage ? openMenu : undefined}
      />
      {manage ? (
        <TabMenu
          tab={tab}
          tabs={tabs}
          active={selected}
          open={open}
          toggle={toggle}
          rename={rename}
          remove={remove}
          run={(op) => {
            void manage(op).catch((error: unknown) => {
              warn(errorMessage(error));
            });
          }}
        />
      ) : null}
      {manage && dialog ? (
        <TabDialog tab={tab} action={dialog} tabs={tabs} manage={manage} close={close} />
      ) : null}
    </div>
  );
}

export function SheetTabs(props: TabsProps): ReactNode {
  const { tabs, active, select, actions } = props;
  const list = useRef<HTMLDivElement>(null);
  const [toast, warn] = useToast();
  const drag = useTabDrag(tabs, props.manage, warn);
  useEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.parentElement?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [active]);
  function navigate(index: number) {
    const at = (index + tabs.length) % tabs.length;
    const next = tabs[at];
    if (next) {
      list.current?.querySelectorAll<HTMLButtonElement>('button[role="tab"]')[at]?.focus();
      select(next.id);
    }
  }
  return (
    <div className="flex shrink-0 items-center border-t bg-card">
      {actions ? <AddSheet tabs={tabs} actions={actions} /> : null}
      <div role="tablist" aria-label="Sheets" ref={list} className="flex overflow-x-auto">
        {tabs.map((tab, index) => (
          <Tab
            key={tab.id}
            {...props}
            tab={tab}
            navigate={(offset) => {
              navigate(index + offset);
            }}
            warn={warn}
            drag={drag}
          />
        ))}
      </div>
      {toast}
    </div>
  );
}
