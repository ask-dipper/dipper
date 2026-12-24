import type { ReactNode } from "react";
import { todayIn, type InboxAttachment } from "@dipper/core/browser";
import { DayPopover } from "../../inputs/day-picker.tsx";
import { localDateOf } from "../../inputs/date-range.ts";
import { useCallback, useId, useState } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { DialogTitle, DialogDescription } from "../../../vendor/shadcn/dialog.tsx";
import { useLoad } from "../../data/load.ts";
import { Loaded } from "../../states/loaded.tsx";
import type { Reader } from "./model.ts";

import { Choice } from "../../inputs/fields.tsx";

export const FIELD = "grid min-w-0 gap-1.5 text-[13px] font-medium";

type Attach = (attachment: InboxAttachment) => void;
type Chart = Extract<InboxAttachment, { kind: "chart" }>;

export function AttachLink({ add }: { readonly add: Attach }): ReactNode {
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  return (
    <>
      <DialogTitle>Attach a link</DialogTitle>
      <DialogDescription>Use a Dipper page or an HTTP or HTTPS link.</DialogDescription>
      <label className={FIELD}>
        Address
        <Input
          value={url}
          placeholder="/apps/weekly-sales"
          onChange={(e) => {
            setUrl(e.target.value);
          }}
        />
      </label>
      <label className={FIELD}>
        Label
        <Input
          value={title}
          maxLength={160}
          placeholder="Weekly sales"
          onChange={(e) => {
            setTitle(e.target.value);
          }}
        />
      </label>
      <Button
        disabled={!url.trim()}
        onClick={() => {
          add({ kind: "link", url: url.trim(), title: title.trim() || url.trim().slice(0, 160) });
        }}
      >
        Attach link
      </Button>
    </>
  );
}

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

function ChooseMetric({
  metrics,
  measure,
  setMeasure,
}: {
  readonly metrics: readonly { readonly title: string; readonly name: string }[];
  readonly measure: string;
  readonly setMeasure: (name: string) => void;
}) {
  return (
    <label className={FIELD}>
      Metric
      <Choice
        label="Metric"
        value={measure}
        placeholder="Choose a metric"
        disabled={metrics.length === 0}
        options={metrics.map(({ name, title }) => ({ value: name, label: title }))}
        onChange={setMeasure}
      />
      {metrics.length === 0 ? (
        <span className="text-fg-2">There are no metrics with dates.</span>
      ) : null}
    </label>
  );
}

export function AttachChart({
  reader,
  add,
}: {
  readonly reader: Reader;
  readonly add: Attach;
}): ReactNode {
  const { api, clock } = reader;
  const load = useLoad(useCallback(async () => api.listMetrics(), [api]));
  const [measure, setMeasure] = useState("");
  const [granularity, setGranularity] = useState<Chart["granularity"]>("day");
  const today = todayIn(clock.timezone, clock.now);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState(today);
  const metrics =
    load.state === "loaded"
      ? load.value.metrics.filter((m) => m.date !== undefined && m.date.length > 0)
      : [];
  const selected = metrics.find((m) => m.name === measure);
  const attach = () => {
    if (selected?.date !== undefined) {
      add({
        kind: "chart",
        title: selected.title,
        measure,
        date: selected.date,
        from,
        to,
        granularity,
      });
    }
  };
  return (
    <>
      <DialogTitle>Attach a chart</DialogTitle>
      <DialogDescription>
        Dates stay fixed. Each person sees results using their own access.
      </DialogDescription>
      <Loaded load={load}>{() => <ChooseMetric {...{ metrics, measure, setMeasure }} />}</Loaded>
      <Dates today={today} from={from} to={to} onFrom={setFrom} onTo={setTo} />
      <Granularity {...{ granularity, setGranularity }} />
      <Button disabled={!selected || !from || !to || from > to} onClick={attach}>
        Attach chart
      </Button>
    </>
  );
}

export function AttachFile({ add }: { readonly add: Attach }): ReactNode {
  const [problem, setProblem] = useState("");
  const load = async (file: File) => {
    if (file.size > 100_000) {
      setProblem("Choose a file up to 100 KB.");
      return;
    }
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (text.includes("\0")) {
        setProblem("Choose a plain text file.");
        return;
      }
      add({ kind: "file", name: file.name, text });
    } catch {
      setProblem("Choose a readable UTF-8 text file.");
    }
  };
  return (
    <>
      <DialogTitle>Attach a text file</DialogTitle>
      <DialogDescription>
        Share plain text, Markdown or CSV up to 100 KB. Everyone here can read the whole file.
      </DialogDescription>
      <Input
        type="file"
        aria-label="Choose a text file"
        accept=".txt,.md,.csv,.tsv,.json,text/plain,text/csv"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          if (file) {
            void load(file);
          }
        }}
      />
      {problem ? <p className="text-sm text-destructive">{problem}</p> : null}
    </>
  );
}
