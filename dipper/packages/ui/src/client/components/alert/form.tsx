// The alert form (concept/alerts.md#the-check): a preset check on one of a component's measures,
// a schedule, and a preview on current data before the alert is made. Advanced shows the SQL and
// the cron expression the choices wrote, for the person to change.
import {
  checkValues,
  COMPARISONS,
  cronOf,
  loadScheduleInWords,
  pathOf,
  presetName,
  presetSql,
  type AlertStart,
  type AlertView,
  type CheckResult,
  type Comparison,
} from "@dipper/core/browser";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Problem } from "../../states/problem.tsx";
import type { AlertCheck, AlertCommands } from "../../stack-api.ts";
import { useAction } from "../../data/action.ts";
import { Choice } from "../../inputs/fields.tsx";
import { Link } from "../../navigation/location.tsx";
import { Delivery, delivery, type Channel } from "./delivery.tsx";
import { DEFAULT_TIMING, plainOf, ScheduleChoices, type Timing } from "./schedule.tsx";

type FormApi = Pick<AlertCommands, "previewAlert" | "createAlert">;

/** The schedule in words, whose cron parser loads the first time the form shows. */
const ScheduleWords = lazy(async () => {
  const inWords = await loadScheduleInWords();
  return {
    default: function InWords({ schedule }: { readonly schedule: string }): ReactNode {
      return `${inWords(schedule)}, in your workspace’s time zone.`;
    },
  };
});

interface AlertFormProps {
  readonly api: FormApi;
  readonly start: AlertStart;
  /** The app the alert comes from, which its page and messages link back to. */
  readonly app: string;
}

const LABEL = "flex flex-col gap-1.5 text-[13px] font-medium";
const AREA =
  "min-h-24 rounded-control border bg-background px-3 py-2 font-mono text-[12.5px] outline-none focus-visible:ring-2 focus-visible:ring-ring";

const COMPARISON_OPTIONS = Object.entries(COMPARISONS).map(([value, { words }]) => ({
  value,
  label: words,
}));

const comparisonOf = (value: string): Comparison =>
  value === "below" || value === "reaches" ? value : "above";

/** What the person chose, and what they typed over it under Advanced. */
interface Draft {
  readonly channel: Channel;
  readonly measure: string;
  readonly comparison: Comparison;
  readonly threshold: string;
  readonly timing: Timing;
  readonly name?: string | undefined;
  readonly note: string;
  readonly sql?: string | undefined;
  readonly schedule?: string | undefined;
}

/** The preset the person chose, once its threshold is a number, and what it is called until then. */
function presetOf({ measure, comparison, ...draft }: Draft, start: AlertStart) {
  const threshold = Number(draft.threshold);
  const ready = draft.threshold.trim() !== "" && Number.isFinite(threshold);
  const title = start.measures.find(({ name }) => name === measure)?.title ?? measure;
  const preset = { measure, comparison, threshold: ready ? threshold : 0 };
  const name = ready ? presetName(preset, title) : `${title} ${COMPARISONS[comparison].words}`;
  return { ready, preset, name };
}

/** The form's values as the alert takes them, or what is still missing. */
function settingsOf(draft: Draft, start: AlertStart) {
  const { ready, preset, name } = presetOf(draft, start);
  const { sql } = draft;
  const timing = plainOf(draft.timing);
  const check: AlertCheck = sql === undefined ? { preset } : { sql };
  return {
    ready: ready || sql !== undefined,
    name: draft.name ?? name,
    /** What the command takes, which writes the same SQL and cron line the form shows. */
    asked: { check, schedule: draft.schedule ?? timing },
    sql: sql ?? presetSql(preset),
    schedule: draft.schedule ?? cronOf(timing),
  };
}

/** What the check would do now, such as "This would send now: value 60,112, threshold 50,000." */
function previewWords({ triggered, row }: CheckResult): string {
  const values = checkValues(row).map(([name, text]) => `${name} ${text}`);
  const verdict = triggered ? "This would send now" : "This would not send now";
  return values.length === 0 ? `${verdict}.` : `${verdict}: ${values.join(", ")}.`;
}

const FIRST: Omit<Draft, "measure"> = {
  comparison: "above",
  channel: "both",
  threshold: "",
  timing: DEFAULT_TIMING,
  note: "",
};

function WhenAndWhere({
  draft,
  settings,
  change,
}: {
  readonly draft: Draft;
  readonly settings: ReturnType<typeof settingsOf>;
  readonly change: (patch: Partial<Draft>) => void;
}) {
  return (
    <>
      <div className={LABEL}>
        Check it
        <ScheduleChoices
          timing={draft.timing}
          onChange={(timing) => {
            change({ timing, schedule: undefined });
          }}
        />
        <span className="text-[12.5px] font-normal text-fg-3">
          <Suspense fallback={null}>
            <ScheduleWords schedule={settings.schedule} />
          </Suspense>
        </span>
      </div>
      <Delivery
        value={draft.channel}
        onChange={(channel) => {
          change({ channel });
        }}
      />
    </>
  );
}

