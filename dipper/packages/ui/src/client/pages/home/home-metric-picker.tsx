// Choosing Home’s numbers and dates from the bottom bar. The Dates button
// opens a list of every metric the person's groups can query that can be on Home, grouped by area
// as on the Metrics page. A person checks metrics in the order they want them, picks the days
// the tiles cover (home-range-picker.tsx), and saves, or goes back to the starting numbers over
// the last 7 completed days. Nothing changes until they do one or the other.
import { useDesk } from "./desk.ts";
import { Problem } from "../../states/problem.tsx";
import {
  listed,
  canBeOnHome,
  HOME_METRICS,
  type HomeMetrics,
  type Metric,
} from "@dipper/core/browser";

import { useCallback, useId, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Checkbox } from "../../../vendor/shadcn/checkbox.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import type { Api } from "../../api.ts";
import { Loaded } from "../../states/loaded.tsx";
import { MetricIcon } from "../../components/metric-icon.tsx";
import { useAction } from "../../data/action.ts";
import { useLoad } from "../../data/load.ts";
import { HomeRangeFields, sameRange } from "./home-range-picker.tsx";
import { areaOf, areasOf, areaTitle } from "../../data/metric-area.ts";

type HomeMetricPickerApi = Pick<Api, "listMetrics" | "setHome">;

/** Drops each choice the person has, in one change, and returns the workspace's Home. */
function defaults(home: HomeMetrics) {
  return {
    ...(home.chosen ? { metrics: null } : {}),
    ...(home.range === undefined ? {} : { range: null }),
  };
}

interface PickerProps {
  readonly title: string;
  readonly children: ReactNode;
  readonly api: HomeMetricPickerApi;
  /** What Home shows now. */
  readonly home: HomeMetrics;
  /** Told what Home shows once the person saves a choice or goes back to the default. */
  readonly onChange: (home: HomeMetrics) => void;
}

export function HomeMetricPicker({ api, home, onChange, title, children }: PickerProps): ReactNode {
  const [open, setOpen] = useState(false);
  const {
    desktop: { bindings },
  } = useDesk();
  const ignored = bindings
    .filter((each) => each.ignored.includes("Dates"))
    .map((each) => each.title);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="min-w-28 max-w-[19rem] shrink gap-2 text-[13px]"
          title={title}
        >
          {children}
          <span className="sr-only">Choose metrics</span>
        </Button>
      </PopoverTrigger>
      {open ? (
        <PopoverContent
          aria-label="Dates and metrics"
          align="start"
          side="top"
          sideOffset={12}
          className="w-84 max-w-[calc(100vw-1rem)] p-0"
        >
          <div className="border-b px-4 py-3 text-[12.5px] text-fg-2">
            <p>{title}</p>
            {ignored.length > 0 ? <p>These dates don’t affect {listed(ignored)}.</p> : null}
          </div>
          <Choices
            api={api}
            home={home}
            onDone={(changed) => {
              onChange(changed);
              setOpen(false);
            }}
          />
        </PopoverContent>
      ) : null}
    </Popover>
  );
}

interface ChoicesProps {
  readonly api: HomeMetricPickerApi;
  readonly home: HomeMetrics;
  readonly onDone: (home: HomeMetrics) => void;
}

function Choices({ api, home, onDone }: ChoicesProps): ReactNode {
  const all = useLoad(useCallback(async () => api.listMetrics(), [api]));
  const {
    desktop: { version, starterVersion },
  } = useDesk();
  const [expected] = useState({ version, starterVersion });
  const [picked, setPicked] = useState(() => home.metrics.map(({ name }) => name));
  const [range, setRange] = useState(home.range);
  const { busy, problem, run } = useAction();
  const send = (change: () => Promise<HomeMetrics>): void => {
    run(async () => change().then(onDone));
  };
  const toggle = (name: string): void => {
    setPicked((before) =>
      before.includes(name) ? before.filter((each) => each !== name) : [...before, name],
    );
  };
  // A metric that left the list, as one the person can no longer query, drops out of the choice.
  const offered =
    all.state === "loaded"
      ? new Set(all.value.metrics.filter(canBeOnHome).map(({ name }) => name))
      : undefined;
  const kept = offered === undefined ? picked : picked.filter((name) => offered.has(name));
  const same = kept.join() === home.metrics.map(({ name }) => name).join();
  const sameDays = sameRange(range, home.range);
  return (
    <div className="flex max-h-[min(28rem,70vh)] flex-col">
      <Heading />
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-3">
        <HomeRangeFields range={range} onChange={setRange} />
        <Loaded load={all}>
          {({ metrics }) => <Areas metrics={metrics} picked={kept} onToggle={toggle} />}
        </Loaded>
      </div>
      <Problem text={problem} className="px-4 pb-2 text-[12.5px] text-bad" />
      <Footer
        count={kept.length}
        busy={busy}
        canReset={home.chosen || home.range !== undefined}
        canSave={same ? !sameDays : kept.length > 0}
        onReset={() => {
          send(async () => api.setHome(defaults(home), expected));
        }}
        onSave={() => {
          const metrics = same ? {} : { metrics: kept };
          send(async () =>
            api.setHome({ ...metrics, ...(sameDays ? {} : { range: range ?? null }) }, expected),
          );
        }}
      />
    </div>
  );
}

