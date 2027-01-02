// The alert form (concept/alerts.md#the-check): a preset check on one of a component's measures,
// a schedule, and a preview on current data before the alert is made.
import {
  checkValues,
  COMPARISONS,
  pathOf,
  presetName,
  type CheckReads,
  type CheckStart,
  type Comparison,
  type Finding,
  type Preset,
  type RoutineView,
} from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Problem } from "../../states/problem.tsx";
import type { AlertStartCommands } from "../../stack-api.ts";
import { useAction } from "../../data/action.ts";
import { Choice } from "../../inputs/fields.tsx";
import { Link } from "../../navigation/location.tsx";
import { Delivery, delivery, type Channel } from "./delivery.tsx";
import { DEFAULT_TIMING, plainOf, ScheduleChoices, type Timing } from "./schedule.tsx";
import { isPercent, readThreshold, type Checkable } from "./threshold.ts";
import { CustomChat } from "../custom-chat.tsx";
import { useWording } from "../../wording/level.tsx";
import { COMPONENTS } from "../../wording/components.ts";

type FormApi = Pick<AlertStartCommands, "previewCheck" | "createAlert">;

interface AlertFormProps {
  readonly api: FormApi;
  readonly start: CheckStart;
  /** The app the alert comes from, which its page and messages link back to. */
  readonly app: string;
  readonly dataset: string;
  /** The measures the card shows, in its order. The form starts on the first a check can watch. */
  readonly shows?: readonly string[] | undefined;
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

const measureIn = ({ measures }: CheckStart, measure: string): Checkable =>
  measures.find(({ name }) => name === measure) ?? { name: measure, title: measure };

/** What the card shows first, or the dataset's first where the card doesn't say, as custom code. */
const firstMeasure = ({ measures }: CheckStart, shows: readonly string[]): string =>
  shows.find((shown) => measures.some(({ name }) => name === shown)) ?? measures[0]?.name ?? "";

/** The preset the person chose, once its threshold is a number, and what it is called until then. */
function presetOf({ measure, comparison, ...draft }: Draft, start: CheckStart) {
  const checked = measureIn(start, measure);
  const { value, problem } = readThreshold(draft.threshold, checked);
  const { title, format } = checked;
  if (value === undefined) {
    return { problem, name: `${title} ${COMPARISONS[comparison].words}` };
  }
  const preset = { measure, comparison, threshold: value };
  return { preset, name: presetName(preset, title, format) };
}

/** What the check would do now, such as "This would send now: value 60,112, threshold 50,000." */
function previewWords({ triggered, row, columns }: Finding): string {
  const values = checkValues(row, columns).map(([name, text]) => `${name} ${text}`);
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
  change,
  emailOff,
}: PartProps & { readonly emailOff: string | undefined }) {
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
        emailOff={emailOff}
        onChange={(channel) => {
          change({ channel });
        }}
      />
    </>
  );
}

/** What the check reads: the query, or the copied data, that the form was started with. */
const readsOf = ({ query, data }: CheckStart): CheckReads =>
  data === undefined ? { query } : { data };