export function AlertForm({ api, start, app }: AlertFormProps): ReactNode {
  const [draft, setDraft] = useState<Draft>({ ...FIRST, measure: start.measures[0]?.name ?? "" });
  const [preview, setPreview] = useState<string>();
  const [made, setMade] = useState<AlertView>();
  const { problem, busy, run } = useAction({ again: true });
  const change = (changes: Partial<Draft>) => {
    setDraft({ ...draft, ...changes });
    setPreview(undefined);
  };
  const settings = settingsOf(draft, start);
  const make = async () => {
    const { name, asked } = settings;
    const note = draft.note.trim();
    const alert = {
      name,
      channel: draft.channel,
      query: start.query,
      ...asked.check,
      schedule: asked.schedule,
      app,
    };
    setMade(await api.createAlert(note === "" ? alert : { ...alert, note }));
  };
  const check = async () => {
    setPreview(previewWords(await api.previewAlert(start.query, settings.asked.check)));
  };
  if (made !== undefined) {
    return <Made alert={made} />;
  }
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        run(make);
      }}
    >
      <Condition draft={draft} start={start} change={change} />
      <WhenAndWhere {...{ draft, settings, change }} />
      <Words draft={draft} name={settings.name} change={change} />
      <Advanced sql={settings.sql} schedule={settings.schedule} change={change} />
      <Footer
        preview={preview}
        problem={problem}
        disabled={busy || !settings.ready}
        onPreview={() => {
          run(check);
        }}
      />
    </form>
  );
}

/** What the check would do now, why the last action failed, and the form's two buttons. */
function Footer({
  preview,
  problem,
  disabled,
  onPreview,
}: {
  readonly preview: string | undefined;
  readonly problem: string | undefined;
  readonly disabled: boolean;
  readonly onPreview: () => void;
}): ReactNode {
  return (
    <>
      {preview === undefined ? null : <p className="text-[13px] text-fg-2">{preview}</p>}
      <Problem text={problem} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onPreview}>
          Preview
        </Button>
        <Button type="submit" size="sm" disabled={disabled}>
          Make alert
        </Button>
      </div>
    </>
  );
}

interface PartProps {
  readonly draft: Draft;
  readonly change: (changes: Partial<Draft>) => void;
}

/** The measure, how it is compared, and the threshold. */
function Condition({ draft, start, change }: PartProps & { readonly start: AlertStart }) {
  return (
    <div className={LABEL}>
      Tell me when
      <div className="flex flex-wrap items-center gap-2">
        {start.measures.length > 1 ? (
          <Choice
            label="Measure"
            value={draft.measure}
            options={start.measures.map(({ name, title }) => ({ value: name, label: title }))}
            onChange={(measure) => {
              change({ measure, sql: undefined });
            }}
          />
        ) : (
          <span className="font-normal">{start.measures[0]?.title}</span>
        )}
        <Choice
          label="Comparison"
          value={draft.comparison}
          options={COMPARISON_OPTIONS}
          onChange={(value) => {
            change({ comparison: comparisonOf(value), sql: undefined });
          }}
        />
        <Input
          className="h-8 w-32"
          aria-label="Threshold"
          inputMode="decimal"
          placeholder="50000"
          value={draft.threshold}
          onChange={(event) => {
            change({ threshold: event.target.value, sql: undefined });
          }}
        />
      </div>
    </div>
  );
}

/** The alert's name, which follows the condition until the person types one, and its note. */
function Words({ draft, name, change }: PartProps & { readonly name: string }): ReactNode {
  return (
    <>
      <label className={LABEL}>
        Name
        <Input
          className="h-8"
          maxLength={120}
          value={name}
          onChange={(event) => {
            change({ name: event.target.value });
          }}
        />
      </label>
      <label className={LABEL}>
        Note
        <Input
          className="h-8"
          maxLength={200}
          placeholder="One line sent with the alert, such as Check the Meta campaigns"
          value={draft.note}
          onChange={(event) => {
            change({ note: event.target.value });
          }}
        />
      </label>
    </>
  );
}

/** The check's SQL and the schedule's cron expression, as written, to change by hand. */
function Advanced({
  sql,
  schedule,
  change,
}: Pick<PartProps, "change"> & { readonly sql: string; readonly schedule: string }): ReactNode {
  return (
    <details className="flex flex-col gap-3 text-[13px]">
      <summary className="cursor-pointer font-medium text-fg-2">Advanced</summary>
      <label className={`${LABEL} mt-3`}>
        Check
        <textarea
          className={AREA}
          aria-label="Check SQL"
          spellCheck={false}
          value={sql}
          onChange={(event) => {
            change({ sql: event.target.value });
          }}
        />
        <span className="text-[12.5px] font-normal text-fg-3">
          One SELECT over the table result that returns one row with a true or false column named
          triggered.
        </span>
      </label>
      <label className={`${LABEL} mt-3`}>
        Schedule
        <Input
          className="h-8 font-mono"
          aria-label="Cron expression"
          value={schedule}
          onChange={(event) => {
            change({ schedule: event.target.value });
          }}
        />
        <span className="text-[12.5px] font-normal text-fg-3">
          Minute, hour, day of the month, month, and day of the week. The minute is one number.
        </span>
      </label>
    </details>
  );
}

function Made({ alert }: { readonly alert: AlertView }): ReactNode {
  return (
    <div role="status" className="flex flex-col gap-2 text-[13.5px]">
      <p className="font-medium text-foreground">Alert made: {alert.name}</p>
      <p className="text-fg-2">
        {alert.scheduleInWords}. Dipper sends a message to {delivery(alert.channel)} when the check
        turns true.
      </p>
      <Link
        href={pathOf({ page: "alerts", alert: alert.id })}
        className="text-brand-strong hover:underline"
      >
        Open the alert
      </Link>
    </div>
  );
}
