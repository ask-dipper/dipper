import type { ReactNode } from "react";
import { todayIn, type InboxAttachment } from "@dipper/core/browser";
import { ChartLineIcon, FileTextIcon, PaperclipIcon, XIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "../../../vendor/shadcn/dialog.tsx";
import { formatDay } from "../../data/format.ts";
import { DayPopover } from "../../inputs/day-picker.tsx";
import { localDateOf } from "../../inputs/date-range.ts";
import { Choice } from "../../inputs/fields.tsx";
import type { Reader } from "./model.ts";

export const FIELD = "grid min-w-0 gap-1.5 text-[13px] font-medium";
export type Chart = Extract<InboxAttachment, { kind: "chart" }>;

export function Dates({
  today,
  from,
  to,
  onFrom,
  onTo,
}: {
  readonly today: string;
  readonly from: string;
  readonly to: string;
  readonly onFrom: (value: string) => void;
  readonly onTo: (value: string) => void;
}): ReactNode {
  const left = useId(),
    right = useId();
  const earliest = localDateOf("1900-01-01");
  const latest = localDateOf(today);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className={FIELD}>
        <label htmlFor={left}>From</label>
        <DayPopover
          id={left}
          day={from || undefined}
          first={earliest}
          last={to ? localDateOf(to) : latest}
          onChange={onFrom}
        />
      </div>
      <div className={FIELD}>
        <label htmlFor={right}>Through</label>
        <DayPopover
          id={right}
          day={to || undefined}
          first={from ? localDateOf(from) : earliest}
          last={latest}
          onChange={onTo}
        />
      </div>
    </div>
  );
}

function Granularity({
  granularity,
  setGranularity,
}: {
  readonly granularity: Chart["granularity"];
  readonly setGranularity: (value: Chart["granularity"]) => void;
}) {
  return (
    <label className={FIELD}>
      Group by
      <Choice
        label="Group by"
        value={granularity}
        options={[
          { value: "day", label: "Day" },
          { value: "week", label: "Week" },
          { value: "month", label: "Month" },
        ]}
        onChange={(value) => {
          if (value === "day" || value === "week" || value === "month") {
            setGranularity(value);
          }
        }}
      />
    </label>
  );
}

function ChartDates({
  chart,
  reader,
  apply,
}: {
  readonly chart: Chart;
  readonly reader: Reader;
  readonly apply: (chart: Chart) => void;
}) {
  const [from, setFrom] = useState(chart.from);
  const [to, setTo] = useState(chart.to);
  const [granularity, setGranularity] = useState(chart.granularity);
  return (
    <>
      <DialogTitle>{chart.title}</DialogTitle>
      <DialogDescription>
        Dates stay fixed. Each person sees the chart with their own access.
      </DialogDescription>
      <Dates
        today={todayIn(reader.clock.timezone, reader.clock.now)}
        from={from}
        to={to}
        onFrom={setFrom}
        onTo={setTo}
      />
      <Granularity {...{ granularity, setGranularity }} />
      <Button
        disabled={!from || !to || from > to}
        onClick={() => {
          apply({ ...chart, from, to, granularity });
        }}
      >
        Apply
      </Button>
    </>
  );
}

function AttachmentLabel({
  file,
  index,
  disabled,
  setEditing,
}: {
  readonly file: InboxAttachment;
  readonly index: number;
  readonly disabled: boolean;
  readonly setEditing: (index: number) => void;
}) {
  return (
    <>
      {" "}
      {file.kind === "chart" ? (
        <Button
          size="sm"
          variant="ghost"
          className="min-w-0 shrink px-0.5"
          disabled={disabled}
          aria-label={`Edit ${file.title} chart`}
          title="Change dates or grouping"
          onClick={() => {
            setEditing(index);
          }}
        >
          <ChartLineIcon className="text-fg-2" />
          <span className="truncate">{file.title}</span>
          <span className="hidden text-xs font-normal text-fg-2 sm:inline">
            {formatDay(file.from)} – {formatDay(file.to)} · {file.granularity}
          </span>
        </Button>
      ) : (
        <>
          <FileTextIcon className="size-4 shrink-0 text-fg-2" />
          <span className="truncate py-1.5">{file.kind === "file" ? file.name : file.title}</span>
        </>
      )}
    </>
  );
}

export function Attachments({
  attachments,
  reader,
  change,
  disabled,
}: {
  readonly attachments: InboxAttachment[];
  readonly reader: Reader;
  readonly change: (items: InboxAttachment[]) => void;
  readonly disabled: boolean;
}): ReactNode {
  const [editing, setEditing] = useState<number>();
  const chart = editing === undefined ? undefined : attachments[editing];
  return (
    <div className="flex max-h-[max(2.75rem,13dvh)] min-w-0 flex-wrap gap-1.5 overflow-y-auto overscroll-contain px-1 pt-1 empty:hidden">
      {attachments.map((file, index) => (
        <div
          key={String(index)}
          className="flex min-w-0 max-w-full items-center gap-1 rounded-control border bg-background pl-2.5 pr-1 text-[13px]"
        >
          <AttachmentLabel {...{ file, index, disabled, setEditing }} />
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={disabled}
            aria-label="Remove attachment"
            onClick={() => {
              change(attachments.filter((_, i) => i !== index));
            }}
          >
            <XIcon />
          </Button>
        </div>
      ))}
      <Dialog
        open={chart?.kind === "chart"}
        onOpenChange={(open) => {
          if (!open) {
            setEditing(undefined);
          }
        }}
      >
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          {chart?.kind === "chart" ? (
            <ChartDates
              reader={reader}
              chart={chart}
              apply={(next) => {
                change(attachments.map((item, i) => (i === editing ? next : item)));
                setEditing(undefined);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export async function readFile(file: File): Promise<InboxAttachment> {
  if (file.size > 100_000) {
    throw new Error("Choose a file up to 100 KB.");
  }
  if (file.name.length > 180) {
    throw new Error("Choose a shorter file name.");
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    throw new Error("Choose a readable UTF-8 text file.");
  }
  if (text.includes("\0")) {
    throw new Error("Choose a plain text file.");
  }
  return { kind: "file", name: file.name, text };
}

export function Paperclip({
  disabled,
  attach,
}: {
  readonly disabled: boolean;
  readonly attach: (files: File[]) => void;
}): ReactNode {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        hidden
        type="file"
        multiple
        aria-label="Choose files"
        accept=".txt,.md,.csv,.tsv,.json,text/plain,text/csv"
        disabled={disabled}
        onChange={(e) => {
          attach(Array.from(e.currentTarget.files ?? []));
          e.currentTarget.value = "";
        }}
      />
      <Button
        size="icon"
        variant="ghost"
        className="rounded-full text-fg-2"
        aria-label="Attach file"
        title="Attach text, Markdown or CSV up to 100 KB each"
        disabled={disabled}
        onClick={() => {
          input.current?.click();
        }}
      >
        <PaperclipIcon className="size-[18px]" />
      </Button>
    </>
  );
}
