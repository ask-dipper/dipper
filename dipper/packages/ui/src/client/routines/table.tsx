// The table of routines, on the Routines page and in Settings' All routines (concept/routines.md):
// each one's state, its schedule in words, how it last went, and when it next runs. The person
// pauses, turns back on, and removes routines here.
import { hasRunOnce, pathOf, type RoutineRun, type RoutineView } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { TableCell, TableRow } from "../../vendor/shadcn/table.tsx";
import type { Api } from "../api.ts";
import type { Clock } from "../data/clock.ts";
import { errorMessage, type Change } from "../data/load.ts";
import { Link } from "../navigation/router.tsx";
import { useSaves } from "../data/ahead.ts";
import { ConfirmRemove } from "../components/confirm-remove.tsx";
import { When } from "../components/as-of-time.tsx";
import { ActionTable } from "../components/action-table.tsx";

export type RoutineTableApi = Pick<
  Api,
  | "listRoutines"
  | "listAllRoutines"
  | "pauseRoutine"
  | "resumeRoutine"
  | "removeRoutine"
  | "calendar"
>;

const STATES: Readonly<Record<RoutineView["state"], string>> = {
  active: "Active",
  paused: "Paused",
  completed: "Completed",
};

export const OUTCOMES: Readonly<Record<RoutineRun["outcome"], string>> = {
  ran: "Ran",
  quiet: "Nothing new",
  waiting: "Waiting for you",
  skipped: "Skipped",
  failed: "Failed",
};

/** What a routine does, in a few words, or undefined where only its owner may know. */
export function kindOf({ check, prompt, skill, task }: RoutineView): string | undefined {
  if (prompt === undefined) {
    return undefined;
  }
  const work = task
    ? "Runs a task"
    : typeof (prompt ?? skill) === "string"
      ? "Runs in a chat"
      : undefined;
  if (!check) {
    return work;
  }
  return work === undefined ? "Alert" : `${work} when its check turns true`;
}

/** A routine's state, with why Dipper paused it, or why its AI work waits. */
export function StateOf({ routine }: { readonly routine: RoutineView }): ReactNode {
  const why = routine.pausedReason ?? routine.waiting;
  return (
    <span className="flex flex-col gap-0.5">
      <span className={routine.state === "active" ? "font-medium" : "font-medium text-fg-3"}>
        {routine.waiting === undefined ? STATES[routine.state] : "Waiting for chat"}
      </span>
      {why === undefined ? null : (
        <span className="max-w-[320px] whitespace-normal text-caption text-fg-3">{why}</span>
      )}
    </span>
  );
}

interface RoutineTableProps {
  readonly api: RoutineTableApi;
  readonly routines: RoutineView[];
  /** Changes the routines, as the person changes them here. */
  readonly change: Change<RoutineView[]>;
  readonly clock: Clock;
  /** True in All routines, where each row names its owner and nothing is turned back on. */
  readonly everyone?: boolean;
  readonly empty: string;
}

/** The routines as the person's changes leave them, and what runs each change. */
function useRoutineChanges(routines: RoutineView[], change: Change<RoutineView[]>) {
  const [problem, setProblem] = useState<string>();
  const { shown, send } = useSaves(routines, change);
  const act = async (run: () => Promise<void>) => {
    setProblem(undefined);
    try {
      await run();
    } catch (error) {
      setProblem(errorMessage(error));
    }
  };
  /** Shows the routine paused or turned on at once, then as the command left it. */
  const turn = (id: string, state: "active" | "paused", run: () => Promise<RoutineView>) => {
    void act(async () =>
      send(
        (all) =>
          all.map((routine) =>
            routine.id === id ? { ...routine, state, pausedReason: null } : routine,
          ),
        async () => {
          const now = await run();
          change((all) => all.map((routine) => (routine.id === id ? now : routine)));
        },
      ),
    );
  };
  return { shown, problem, act, turn };
}

export function RoutineTable({
  api,
  routines,
  change,
  clock,
  everyone = false,
  empty,
}: RoutineTableProps): ReactNode {
  const { shown, problem, act, turn } = useRoutineChanges(routines, change);
  const headings = [
    "Routine",
    ...(everyone ? ["Owner"] : []),
    "State",
    "Schedule",
    "Last run",
    "Next run",
  ];
  return (
    <ActionTable
      headings={headings}
      problem={problem}
      empty={shown.length === 0 ? empty : undefined}
    >
      {shown.map((routine) => (
        <RoutineRow
          key={routine.id}
          routine={routine}
          clock={clock}
          everyone={everyone}
          pause={() => {
            turn(routine.id, "paused", async () => api.pauseRoutine(routine.id));
          }}
          resume={() => {
            turn(routine.id, "active", async () => api.resumeRoutine(routine.id));
          }}
          remove={async () =>
            act(async () => {
              await api.removeRoutine(routine.id);
              change((all) => all.filter(({ id }) => id !== routine.id));
            })
          }
        />
      ))}
    </ActionTable>
  );
}

interface RoutineRowProps {
  readonly routine: RoutineView;
  readonly clock: Clock;
  readonly everyone: boolean;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly remove: () => Promise<void>;
}

function RoutineRow({
  routine,
  clock,
  everyone,
  pause,
  resume,
  remove,
}: RoutineRowProps): ReactNode {
  const kind = kindOf(routine);
  return (
    <TableRow>
      <TableCell className="font-medium">
        <Link
          href={pathOf({ page: "routines", routine: routine.id })}
          className="text-foreground hover:underline"
        >
          {routine.name}
        </Link>
        {kind === undefined ? null : (
          <span className="block text-caption font-normal text-fg-3">{kind}</span>
        )}
      </TableCell>
      {everyone ? <TableCell>{routine.owner}</TableCell> : null}
      <TableCell>
        <StateOf routine={routine} />
      </TableCell>
      <TableCell>{routine.scheduleInWords}</TableCell>
      <TableCell>
        {routine.lastRun === null ? (
          <span className="text-fg-3">Not yet</span>
        ) : (
          <>
            {OUTCOMES[routine.lastRun.outcome]}, <When at={routine.lastRun.at} clock={clock} />
          </>
        )}
      </TableCell>
      <TableCell>
        {routine.nextRunAt === null ? (
          <span className="text-fg-3">–</span>
        ) : (
          <When at={routine.nextRunAt} clock={clock} />
        )}
      </TableCell>
      <TableCell className="text-right">
        <RowActions
          routine={routine}
          everyone={everyone}
          pause={pause}
          resume={resume}
          remove={remove}
        />
      </TableCell>
    </TableRow>
  );
}

/** Pause or turn back on, and Remove, which asks first. */
function RowActions({
  routine,
  everyone,
  pause,
  resume,
  remove,
}: Omit<RoutineRowProps, "clock">): ReactNode {
  const active = routine.state === "active";
  // An admin pauses and removes anyone's routine, and only its owner turns one back on.
  const toggle = active
    ? { label: "Pause", act: pause }
    : everyone || hasRunOnce(routine)
      ? undefined
      : { label: "Turn on", act: resume };
  return (
    <ConfirmRemove
      name={routine.name}
      variant="ghost"
      onConfirm={remove}
      beside={
        toggle === undefined ? null : (
          <Button
            size="sm"
            variant="outline"
            aria-label={`${toggle.label} ${routine.name}`}
            onClick={toggle.act}
          >
            {toggle.label}
          </Button>
        )
      }
    />
  );
}
