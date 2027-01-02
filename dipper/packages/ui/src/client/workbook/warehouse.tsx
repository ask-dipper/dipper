import {
  SheetName,
  type WarehouseRefresh,
  type WorkbookSheet,
  ruleText,
} from "@dipper/core/browser";
import {
  ChevronDownIcon,
  CopyIcon,
  DatabaseIcon,
  LockKeyholeIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Value } from "typebox/value";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import { formatAsOf } from "../data/as-of.ts";
import { useAction } from "../data/action.ts";
import { Problem } from "../states/problem.tsx";
import { ActionDialog } from "../components/action-dialog.tsx";
import { copyName, type SheetTab } from "./structure.ts";
import { NameField } from "./tabs.tsx";
import { useWording } from "../wording/level.tsx";
import { WORKBOOK } from "../wording/workbook.ts";

type WarehouseSheet = Extract<WorkbookSheet, { kind: "warehouse" }>;
type Copy = (name: string) => Promise<void>;
type Refresh = (confirm?: string) => Promise<WarehouseRefresh>;
interface Props {
  readonly timezone: string;
  readonly refresh?: Refresh | undefined;
  readonly sheet: WarehouseSheet;
  readonly tabs: readonly SheetTab[];
  readonly copy: Copy | undefined;
}

function Snapshot({
  sheet,
  tabs,
  copy,
  close,
}: {
  readonly sheet: WarehouseSheet;
  readonly tabs: readonly SheetTab[];
  readonly copy: Copy;
  readonly close: () => void;
}) {
  const say = useWording(WORKBOOK);
  const [name, setName] = useState(() => copyName(tabs, sheet.name));
  const valid = Value.Check(SheetName, name.trim());
  return (
    <ActionDialog
      title="Make an editable copy"
      description={say("copyStays")}
      disabled={!valid}
      onClose={close}
      submit={{ label: "Create copy", busy: "Copying…" }}
      onSubmit={async () => copy(name.trim())}
    >
      <NameField
        name={name}
        setName={setName}
        problem={valid ? undefined : "Use a valid sheet name of up to 31 characters."}
      />
      {sheet.status?.cut === undefined ? null : (
        <p className="text-caption text-fg-2">{`The copy has the same rows. ${sheet.status.cut}`}</p>
      )}
    </ActionDialog>
  );
}

interface SourceDetails {
  readonly sheet: WarehouseSheet;
  readonly refreshed: string;
}

function SourceNotes({ sheet, refreshed }: SourceDetails) {
  const say = useWording(WORKBOOK);
  const { dataset, layout, dates } = sheet.source;
  const { measures = [], dimensions = [], filters = [], segments = [], timeDimension } = dataset;
  const notes: [string, string][] = [
    ["Metrics", measures.join(", ")],
    ["Breakdown", dimensions.join(", ")],
    ["Dates", timeDimension ? `${timeDimension.dimension} · ${ruleText(dates ?? null)}` : ""],
    ["Filters", [...segments, ...filters.map((filter) => JSON.stringify(filter))].join(", ")],
    ["Layout", layout === "monthly" ? say("monthly") : say("flat")],
    ["Last refreshed", refreshed],
  ];
  return (
    <div className="grid gap-3 text-body">
      <dl className="grid gap-2">
        {notes.map(([name, detail]) =>
          detail ? (
            <div key={name}>
              <dt className="text-caption text-fg-2">{name}</dt>
              <dd className="wrap-anywhere">{detail}</dd>
            </div>
          ) : null,
        )}
      </dl>
      <p className="text-caption text-fg-2">
        Ask Dipper for a new tab to change the source. Use formulas on another sheet to work with
        these cells.
      </p>
      {sheet.status?.canSnapshot === false ? (
        <p className="text-caption text-fg-2">
          Editable copies require fresh data that everyone in the workspace can read.
        </p>
      ) : null}
    </div>
  );
}

