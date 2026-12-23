import {
  DateRangeValue,
  inputsToSearch,
  listed,
  summarySources,
  type DynamicSummary,
  type DynamicSummaryResult,
} from "@dipper/core/browser";
import { RefreshCwIcon } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { Value } from "typebox/value";
import { Button } from "../../../vendor/shadcn/button.tsx";
import type { Api } from "../../api.ts";
import { settle } from "../../data/load.ts";
import { useReportDrawn } from "../../data/ready.tsx";
import { useEvery, useRefreshedAt } from "../../data/refresh.ts";
import { sinceText } from "../../data/when.ts";
import { ruleText } from "../../inputs/date-range-text.ts";
import { inputLabel } from "../../inputs/label.ts";
import { useSearch } from "../../navigation/location.tsx";
import { usePage } from "../../page.ts";
import { Frame } from "../frame.tsx";
import { MarkdownText } from "../markdown.tsx";

const MINUTE = 60_000;
const EMPTY = { text: null, updatedAt: null };
interface Props {
  readonly component: DynamicSummary;
}
type CardProps = Props & { readonly read: Api["summary"]; readonly cachedOnly: boolean };

/** A new prompt, source, draft or filter must never show the previous answer, even for one frame. */
export function SummaryView({ component }: Props): ReactNode {
  const { app, inputs, api } = usePage();
  const search = new URLSearchParams(useSearch());
  const capture = search.get("summaryCapture") === "1";
  const sources = summarySources(app, component);
  const skip = capture || api.summary === undefined || sources.length === 0;
  useReportDrawn(component.id, skip);
  if (capture) {
    return null;
  }
  if (api.summary === undefined || sources.length === 0) {
    return (
      <Frame briefing id={component.id} title={component.title ?? "Dynamic summary"}>
        <p className="text-sm text-fg-2">
          {sources.length === 0
            ? "There are no data cards to summarize."
            : "Open this app in Dipper to read the summary."}
        </p>
      </Frame>
    );
  }
  const cachedOnly = search.get("summaryCached") === "1";
  const { at: _at, ...settings } = component;
  const sourceSettings = sources.map(({ at: _position, ...source }) => source);
  const key = JSON.stringify([
    app.id,
    api.datasetSource !== undefined,
    cachedOnly,
    settings,
    sourceSettings,
    inputsToSearch(app, { ...inputs, ...component.fixed }).toString(),
  ]);
  return <SummaryCard key={key} component={component} read={api.summary} cachedOnly={cachedOnly} />;
}

/** Only a button press forces generation. Background checks let the server decide if it's due. */
function useSummary({ component, read, cachedOnly }: CardProps) {
  const { app, inputs } = usePage();
  const [result, setResult] = useState<DynamicSummaryResult>(EMPTY);
  const [request, setRequest] = useState<"check" | "refresh" | undefined>("check");
  const check = useCallback(() => {
    setRequest((current) => current ?? "check");
  }, []);
  useEvery(check, cachedOnly || component.refresh?.kind === "manual" ? undefined : MINUTE);
  const load = useEffectEvent(async (refresh: boolean, signal: AbortSignal) =>
    settle(
      read(
        {
          app: app.id,
          component: component.id,
          inputs,
          ...(cachedOnly ? { cachedOnly: true } : {}),
          ...(refresh ? { refresh: true } : {}),
        },
        signal,
      ),
    ),
  );
  useEffect(() => {
    if (request === undefined) {
      return undefined;
    }
    const controller = new AbortController();
    void load(request === "refresh", controller.signal).then((answer) => {
      if (controller.signal.aborted) {
        return;
      }
      if (answer.state === "loaded") {
        setResult(answer.value);
      } else if (answer.state === "failed") {
        // The server supplies stale text only when it is still safe for this reader.
        setResult({ ...EMPTY, problem: answer.message });
      }
      setRequest(undefined);
    });
    return () => {
      controller.abort();
    };
  }, [request]);
  useReportDrawn(component.id, request === undefined);
  return {
    result,
    busy: request !== undefined,
    refresh: () => {
      setRequest("refresh");
    },
  };
}

