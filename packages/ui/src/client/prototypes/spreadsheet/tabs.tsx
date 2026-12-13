// #273. The tab strip owns creation. Imported rows are also available from the header.
import { ChevronDown, Database, FileSpreadsheet, LockKeyhole, Plus, Table2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import Type from "typebox";
import { Value } from "typebox/value";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "../../../vendor/shadcn/dialog.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import type { Editor } from "./engine.ts";
import { WarehouseDialog, focusAfterMount } from "./query-builder.tsx";
import { extent, type Dataset } from "./warehouse.ts";
import { money } from "./plan.ts";

const csvRows = Type.Array(Type.Array(Type.String(), { minItems: 1, maxItems: 52 }), {
  minItems: 1,
  maxItems: 500,
});
async function readFile(file: File) {
  if (file.size > 1000000) {
    throw new Error("Choose a CSV smaller than 1 MB for this prototype.");
  }
  const { parse } = await import("csv-parse/browser/esm/sync");
  const rows: unknown = parse(await file.text(), { bom: true, skip_empty_lines: true });
  if (!Value.Check(csvRows, rows)) {
    throw new Error("Choose a CSV with up to 500 rows and 52 columns.");
  }
  return rows;
}

function CsvDialog({ editor, close }: { editor: Editor; close: () => void }) {
  const [rows, setRows] = useState<string[][]>([]);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  async function load(file: File) {
    setLoading(true);
    setError("");
    setRows([]);
    try {
      setRows(await readFile(file));
      setName(
        file.name
          .replace(/\.csv$/i, "")
          .replace(/[^a-z0-9 _-]/gi, " ")
          .trim()
          .slice(0, 31),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to read this file.");
    } finally {
      setLoading(false);
    }
  }
  return (
    <DialogContent onOpenAutoFocus={focusAfterMount} className="bg-card">
      <DialogTitle>Upload CSV</DialogTitle>
      <DialogDescription>
        Create an editable tab from a snapshot. This file stays in your browser.
      </DialogDescription>
      <Input
        type="file"
        accept=".csv,text/csv"
        aria-label="Choose CSV"
        disabled={loading}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void load(file);
          }
        }}
      />
      {rows.length > 0 && (
        <>
          <div className="text-sm text-fg-2">
            {rows.length} rows · {rows[0]?.length} columns
          </div>
          <label className="space-y-2 text-sm">
            Tab name
            <Input
              maxLength={31}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError("");
              }}
            />
          </label>
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button
          disabled={loading || rows.length === 0 || !name.trim()}
          onClick={() => {
            try {
              editor.add(name.trim(), rows);
              close();
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : "Could not add the tab.");
            }
          }}
        >
          Add editable tab
        </Button>
      </div>
    </DialogContent>
  );
}

type Page = "menu" | "warehouse" | "csv" | undefined;
interface Props {
  editor: Editor;
  latest: boolean;
}
export function AddTab({ editor, latest }: Props): ReactNode {
  const [page, setPage] = useState<Page>();
  function close() {
    setPage(undefined);
  }
  const entries = [
    {
      title: "Blank sheet",
      detail: "Start with an empty grid",
      icon: Table2,
      action: () => {
        close();
        editor.add();
      },
    },
    {
      title: "Warehouse data",
      detail: "Connect a read-only tab",
      icon: Database,
      action: () => {
        setPage("warehouse");
      },
    },
    {
      title: "Upload CSV",
      detail: "Import an editable snapshot",
      icon: FileSpreadsheet,
      action: () => {
        setPage("csv");
      },
    },
  ];
  return (
    <>
      <Popover
        open={page === "menu"}
        onOpenChange={(open) => {
          setPage(open ? "menu" : undefined);
        }}
      >
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="absolute bottom-0.5 left-1 z-10"
            aria-label="Add tab"
            title="Add tab"
          >
            <Plus className="size-5" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          onOpenAutoFocus={focusAfterMount}
          className="w-64 bg-card p-1.5"
          side="top"
          align="start"
          sideOffset={8}
        >
          {entries.map(({ title, detail, icon: Icon, action }) => (
            <button
              type="button"
              className="flex w-full items-center gap-3 rounded-control p-2.5 text-left hover:bg-hover focus:bg-hover"
              key={title}
              onClick={action}
            >
              <Icon size={17} className="text-fg-2" />
              <span className="text-sm font-medium">
                {title}
                <span className="block text-xs font-normal text-fg-2">{detail}</span>
              </span>
            </button>
          ))}
        </PopoverContent>
      </Popover>
      <Dialog
        open={page === "warehouse" || page === "csv"}
        onOpenChange={(open) => {
          if (!open) {
            close();
          }
        }}
      >
        {page === "warehouse" && <WarehouseDialog editor={editor} latest={latest} close={close} />}
        {page === "csv" && <CsvDialog editor={editor} close={close} />}
      </Dialog>
    </>
  );
}

function Rows({ editor, data, close }: { editor: Editor; data: Dataset; close: () => void }) {
  const target = editor.target() ?? "";
  const [error, setError] = useState("");
  function insert(key: string) {
    try {
      editor.insert(key);
      close();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not insert the formula.");
    }
  }
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-xs text-fg-2">
        <span>
          {data.months.length === 1
            ? data.months[0]
            : [data.months[0], data.months.at(-1)].join(" – ")}
        </span>
        <button
          className="font-medium text-info hover:underline"
          type="button"
          onClick={() => {
            editor.reveal(data);
            close();
          }}
        >
          Show {extent(data)}
        </button>
      </div>
      <p className="text-xs leading-5">
        {target
          ? `Select a row to insert its sum in ${target}.`
          : "Select a blank cell on an editable tab to insert a sum."}
      </p>
      <div className="space-y-1">
        {data.rows.map((row) => (
          <button
            type="button"
            key={row.key}
            disabled={!target}
            className="block w-full rounded-control bg-sunken px-2.5 py-2 text-left enabled:hover:bg-selected"
            onClick={() => {
              insert(row.key);
            }}
          >
            <span className="flex items-center justify-between text-sm font-medium">
              {row.labels.filter(Boolean).join(" / ")}
              <span>{money(row.values.reduce((a, b) => a + b, 0))}</span>
            </span>
            <code className="block break-all text-xs text-fg-2">=SUM({row.key})</code>
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-xs text-bad">
          {error}
        </p>
      )}
    </div>
  );
}

export function Sources({ editor, latest }: Props): ReactNode {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState("");
  const sources = open ? editor.sources(latest) : [];
  const data = sources.find((s) => s.name === selected) ?? sources[0];
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setSelected(editor.current());
        }
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost">
          <Database />
          Warehouse
          <ChevronDown />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        onOpenAutoFocus={focusAfterMount}
        className="max-h-[75dvh] w-[350px] space-y-3 overflow-auto bg-card"
        align="end"
      >
        <div className="text-sm font-semibold">Warehouse tabs</div>
        <div className="flex flex-wrap gap-1">
          {sources.map((source) => (
            <button
              key={source.name}
              type="button"
              className="flex items-center gap-1.5 rounded-control px-2 py-1.5 text-xs hover:bg-hover aria-pressed:bg-selected aria-pressed:text-info"
              aria-pressed={data?.name === source.name}
              onClick={() => {
                setSelected(source.name);
              }}
            >
              <LockKeyhole size={12} />
              {source.name}
            </button>
          ))}
        </div>
        {data && (
          <Rows
            key={data.name}
            editor={editor}
            data={data}
            close={() => {
              setOpen(false);
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}