function SourceButton({ sheet, refreshed }: SourceDetails) {
  const say = useWording(WORKBOOK);
  const metric = sheet.source.dataset.measures?.[0];
  const cube = metric?.split(".")[0] ?? say("company");
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={say("source")}
          className="min-w-0 shrink gap-1.5 text-caption"
        >
          <DatabaseIcon aria-hidden="true" className="size-3.5" />
          <span className="truncate">
            {cube} · {sheet.source.layout === "monthly" ? say("monthly") : say("flat")}
          </span>
          <ChevronDownIcon aria-hidden="true" className="size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={12}
        className="max-h-[65vh] w-80 max-w-[calc(100vw-1.5rem)] overflow-y-auto"
      >
        <SourceNotes sheet={sheet} refreshed={refreshed} />
      </PopoverContent>
    </Popover>
  );
}

function SourceStatus({ sheet }: Pick<Props, "sheet">) {
  const { status } = sheet;
  if (status === undefined) {
    return null;
  }
  const { stale, notice, truncated, cut = truncated ? "Limited result" : undefined } = status;
  const said = [cut, stale ?? notice].filter((text) => text !== undefined);
  return said.length === 0 ? null : (
    <p role="status" className="flex basis-full flex-wrap gap-x-3 pb-1 font-medium">
      {said.map((text) => (
        <span key={text}>{text}</span>
      ))}
    </p>
  );
}

export function AffectedReferences({ items }: { readonly items: string[] }): ReactNode {
  if (!items.length) {
    return null;
  }
  return (
    <div className="space-y-2 text-body">
      <h3 className="font-medium">Affected references</h3>
      <ul className="max-h-52 divide-y overflow-y-auto rounded-md border px-3">
        {items.map((name) => (
          <li className="py-1.5 wrap-anywhere" key={name}>
            {name}
          </li>
        ))}
      </ul>
    </div>
  );
}

function RefreshButton({ refresh }: { readonly refresh: Refresh }) {
  const say = useWording(WORKBOOK);
  const [review, setReview] = useState<Extract<WarehouseRefresh, { status: "review" }>>();
  const { busy, problem, run } = useAction({ again: true });
  const start = () => {
    run(async () => {
      const result = await refresh();
      if (result.status === "review") {
        setReview(result);
      }
    });
  };
  return (
    <>
      <Problem text={problem} className="order-last basis-full pb-1 text-caption" />
      <Button
        variant="ghost"
        size="sm"
        aria-label={say("refresh")}
        disabled={busy}
        className="text-caption"
        onClick={start}
      >
        <RefreshCwIcon className={busy ? "size-3.5 animate-spin" : "size-3.5"} aria-hidden="true" />
        {busy ? "Refreshing…" : "Refresh"}
      </Button>
      {review ? (
        <ActionDialog
          title={say("reviewRefresh")}
          description={review.message}
          submit={{ label: "Apply refresh", busy: "Refreshing…" }}
          onClose={() => {
            setReview(undefined);
          }}
          onSubmit={async () => {
            await refresh(review.confirm);
          }}
        >
          <AffectedReferences items={review.affected} />
        </ActionDialog>
      ) : null}
    </>
  );
}

export function WarehouseBar({ sheet, tabs, copy, refresh, timezone }: Props): ReactNode {
  const [open, setOpen] = useState(false);
  const { status } = sheet;
  const time = status?.loadedAt ?? sheet.placement.refreshedAt;
  const refreshed = formatAsOf(time, timezone, new Date());
  return (
    <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-1 border-b bg-muted/40 px-4 py-1 text-caption text-fg-2">
      <div className="flex min-w-0 grow basis-64 items-center gap-2">
        <LockKeyholeIcon className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="shrink-0 font-medium">Read-only</span>
        <SourceButton sheet={sheet} refreshed={refreshed} />
        <span className="truncate">
          Last refreshed <time dateTime={time}>{refreshed}</time>
        </span>
      </div>
      {refresh ? <RefreshButton refresh={refresh} /> : null}
      {copy && status?.canSnapshot === true ? (
        <Button
          size="sm"
          variant="ghost"
          aria-label="Make editable copy"
          onClick={() => {
            setOpen(true);
          }}
          className="text-caption"
        >
          <CopyIcon className="size-3.5" aria-hidden="true" />
          Make editable copy
        </Button>
      ) : null}
      <SourceStatus sheet={sheet} />
      {copy && open ? (
        <Snapshot
          sheet={sheet}
          tabs={tabs}
          copy={copy}
          close={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
