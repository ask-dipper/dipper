// A task on a schedule. To the kernel it is one run that sleeps, starts another run, and sleeps again.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { Refused, type Child, type Start, type Task } from "../kernel/types.ts";
import { nextWeekly } from "../time.ts";

export const Routine = Type.Object(
  {
    title: Type.String(),
    weekly: Type.Object({
      weekday: Type.Optional(Type.Integer({ minimum: 0, maximum: 6 })),
      hour: Type.Integer({ minimum: 0, maximum: 23 }),
      minute: Type.Integer({ minimum: 0, maximum: 59 }),
      timezone: Type.String(),
    }),
    /** A saved workflow. It is given `at`, the time this run was for, even when it starts late. */
    workflow: Type.String(),
    input: Type.Record(Type.String(), Type.Unknown()),
  },
  { additionalProperties: false },
);
export type Routine = Static<typeof Routine>;

const Input = Type.Object({ name: Type.String() });
const Memo = Type.Object({ next: Type.String(), told: Type.Array(Type.String()) });
/** How many missed times are still worth doing once the machine is back. */
const MISSED = 4;

const open = ({ state }: Child): boolean => state === "ready" || state === "running" || state === "waiting";
const bad = ({ state }: Child): boolean => state === "failed" || state === "unknown" || state === "stopped";

export const routine: Task = {
  name: "routine.run",
  about: "Keeps a saved routine going",
  input: Input,
  output: Type.Unknown(),
  changes: false,
  async run({ name }: Static<typeof Input>, call) {
    const saved = await call.thing("routine", name);
    if (saved === undefined || !Value.Check(Routine, saved.body)) {
      throw new Refused(`There is no published routine called ${name}.`);
    }
    const { title, weekly, workflow, input } = saved.body;
    const memo = Value.Check(Memo, call.memo) ? call.memo : { next: nextWeekly(call.now, weekly).toISOString(), told: [] };
    const times = call.runs.filter(({ step }) => step.startsWith("at "));
    const tell = times.filter((run) => bad(run) && !memo.told.includes(run.id));
    const start: Start[] = tell.map(({ step, id, error }) => ({
      step: `tell ${id}`,
      task: "message.send",
      input: { title: `${title} didn't finish`, body: `The run for ${step.slice(3, 13)} stopped. ${error ?? ""}\nRun ${id}` },
    }));
    const told = [...memo.told, ...tell.map(({ id }) => id)];

    let next = new Date(memo.next);
    // An edit to the schedule takes effect from the next time on.
    if (next > call.now) {
      next = nextWeekly(call.now, weekly);
    }
    const missed: Date[] = [];
    for (let at = next; at <= call.now; at = nextWeekly(at, weekly)) {
      missed.push(at);
    }
    const [due] = missed.slice(-MISSED);
    // One at a time and in order, so a question left open holds up the next week and never doubles it.
    if (due !== undefined && !times.some(open)) {
      start.push({
        step: `at ${due.toISOString()}`,
        task: "workflow.run",
        input: { name: workflow, input: { ...input, at: due.toISOString() } },
      });
      next = nextWeekly(due, weekly);
      const dropped = missed.length - MISSED;
      if (dropped > 0) {
        const body = `Dipper was off for a long time. The oldest ${String(dropped)} of the ${String(missed.length)} missed runs won't be done.`;
        start.push({ step: `dropped ${due.toISOString()}`, task: "message.send", input: { title: `${title} missed some runs`, body } });
      }
    }
    const until = next <= call.now ? {} : { until: next };
    return { wait: { runs: true, ...until }, start, memo: { next: next.toISOString(), told } };
  },
};