/** The form's draft, and what its buttons do with it. */
function useAlertDraft({ api, start, app, shows = [] }: AlertFormProps) {
  const [draft, setDraft] = useState<Draft>(() => ({
    ...FIRST,
    ...(start.emailOff === undefined ? {} : { channel: "inbox" }),
    measure: firstMeasure(start, shows),
  }));
  // A half-typed number isn't wrong yet, so its problem waits until the person moves on.
  const [checked, setChecked] = useState(false);
  // Shown only beside the draft it was asked for, as the draft can change before the answer.
  const [preview, setPreview] = useState<{ readonly of: Draft; readonly words: string }>();
  const [made, setMade] = useState<MadeProps>();
  const { problem, busy, run } = useAction({ again: true });
  const { preset, name, problem: unread } = presetOf(draft, start);
  /** Does it with the preset, or shows why there is none yet. */
  const withPreset = (act: (chosen: Preset) => Promise<void>) => {
    setChecked(true);
    if (preset !== undefined && !busy) {
      run(async () => act(preset));
    }
  };
  return {
    ...{ draft, made, problem, busy },
    preview: preview?.of === draft ? preview.words : undefined,
    name: draft.name ?? name,
    unread: checked ? unread : undefined,
    onLeave: () => {
      setChecked(true);
    },
    change: (changes: Partial<Draft>) => {
      setDraft({ ...draft, ...changes });
      if (changes.threshold !== undefined) {
        setChecked(false);
      }
    },
    make: () => {
      withPreset(async (chosen) => {
        const note = draft.note.trim();
        const check = { ...readsOf(start), preset: chosen, channel: draft.channel, app };
        const alert = await api.createAlert({
          name: draft.name ?? name,
          schedule: plainOf(draft.timing),
          check: note === "" ? check : { ...check, note },
        });
        setMade({ alert, channel: draft.channel });
      });
    },
    check: () => {
      withPreset(async (chosen) => {
        const found = await api.previewCheck(readsOf(start), chosen);
        setPreview({ of: draft, words: previewWords(found) });
      });
    },
  };
}

export function AlertForm(props: AlertFormProps): ReactNode {
  const { start, app, dataset, onClose } = props;
  const say = useWording(COMPONENTS);
  const { draft, name, made, busy, change, unread, onLeave, make, check, preview, problem } =
    useAlertDraft(props);
  if (made !== undefined) {
    return <Made {...made} />;
  }
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        make();
      }}
    >
      <Condition {...{ draft, start, change, onLeave }} problem={unread} />
      <CustomChat
        variant="outline"
        draft={say("customAlert", { measure: draft.measure, dataset, app })}
        onClose={onClose}
        disabled={busy}
      />
      <WhenAndWhere {...{ draft, change }} emailOff={start.emailOff} />
      <Words draft={draft} name={name} change={change} />
      <Footer
        preview={preview}
        problem={problem}
        disabled={busy || draft.threshold.trim() === ""}
        onPreview={check}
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
function Condition({
  draft,
  start,
  change,
  problem,
  onLeave,
}: PartProps & {
  readonly start: CheckStart;
  /** Why the threshold can't be read. */
  readonly problem: string | undefined;
  readonly onLeave: () => void;
}) {
  const say = useWording(COMPONENTS);
  const percent = isPercent(measureIn(start, draft.measure).format);
  return (
    <div className={LABEL}>
      Tell me when
      <div className="flex flex-wrap items-center gap-2">
        {start.measures.length > 1 ? (
          <Choice
            label={say("measure")}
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
          aria-label={percent ? "Threshold, in percent" : "Threshold"}
          aria-invalid={problem !== undefined}
          inputMode="decimal"
          placeholder={percent ? "2" : "50,000"}
          value={draft.threshold}
          onChange={(event) => {
            change({ threshold: event.target.value });
          }}
          onBlur={onLeave}
        />
        {percent ? (
          <span aria-hidden="true" className="font-normal text-fg-2">
            %
          </span>
        ) : null}
      </div>
      <Problem text={problem} className="font-normal" />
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

interface MadeProps {
  readonly alert: RoutineView;
  /** Where the alert was made to send, whatever the form was changed to while it was made. */
  readonly channel: Channel;
}

function Made({ alert, channel }: MadeProps): ReactNode {
  return (
    <div role="status" className="flex flex-col gap-2 text-body">
      <p className="font-medium text-foreground">Alert made: {alert.name}</p>
      <p className="text-fg-2">
        {alert.scheduleInWords}. Dipper sends a message to {delivery(channel)} when the check turns
        true.
      </p>
      <Link
        href={pathOf({ page: "routines", routine: alert.id })}
        className="text-brand-strong hover:underline"
      >
        Open the alert
      </Link>
    </div>
  );
}
