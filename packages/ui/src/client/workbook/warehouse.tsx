import { SheetName, type WorkbookSheet } from "@dipper/core/browser";
import { ChevronDownIcon, CopyIcon, DatabaseIcon, LockKeyholeIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Value } from "typebox/value";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Input } from "../../vendor/shadcn/input.tsx";
import { Label } from "../../vendor/shadcn/label.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import { ActionDialog } from "../components/action-dialog.tsx";
import { ruleText } from "../inputs/date-range-text.ts";

type WarehouseSheet = Extract<WorkbookSheet, { kind: "warehouse" }>;
type Copy = (name: string) => Promise<void>;
interface Props {
  readonly sheet: WarehouseSheet;
  readonly copy: Copy | undefined;
}

function Snapshot({
  sheet,
  copy,
  close,
}: {
  readonly sheet: WarehouseSheet;
  readonly copy: Copy;
  readonly close: () => void;
}) {
  const [name, setName] = useState(() => `${sheet.name.slice(0, 26)} copy`);
  const id = useId();
  const valid = Value.Check(SheetName, name.trim());
  return (
    <ActionDialog
      title="Make an editable copy"
      description="These values will stay in the workbook when the warehouse tab refreshes. Anyone who can open this workbook can see the copy."
      disabled={!valid}
      onClose={close}
      submit={{ label: "Create copy", busy: "Copying…" }}
      onSubmit={async () => copy(name.trim())}
    >
      <div className="grid gap-2">
        <Label htmlFor={id}>Sheet name</Label>
        <Input
          id={id}
          value={name}
          maxLength={31}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
        {valid ? null : (
          <p role="alert" className="text-sm text-destructive">
            Use a valid sheet name of up to 31 characters.
          </p>
        )}
      </div>
    </ActionDialog>
  );
}

function SourceNotes({ sheet }: { readonly sheet: WarehouseSheet }) {
  const { dataset, layout, dates } = sheet.source;
  const { measures = [], dimensions = [], filters = [], segments = [], timeDimension } = dataset;
  const notes: [string, string][] = [
    ["Metrics", measures.join(", ")],
    ["Breakdown", dimensions.join(", ")],
    ["Dates", timeDimension ? `${timeDimension.dimension} · ${ruleText(dates ?? null)}` : ""],
    ["Filters", [...segments, ...filters.map((filter) => JSON.stringify(filter))].join(", ")],
    ["Layout", layout === "monthly" ? "Monthly pivot" : "Flat table"],
  ];
  return (
    <div className="grid gap-3 text-sm">
      <dl className="grid gap-2">
        {notes.map(([name, detail]) =>
          detail ? (
            <div key={name}>
              <dt className="text-xs text-fg-2">{name}</dt>
              <dd className="wrap-anywhere">{detail}</dd>
            </div>
          ) : null,
        )}
      </dl>
      <p className="text-xs text-fg-2">
        Ask Dipper for a new tab to change the source. Use formulas on another sheet to work with
        these cells.
      </p>
      {sheet.status?.canSnapshot === false ? (
        <p className="text-xs text-fg-2">
          Editable copies require fresh data that everyone in the workspace can read.
        </p>
      ) : null}
    </div>
  );
}

function SourceButton({ sheet }: { readonly sheet: WarehouseSheet }) {
  const metric = sheet.source.dataset.measures?.[0];
  const cube = metric?.split(".")[0] ?? "Warehouse";
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Warehouse source"
          className="min-w-0 gap-1.5 text-xs"
        >
          <DatabaseIcon aria-hidden="true" className="size-3.5" />
          <span className="truncate">
            {cube} · {sheet.source.layout === "monthly" ? "Monthly pivot" : "Flat table"}
          </span>
          <ChevronDownIcon aria-hidden="true" className="size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-[65vh] w-80 overflow-y-auto">
        <SourceNotes sheet={sheet} />
      </PopoverContent>
    </Popover>
  );
}

function Freshness({ sheet }: { readonly sheet: WarehouseSheet }) {
  const { status } = sheet;
  const time = status?.loadedAt ?? sheet.placement.refreshedAt;
  return (
    <>
      {" "}
      <span className="hidden truncate sm:block">
        Last refreshed{" "}
        <time dateTime={time}>
          {new Date(time).toLocaleString("en-US", {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}
        </time>
      </span>
      {status?.truncated === true ? <span className="font-medium">Limited result</span> : null}
      {status?.stale !== undefined ? (
        <span role="status" className="font-medium">
          {status.stale}
        </span>
      ) : null}
    </>
  );
}

export function WarehouseBar({ sheet, copy }: Props): ReactNode {
  const [open, setOpen] = useState(false);
  const { status } = sheet;
  return (
    <div className="flex min-w-0 shrink-0 items-center gap-2 border-b bg-muted/40 px-4 py-1 text-xs text-fg-2">
      <LockKeyholeIcon className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="shrink-0 font-medium">Read-only</span>
      <SourceButton sheet={sheet} />
      <Freshness sheet={sheet} />
      <div className="ml-auto flex items-center gap-1">
        {copy && status?.canSnapshot === true ? (
          <Button
            size="sm"
            variant="ghost"
            aria-label="Make editable copy"
            onClick={() => {
              setOpen(true);
            }}
            className="text-xs"
          >
            <CopyIcon className="size-3.5" aria-hidden="true" />
            <span className="hidden md:inline">Make editable copy</span>
          </Button>
        ) : null}
      </div>
      {copy && open ? (
        <Snapshot
          sheet={sheet}
          copy={copy}
          close={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