function statusText(
  { problem, updatedAt, text }: DynamicSummaryResult,
  busy: boolean,
  now: number,
  timezone: string,
): string {
  if (busy) {
    return "Updating…";
  }
  if (problem !== undefined) {
    return text === null ? "Refresh failed" : "Refresh failed · Showing last result";
  }
  return updatedAt === null ? "" : `Updated ${sinceText(updatedAt, new Date(now), timezone)}`;
}

function SummaryCard(props: CardProps): ReactNode {
  const { component, cachedOnly } = props;
  const { timezone } = usePage();
  const { result, busy, refresh } = useSummary(props);
  const now = useRefreshedAt(cachedOnly ? undefined : MINUTE);
  const failed = result.problem !== undefined && !busy;
  const title = component.title ?? "Dynamic summary";
  const status = (
    <SummaryStatus
      busy={busy}
      failed={failed}
      message={statusText(result, busy, now, timezone)}
      refresh={refresh}
      cachedOnly={cachedOnly}
    />
  );
  return (
    <Frame briefing id={component.id} title={title} status={status}>
      <SummaryBody
        component={component}
        busy={busy}
        result={result}
        failed={failed}
        cachedOnly={cachedOnly}
      />
    </Frame>
  );
}

function SummaryStatus({
  busy,
  failed,
  message,
  refresh,
  cachedOnly,
}: {
  busy: boolean;
  failed: boolean;
  message: string;
  refresh: () => void;
  cachedOnly: boolean;
}): ReactNode {
  const label = failed ? "Retry" : "Refresh";
  return (
    <>
      <span
        role="status"
        title={message}
        className={`@max-md/briefing:sr-only text-xs ${failed ? "text-bad" : "text-fg-2"}`}
      >
        {message}
      </span>
      {cachedOnly ? null : (
        <Button
          data-export-hidden
          aria-label={label}
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={refresh}
        >
          <RefreshCwIcon />
          <span className="@max-xs/briefing:hidden">{label}</span>
        </Button>
      )}
    </>
  );
}

function SummaryBody({
  component,
  busy,
  result,
  failed,
  cachedOnly,
}: Props & {
  busy: boolean;
  result: DynamicSummaryResult;
  failed: boolean;
  cachedOnly: boolean;
}): ReactNode {
  return (
    <div
      data-fit
      data-summary-export={cachedOnly || undefined}
      className="flex h-full flex-col gap-2 overflow-auto wrap-anywhere"
    >
      <FixedLabels component={component} />
      {failed ? (
        <p role="alert" className="text-xs text-bad">
          {result.problem}
        </p>
      ) : null}
      {result.text === null ? (
        failed ? null : (
          <p className="text-sm text-fg-2">
            {busy ? "Reading the data…" : "No summary yet for these filters."}
          </p>
        )
      ) : (
        <MarkdownText
          links={false}
          text={result.text}
          className="h-auto shrink-0 border-l-[3px] border-l-(--theme-accent) py-1 pl-4 text-base leading-7"
        />
      )}
    </div>
  );
}

function fixedText(value: unknown): string {
  if (Value.Check(DateRangeValue, value)) {
    return ruleText(value);
  }
  if (Array.isArray(value)) {
    return listed(value.map(String));
  }
  return typeof value === "string" || typeof value === "number" ? String(value) : "All";
}

function FixedLabels({ component }: Props): ReactNode {
  const { app } = usePage();
  const filters = Object.entries(component.fixed ?? {}).flatMap(([name, value]) => {
    const input = app.inputs?.[name];
    return input === undefined ? [] : [`${inputLabel(name, input)}: ${fixedText(value)}`];
  });
  return filters.length === 0 ? null : (
    <p className="text-xs text-fg-2">Fixed filters · {listed(filters)}</p>
  );
}
