// The alert form (concept/alerts.md#the-check): a preset check on one of a component's measures,
// a schedule, and a preview on current data before the alert is made.
import {
  checkValues,
  COMPARISONS,
  pathOf,
  presetName,
  type AlertStart,
  type AlertView,
  type CheckResult,
  type Comparison,
} from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Problem } from "../../states/problem.tsx";
import type { AlertCommands } from "../../stack-api.ts";
import { useAction } from "../../data/action.ts";
import { Choice } from "../../inputs/fields.tsx";
import { Link } from "../../navigation/location.tsx";
import { Delivery, delivery, type Channel } from "./delivery.tsx";
import { DEFAULT_TIMING, plainOf, ScheduleChoices, type Timing } from "./schedule.tsx";
import { usePageChat } from "../../page-chat.ts";

type FormApi = Pick<AlertCommands, "previewAlert" | "createAlert">;

interface AlertFormProps {
  readonly api: FormApi;
  readonly start: AlertStart;
  /** The app the alert comes from, which its page and messages link back to. */
  readonly app: string;
  readonly dataset: string;
  readonly onClose: () => void;
}

const LABEL = "flex flex-col gap-1.5 text-label font-medium";

const COMPARISON_OPTIONS = Object.entries(COMPARISONS).map(([value, { words }]) => ({
  value,
  label: words,
}));

const comparisonOf = (value: string): Comparison =>
  value === "below" || value === "reaches" ? value : "above";

interface Draft {
  readonly channel: Channel;
  readonly measure: string;
  readonly comparison: Comparison;
  readonly threshold: string;
  readonly timing: Timing;
  readonly name?: string | undefined;
  readonly note: string;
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

function WhenAndWhere({ draft, change }: PartProps) {
  return (
    <>
      <div className={LABEL}>
        Check it
        <ScheduleChoices
          timing={draft.timing}
          onChange={(timing) => {
            change({ timing });
          }}
        />
        <span className="text-caption font-normal text-fg-3">
          Times use your workspace’s time zone.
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

export function AlertForm({ api, start, app, dataset, onClose }: AlertFormProps): ReactNode {
  const [draft, setDraft] = useState<Draft>({ ...FIRST, measure: start.measures[0]?.name ?? "" });
  const [preview, setPreview] = useState<string>();
  const [made, setMade] = useState<AlertView>();
  const { problem, busy, run } = useAction({ again: true });
  const change = (changes: Partial<Draft>) => {
    setDraft({ ...draft, ...changes });
    setPreview(undefined);
  };
  const { ready, preset, name } = presetOf(draft, start);
  const make = async () => {
    const note = draft.note.trim();
    const alert = {
      name: draft.name ?? name,
      channel: draft.channel,
      query: start.query,
      preset,
      schedule: plainOf(draft.timing),
      app,
    };
    setMade(await api.createAlert(note === "" ? alert : { ...alert, note }));
  };
  const check = async () => {
    setPreview(previewWords(await api.previewAlert(start.query, preset)));
  };
  if (made !== undefined) {
    return <Made alert={made} />;
  }
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !busy) {
          run(make);
        }
      }}
    >
      <Condition draft={draft} start={start} change={change} />
      <WhenAndWhere {...{ draft, change }} />
      <Words draft={draft} name={draft.name ?? name} change={change} />
      <CustomAlert
        app={app}
        dataset={dataset}
        measure={draft.measure}
        onClose={onClose}
        busy={busy}
      />
      <Footer
        preview={preview}
        problem={problem}
        disabled={busy || !ready}
        onPreview={() => {
          run(check);
        }}
      />
    </form>
  );
}

function CustomAlert({
  app,
  dataset,
  measure,
  onClose,
  busy,
}: Pick<AlertFormProps, "app" | "dataset" | "onClose"> & {
  readonly measure: string;
  readonly busy: boolean;
}): ReactNode {
  const chat = usePageChat();
  if (chat === undefined) {
    return null;
  }
  return (
    <p className="text-label text-fg-2">
      Need a different condition or schedule?{" "}
      <button
        type="button"
        className="font-medium text-brand-strong hover:underline"
        disabled={busy}
        onClick={() => {
          onClose();
          chat.ask({
            text: `Help me set a custom alert for ${measure} in the ${dataset} dataset on ${app}. Use the current filters and ask me about the condition and schedule before creating it.`,
          });
        }}
      >
        Ask Dipper
      </button>
    </p>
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
      {preview === undefined ? null : <p className="text-label text-fg-2">{preview}</p>}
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
              change({ measure });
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
            change({ comparison: comparisonOf(value) });
          }}
        />
        <Input
          className="h-8 w-32"
          aria-label="Threshold"
          inputMode="decimal"
          placeholder="50000"
          value={draft.threshold}
          onChange={(event) => {
            change({ threshold: event.target.value });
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

function Made({ alert }: { readonly alert: AlertView }): ReactNode {
  return (
    <div role="status" className="flex flex-col gap-2 text-body">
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
