// One batch is reviewed and applied together, whether opened from the card or a row.
import type { CalendarPreview, CalendarRequest, LoadList } from "@dipper/core/browser";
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
import { errorMessage } from "../../data/load.ts";
import type { HealthCommands } from "../../stack-api.ts";
import { Problem } from "../../states/problem.tsx";
import { type Choice, ScheduleForm } from "./schedule-form.tsx";
import { rowKey } from "./way-cells.tsx";

type Api = Pick<HealthCommands, "previewSchedules" | "applySchedules">;
type Loads = readonly LoadList["loads"][number][];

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
              audit: schedule.role?.endsWith("_audit") === true,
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
  readonly close: () => void;
}

function Review({ plan }: { readonly plan: CalendarPreview }): ReactNode {
  return (
    <div className="flex flex-col divide-y">
      {plan.changes.map((change) => (
        <section
          key={rowKey(change.load, change.schedule)}
          className="flex flex-col gap-2 py-3 text-sm wrap-anywhere"
        >
          <h3 className="font-semibold">{change.title}</h3>
          <p className="text-fg-2">Before: {change.before}</p>
          <p>After: {change.after}</p>
          {change.next.length ? (
            <div className="rounded-md bg-hover p-3">
              <p className="text-[13px] font-medium">Next runs · {change.zone}</p>
              <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-fg-2 tabular-nums">
                {change.next.map((instant) => (
                  <li key={instant}>{instant}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {change.warnings.map((note) => (
            <p key={note} className="text-[13px] text-warning">
              {note}
            </p>
          ))}
        </section>
      ))}
      <p className="pt-3 text-xs text-fg-2">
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
              <span className="text-xs text-fg-2">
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
    <div className="flex flex-col gap-2 text-sm">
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
        <p className="text-[13px] text-fg-2">{selected[0]?.when}</p>
      ) : null}
    </div>
  );
}

interface Pending {
  readonly request: CalendarRequest;
  readonly plan: CalendarPreview;
}

function useReview(api: Api, saved: () => void) {
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [pending, show] = useState<Pending>();
  const execute = async (task: () => Promise<void>) => {
    setProblem(undefined);
    setBusy(true);
    try {
      await task();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  const review = (request: CalendarRequest) => {
    void execute(async () => {
      show({ request, plan: await api.previewSchedules(request) });
    });
  };
  const apply = () => {
    if (pending) {
      void execute(async () => {
        await api.applySchedules(pending.request, pending.plan.version);
        saved();
      });
    }
  };
  return { problem, setProblem, busy, pending, show, review, apply };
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
      ) : null}
      {!selected.length ? (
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
      ) : null}
    </div>
  );
}

function Manager({ api, rows, loads, initial, saved, close }: ManagerProps): ReactNode {
  const [keys, select] = useState(initial ? [initial] : []);
  const selected = rows.filter((row) => keys.includes(row.key));
  const { problem, setProblem, busy, pending, show, review, apply } = useReview(api, saved);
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
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    show(undefined);
                    setProblem(undefined);
                  }}
                >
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
          <p role="status" className="text-sm text-fg-2">
            {pending ? "Verifying schedules…" : "Checking schedules…"}
          </p>
        ) : null}
        <Problem text={problem} className="text-sm text-bad" />
      </DialogContent>
    </Dialog>
  );
}

export function useScheduleManager(
  loads: Loads,
  changes: { readonly api: Api; readonly started: () => void } | undefined,
  say: (text: string) => void,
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
    open,
    button: (
      <Button
        variant="outline"
        size="sm"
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
          close={close}
        />
      ),
  };
}
