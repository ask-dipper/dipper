// One batch is reviewed and applied together, whether opened from the card or a row.
import {
  isAudit,
  type CalendarEdit,
  type CalendarPreview,
  type CalendarRequest,
  type OneLoad,
} from "@dipper/core/browser";
import { CalendarClockIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../../vendor/shadcn/dialog.tsx";
import { useAction } from "../../data/action.ts";
import type { HealthCommands } from "../../stack-api.ts";
import { Problem } from "../../states/problem.tsx";
import { type Choice, ScheduleForm } from "./schedule-form.tsx";
import { rowKey } from "./way-cells.tsx";

type Api = Pick<HealthCommands, "previewSchedules" | "applySchedules">;
type Loads = readonly OneLoad[];

function eligible(loads: Loads): Choice[] {
  return loads.flatMap((load) =>
    load.schedules.flatMap((schedule) =>
      schedule.calendar && schedule.switchable !== false
        ? [
            {
              key: rowKey(load.name, schedule.name),
              title: `${load.title} · ${schedule.title}`,
              load: load.name,
              location: load.location,
              schedule: schedule.name,
              audit: isAudit(schedule),
              timing: schedule.calendar,
              on: schedule.on,
              when: schedule.when,
            },
          ]
        : [],
    ),
  );
}

interface ManagerProps {
  readonly rows: Choice[];
  readonly loads: Loads;
  readonly api: Api;
  readonly initial: string;
  readonly saved: () => void;
  readonly saveBatch: SaveBatch;
  readonly close: () => void;
}

function Review({ plan }: { readonly plan: CalendarPreview }): ReactNode {
  return (
    <div className="flex flex-col divide-y">
      {plan.changes.map((change) => (
        <section
          key={rowKey(change.load, change.schedule)}
          className="flex flex-col gap-2 py-3 text-body wrap-anywhere"
        >
          <h3 className="font-semibold">{change.title}</h3>
          <p className="text-fg-2">Before: {change.before}</p>
          <p>After: {change.after}</p>
          {change.next.length ? (
            <div className="rounded-md bg-hover p-3">
              <p className="text-label font-medium">Next runs · {change.zone}</p>
              <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-label text-fg-2 tabular-nums">
                {change.next.map((instant) => (
                  <li key={instant}>{instant}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {change.warnings.map((note) => (
            <p key={note} className="text-label text-warning">
              {note}
            </p>
          ))}
        </section>
      ))}
      <p className="pt-3 text-caption text-fg-2">
        Custom windows skip missing times and use the later occurrence of a repeated time. A daily
        or weekly preset can run at the end of a clock gap. Hourly and more frequent presets keep
        their interval through clock changes.
      </p>
    </div>
  );
}

interface Selection {
  readonly rows: Choice[];
  readonly selected: Choice[];
  readonly select: (keys: string[]) => void;
}
function Checklist({ rows, selected, select }: Selection): ReactNode {
  const keys = selected.map((row) => row.key);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex gap-2">
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            select(rows.map((row) => row.key));
          }}
        >
          Select all
        </Button>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            select([]);
          }}
        >
          Clear
        </Button>
      </div>
      <div className="max-h-44 overflow-y-auto">
        {rows.map((row) => (
          <label
            key={row.key}
            className="flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-hover"
          >
            <input
              type="checkbox"
              className="mt-1"
              checked={keys.includes(row.key)}
              onChange={(event) => {
                select(
                  event.target.checked ? [...keys, row.key] : keys.filter((key) => key !== row.key),
                );
              }}
            />
            <span className="flex min-w-0 flex-col gap-0.5 wrap-anywhere">
              {row.title}
              <span className="text-caption text-fg-2">
                {row.on ? "" : "Off · "}
                {row.when}
              </span>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}

function Picker({ rows, selected, select }: Selection): ReactNode {
  const [open, setOpen] = useState(!selected.length);
  const summary =
    selected.length === 1 ? selected[0]?.title : `${String(selected.length)} schedules selected`;
  return (
    <div className="flex flex-col gap-2 text-body">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium">{summary}</p>
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            setOpen(!open);
          }}
          aria-expanded={open}
        >
          {open ? "Done" : "Change"}
        </Button>
      </div>
      {open ? (
        <Checklist rows={rows} selected={selected} select={select} />
      ) : selected.length === 1 ? (
        <p className="text-label text-fg-2">{selected[0]?.when}</p>
      ) : null}
    </div>
  );
}

interface Pending {
  readonly request: CalendarRequest;
  readonly plan: CalendarPreview;
}

/** Whether an edit holds back a start: a skip, a pause, or timing with no start left. */
const holdsBack = (edit: CalendarEdit): boolean =>
  "skipNext" in edit ||
  "pauseUntil" in edit ||
  ("calendar" in edit && edit.calendar.rules?.every(({ enabled }) => enabled === false) === true);

/**
 * Whether the dialog waits for Dagster. A person who holds back a start relies on it not running,
 * and it still can until Dagster has the change. An undo may bring such a hold back.
 */
const mustWait = (request: CalendarRequest): boolean =>
  "undo" in request || request.changes.some(holdsBack);

/** Shows a reviewed batch on its rows while it is saved, after the dialog closes. */
export type SaveBatch = (plan: CalendarPreview, save: () => Promise<void>) => void;

function useReview({ api, saved, saveBatch, close }: ManagerProps) {
  const { problem, busy, run, clear } = useAction({ again: true });
  const [pending, show] = useState<Pending>();
  const review = (request: CalendarRequest) => {
    run(async () => {
      show({ request, plan: await api.previewSchedules(request) });
    });
  };
  const apply = () => {
    if (pending === undefined) {
      return;
    }
    const { request, plan } = pending;
    const save = async () => {
      await api.applySchedules(request, plan.version);
    };
    if (mustWait(request)) {
      run(async () => {
        await save();
        saved();
      });
    } else {
      close();
      saveBatch(plan, save);
    }
  };
  const back = () => {
    show(undefined);
    clear();
  };
  return { problem, busy, pending, back, review, apply };
}

function Editor({
  rows,
  selected,
  select,
  loads,
  review,
  close,
}: Selection & {
  readonly loads: Loads;
  readonly review: (input: CalendarRequest) => void;
  readonly close: () => void;
}): ReactNode {
  return (
    <div className="flex flex-col gap-4">
      <Picker rows={rows} selected={selected} select={select} />
      {selected.length ? (
        <ScheduleForm
          key={selected[0]?.key}
          selected={selected}
          loads={loads}
          review={review}
          close={close}
        />
      ) : (
        <div className="flex justify-between gap-2 border-t pt-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              review({ undo: "latest" });
            }}
          >
            Undo last change
          </Button>
          <Button variant="outline" size="sm" onClick={close}>
            Cancel
          </Button>
        </div>
      )}
    </div>
  );
}

function Manager(props: ManagerProps): ReactNode {
  const { rows, loads, initial, close } = props;
  const [keys, select] = useState(initial ? [initial] : []);
  const selected = rows.filter((row) => keys.includes(row.key));
  const { problem, busy, pending, back, review, apply } = useReview(props);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          close();
        }
      }}
    >
      <DialogContent className="max-h-[90dvh] gap-4 overflow-y-auto rounded-card shadow-pop sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle>Manage schedules</DialogTitle>
          <DialogDescription>
            {pending
              ? "Check each change before applying it."
              : "Change one schedule or review several together."}
          </DialogDescription>
        </DialogHeader>
        <fieldset disabled={busy} className="min-w-0">
          <div hidden={pending !== undefined}>
            <Editor {...{ rows, selected, select, loads, review, close }} />
          </div>
          {pending ? (
            <>
              <Review plan={pending.plan} />
              <div className="mt-4 flex justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={back}>
                  Back
                </Button>
                <Button size="sm" onClick={apply}>
                  Apply changes
                </Button>
              </div>
            </>
          ) : null}
        </fieldset>
        {busy ? (
          <p role="status" className="text-body text-fg-2">
            {pending ? "Verifying schedules…" : "Checking schedules…"}
          </p>
        ) : null}
        <Problem text={problem} className="text-body text-bad" />
      </DialogContent>
    </Dialog>
  );
}

export function useScheduleManager(
  loads: Loads,
  changes: { readonly api: Api; readonly started: () => void } | undefined,
  say: (text: string) => void,
  /** Whether Dagster is still checking an earlier change, and how to save one behind the page. */
  { checking, saveBatch }: { readonly checking: boolean; readonly saveBatch: SaveBatch },
): {
  readonly button?: ReactNode;
  readonly dialog?: ReactNode;
  readonly open?: (key: string) => void;
} {
  const [key, open] = useState<string>();
  const rows = eligible(loads);
  if (changes === undefined || !rows.length) {
    return {};
  }
  const close = () => {
    open(undefined);
  };
  const saved = () => {
    say("Schedule changes verified.");
    close();
    changes.started();
  };
  return {
    ...(checking ? {} : { open }),
    button: (
      <Button
        variant="outline"
        size="sm"
        disabled={checking}
        onClick={() => {
          open("");
        }}
      >
        <CalendarClockIcon aria-hidden />
        Manage schedules
      </Button>
    ),
    dialog:
      key === undefined ? null : (
        <Manager
          rows={rows}
          loads={loads}
          api={changes.api}
          initial={key}
          saved={saved}
          saveBatch={saveBatch}
          close={close}
        />
      ),
  };
}