function Heading(): ReactNode {
  return (
    <div className="border-b px-4 py-3">
      <h2 className="text-sm font-semibold">Choose up to {HOME_METRICS} metrics</h2>
      <p className="mt-1 text-[12.5px] text-fg-2">
        Each shows the days you pick against the same length of time before. Only you see your
        choices.
      </p>
    </div>
  );
}

interface FooterProps {
  /** How many metrics are checked. */
  readonly count: number;
  /** Whether a change is being sent, so neither button takes another. */
  readonly busy: boolean;
  /** Whether the person has a choice of their own to drop, of metrics or of days. */
  readonly canReset: boolean;
  /** Whether the metrics or the days differ from Home, and changed metrics name at least one. */
  readonly canSave: boolean;
  readonly onReset: () => void;
  readonly onSave: () => void;
}

function Footer({ count, busy, canReset, canSave, onReset, onSave }: FooterProps): ReactNode {
  return (
    <div className="flex items-center gap-2 border-t px-4 py-3">
      <p className="mr-auto text-[12.5px] text-fg-2" aria-live="polite">
        {count} of {HOME_METRICS} chosen
      </p>
      <Button variant="ghost" size="sm" disabled={busy || !canReset} onClick={onReset}>
        Use default
      </Button>
      <Button size="sm" disabled={busy || !canSave} onClick={onSave}>
        Save
      </Button>
    </div>
  );
}

interface AreasProps {
  readonly metrics: readonly Metric[];
  readonly picked: readonly string[];
  readonly onToggle: (name: string) => void;
}

/** The metrics that can be on Home, under their areas. */
function Areas({ metrics, picked, onToggle }: AreasProps): ReactNode {
  function heading(area: string) {
    const section = metrics.find((metric) => areaOf(metric) === area)?.section;
    return section === undefined ? areaTitle(area) : `${section} · ${areaTitle(area)}`;
  }
  const offered = metrics.filter(canBeOnHome);
  if (offered.length === 0) {
    return <p className="text-sm text-fg-2">No metric here can be on Home yet.</p>;
  }
  const full = picked.length >= HOME_METRICS;
  return (
    <div className="flex flex-col gap-4">
      {areasOf(offered).map((area) => (
        // A fieldset is never narrower than its longest line unless told it may be.
        <fieldset key={area} className="flex min-w-0 flex-col gap-1">
          <legend className="mb-1 text-[12px] font-semibold tracking-wide text-fg-3 uppercase">
            {heading(area)}
          </legend>
          {offered
            .filter((metric) => areaOf(metric) === area)
            .map((metric) => {
              const checked = picked.includes(metric.name);
              return (
                <Choice
                  key={metric.name}
                  metric={metric}
                  checked={checked}
                  disabled={full && !checked}
                  onToggle={onToggle}
                />
              );
            })}
        </fieldset>
      ))}
    </div>
  );
}

interface ChoiceProps {
  readonly metric: Metric;
  readonly checked: boolean;
  /** Whether the limit is reached, so this one can't be added. */
  readonly disabled: boolean;
  readonly onToggle: (name: string) => void;
}

function Choice({ metric, checked, disabled, onToggle }: ChoiceProps): ReactNode {
  const id = useId();
  return (
    <div className="flex items-start gap-2.5 py-1">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        onCheckedChange={() => {
          onToggle(metric.name);
        }}
      />
      <label
        htmlFor={id}
        className="flex min-w-0 items-start gap-2 text-[13.5px] leading-5 peer-disabled:opacity-50"
      >
        <MetricIcon name={metric.icon} className="mt-0.5 size-4 shrink-0 text-fg-2" />
        <span className="min-w-0 wrap-anywhere">{metric.title}</span>
      </label>
    </div>
  );
}
