import { MAX_SHEETS, SheetName, type WorkbookSheet } from "@dipper/core/browser";
import { DatabaseIcon, Link2Icon, PlusIcon, FileSpreadsheetIcon, FileUpIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Value } from "typebox/value";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Input } from "../../vendor/shadcn/input.tsx";
import { Label } from "../../vendor/shadcn/label.tsx";
import { usePageChat } from "../page-chat.ts";
import { ActionDialog } from "../components/action-dialog.tsx";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import type { Snapshot } from "./csv.ts";
import { CsvFile, CsvPreview } from "./csv-preview.tsx";

interface SheetActions {
  readonly blank: (name: string) => void;
  readonly available: number;
  readonly upload: (name: string, cells: WorkbookSheet["cells"]) => Promise<void>;
}

export type SheetTab = Pick<WorkbookSheet, "id" | "name"> & {
  readonly kind?: WorkbookSheet["kind"];
};
interface TabsProps {
  readonly gridId: string;
  readonly tabs: readonly SheetTab[];
  readonly active: string;
  readonly select: (id: string) => void;
  readonly actions?: SheetActions | undefined;
}

type Mode = "blank" | "csv";
function NewTab({ open, full }: { readonly open: (mode: Mode) => void; readonly full: boolean }) {
  const chat = usePageChat();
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
      <DropdownMenuContent side="top" align="start" className="min-w-44">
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
          title={chat ? "Describe a dataset in Ask Dipper" : "Chat is unavailable on this server."}
        >
          <DatabaseIcon aria-hidden="true" />
          Warehouse data
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            open("csv");
          }}
        >
          <FileUpIcon aria-hidden="true" />
          Upload CSV
        </DropdownMenuItem>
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

function NameField({
  name,
  setName,
  problem,
}: {
  readonly name: string;
  readonly setName: (name: string) => void;
  readonly problem: string | undefined;
}) {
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
      {problem === undefined ? null : (
        <span role="alert" className="text-sm text-destructive">
          {problem}
        </span>
      )}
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
      await actions.upload(title, table.cells);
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

export function SheetTabs({ gridId, tabs, active, select, actions }: TabsProps): ReactNode {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [active]);
  return (
    <div className="flex shrink-0 items-center border-t bg-card">
      {actions === undefined ? null : <AddSheet tabs={tabs} actions={actions} />}
      <div role="tablist" aria-label="Sheets" ref={list} className="flex overflow-x-auto">
        {tabs.map(({ id, name, kind }, i) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active === id}
            aria-controls={gridId}
            tabIndex={active === id ? 0 : -1}
            className="flex h-10 shrink-0 items-center gap-1.5 border-r px-4 text-sm font-medium text-fg-2 hover:bg-hover focus-visible:outline-offset-[-3px] aria-selected:bg-selected aria-selected:text-foreground aria-selected:shadow-[inset_0_-2px_0_var(--theme-info)]"
            onKeyDown={(event) => {
              if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") {
                return;
              }
              event.preventDefault();
              const target =
                (i + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
              const next = tabs[target];
              if (next !== undefined) {
                list.current?.querySelectorAll("button")[target]?.focus();
                select(next.id);
              }
            }}
            onClick={() => {
              select(id);
            }}
          >
            {kind === "warehouse" ? <DatabaseIcon className="size-3.5" aria-hidden="true" /> : null}
            {kind === "output" ? <Link2Icon className="size-3.5" aria-hidden="true" /> : null}
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}
