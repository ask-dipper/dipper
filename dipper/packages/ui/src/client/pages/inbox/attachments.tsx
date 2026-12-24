import type { ReactNode } from "react";
import { chartData, type InboxAttachment, type QueryResult } from "@dipper/core/browser";
import { ArrowUpRightIcon, FileTextIcon } from "lucide-react";
import { useCallback } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { ChartTable } from "../../components/lazy-chart-table.ts";
import { SeriesChart } from "../../components/series-chart.tsx";
import { formatDay } from "../../data/format.ts";
import { useLoad } from "../../data/load.ts";
import { download } from "../../download.ts";
import { Link } from "../../navigation/router.tsx";
import { Loaded } from "../../states/loaded.tsx";
import type { Mailbox } from "./model.ts";

interface AttachmentProps {
  readonly attachment: InboxAttachment;
  readonly api: Mailbox;
  readonly thread: string;
  readonly message: string;
  readonly index: number;
}

function Trend({ measure, result }: { readonly measure: string; readonly result: QueryResult }) {
  const { rows, columns, truncated } = result;
  const dataset = {
    columns,
    current: { dates: null, rows, truncated },
    comparison: null,
    note: null,
  };
  const data = chartData({ y: [measure] }, dataset, {});
  if (!rows.length) {
    return <p className="text-sm text-fg-2">No rows for these dates.</p>;
  }
  return (
    <div className="h-52">
      {data && rows.length > 1 ? (
        <SeriesChart kind="line" data={data} truncated={truncated} />
      ) : (
        <ChartTable result={dataset} formats={{}} />
      )}
    </div>
  );
}

function Chart({
  api,
  thread,
  message,
  index,
  attachment,
}: AttachmentProps & { readonly attachment: Extract<InboxAttachment, { kind: "chart" }> }) {
  const load = useLoad(
    useCallback(
      async (signal: AbortSignal) => api.inboxChart(thread, message, index, signal),
      [api, index, message, thread],
    ),
  );
  return (
    <figure className="grid gap-2 rounded-control border px-4 py-3">
      <figcaption>
        <p className="text-sm font-semibold">{attachment.title}</p>
        <p className="text-xs text-fg-2">
          {formatDay(attachment.from)} – {formatDay(attachment.to)} · By {attachment.granularity} ·
          With your access
        </p>
      </figcaption>
      <Loaded load={load}>
        {(result) => <Trend measure={attachment.measure} result={result} />}
      </Loaded>
    </figure>
  );
}

export function Attachment(props: AttachmentProps): ReactNode {
  const { attachment } = props;
  switch (attachment.kind) {
    case "link":
      return (
        <Link
          href={attachment.url}
          target={attachment.url.startsWith("/") ? "_self" : "_blank"}
          rel="noopener noreferrer"
          className="flex min-w-0 items-center gap-2 rounded-control border p-3 text-sm hover:bg-hover"
        >
          <ArrowUpRightIcon className="size-4 shrink-0 text-fg-2" />
          <span className="min-w-0">
            <span className="block truncate font-medium">{attachment.title}</span>
            <span className="block truncate text-xs text-fg-2">{attachment.url}</span>
          </span>
        </Link>
      );
    case "file":
      return (
        <details className="rounded-control border p-3">
          <summary className="cursor-pointer text-sm font-medium wrap-anywhere">
            <FileTextIcon className="mx-1 inline size-4" />
            {attachment.name}
          </summary>
          <pre className="my-2 max-h-48 overflow-auto rounded bg-sunken p-2 text-xs">
            {attachment.text}
          </pre>
          <Button
            variant="outline"
            size="xs"
            onClick={() => {
              download(attachment.name, "text/plain", new Blob([attachment.text]));
            }}
          >
            Download text
          </Button>
        </details>
      );
    case "chart":
      return <Chart {...props} attachment={attachment} />;
  }
}
