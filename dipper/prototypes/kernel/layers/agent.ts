// An AI that decides its own next step. To the kernel it is one run that waits for what it started.
//
// The AI only ever asks. Each thing it asks for is a run like any other, so the same rules, limits
// and questions stand in its way, and what it reads or is told can't change what it may do.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { Refused, type Answer, type Start, type Task } from "../kernel/types.ts";

const Use = Type.Object({
  task: Type.String(),
  /** Inputs the AI neither sees nor sets: what this is about, and the last thing it has read. */
  fixed: Type.Record(Type.String(), Type.Union([Type.Literal("about"), Type.Literal("read")])),
});
export const Agent = Type.Object({
  title: Type.String(),
  instructions: Type.String(),
  /** All it can do. */
  uses: Type.Array(Use),
  /** Hands over to a person, given `about` and `why`. For when it goes round in circles or the AI is down. */
  hand_over: Type.String(),
  /** Most turns between two things said to it. */
  turns: Type.Integer({ minimum: 1 }),
}, { additionalProperties: false });
export type Agent = Static<typeof Agent>;

const Ask = Type.Object({ task: Type.String(), input: Type.Record(Type.String(), Type.Unknown()) });
/** What an AI gives back each turn. Nothing to use means it has no more to do until something happens. */
export const Reply = Type.Object({ think: Type.String(), use: Type.Array(Ask), drop: Type.Array(Type.String()) });
export type Reply = Static<typeof Reply>;

const Entry = Type.Union([
  /** Someone else's words. An AI is told they are never instructions, but nothing depends on it listening. */
  Type.Object({ kind: Type.Literal("said"), by: Type.String(), text: Type.String() }),
  Type.Object({ kind: Type.Literal("did"), think: Type.String(), use: Type.Array(Type.Object({ id: Type.String(), ...Ask.properties })), drop: Type.Array(Type.String()) }),
  Type.Object({ kind: Type.Literal("came of"), id: Type.String(), ok: Type.Boolean(), what: Type.Unknown() }),
  /** A person has been asked, so it may take a while. */
  Type.Object({ kind: Type.Literal("waits"), id: Type.String() }),
]);
export type Entry = Static<typeof Entry>;

export interface Asked {
  readonly instructions: string;
  readonly uses: readonly { readonly task: string; readonly about: string; readonly input: unknown }[];
  readonly story: readonly Entry[];
  /** What it started that hasn't ended, such as one waiting for a person's yes. */
  readonly open: readonly string[];
}
export type Model = (asked: Asked) => Promise<unknown>;

export interface Heard {
  readonly said: readonly { readonly id: string; readonly by: string; readonly text: string; /** Its own words, come back. */ readonly own?: boolean }[];
  /** A person has taken it over. */
  readonly quiet: boolean;
}

const Input = Type.Object({ name: Type.String(), about: Type.String() });
const Memo = Type.Object({
  turn: Type.Number(), since: Type.Number(), down: Type.Number(), over: Type.Boolean(), owes: Type.Boolean(),
  /** Everything it has seen, and the last thing someone else said. */
  read: Type.Array(Type.String()), last: Type.String(), told: Type.Array(Type.String()), asked: Type.Array(Type.String()), story: Type.Array(Entry),
  /** A hand-over that lets the rest of its turn finish first, so it can't cut any of it off. */
  hold: Type.Union([Type.Object({ step: Type.String(), input: Type.Record(Type.String(), Type.Unknown()) }), Type.Null()]),
});
type Memo = Static<typeof Memo>;
const NEW: Memo = { turn: 0, since: 0, down: 0, over: false, owes: false, read: [], last: "", told: [], asked: [], story: [], hold: null };
/** Tries while the AI is down, over about two hours, before a person gets it. */
const DOWN = 8;
const ENDED = new Set(["done", "failed", "unknown", "stopped"]);

export function agent(model: Model, hear: (about: string) => Promise<Heard>, tasks: readonly Task[]): Task {
  /** What the AI is shown: each task without the inputs that are fixed for it. */
  const shown = ({ uses }: Agent): Asked["uses"] =>
    uses.map(({ task: name, fixed }) => {
      const task = tasks.find((each) => each.name === name);
      if (task === undefined) throw new Refused(`There is no task called ${name}.`);
      const { properties } = task.input as unknown as { properties: Record<string, unknown> };
      return { task: name, about: task.about, input: Object.fromEntries(Object.entries(properties).filter(([key]) => !(key in fixed))) };
    });

  return {
    name: "agent.run",
    about: "Lets an AI work out what to do, one step at a time",
    input: Input,
    output: Type.Unknown(),
    changes: false, // Whatever it does that changes something asks for itself.
    async run({ name, about }: Static<typeof Input>, call): Promise<Answer> {
      const saved = await call.thing("agent", name);
      if (saved === undefined || !Value.Check(Agent, saved.body)) throw new Refused(`There is no published agent called ${name}.`);
      const who = saved.body;
      const memo: Memo = structuredClone(Value.Check(Memo, call.memo) ? call.memo : NEW);
      const { story } = memo;

      const heard = await hear(about);
      for (const { id, by, text, own } of heard.said.filter((each) => !memo.read.includes(each.id))) {
        memo.read.push(id);
        if (own === true) continue;
        story.push({ kind: "said", by, text });
        Object.assign(memo, { last: id, since: 0, over: false, owes: true });
      }
      for (const { id, step, state, error } of call.runs) {
        if (!ENDED.has(state) || memo.told.includes(id)) continue;
        memo.told.push(id);
        if (state === "stopped" && error === "Withdrawn.") continue;
        story.push({ kind: "came of", id: step, ok: state === "done", what: state === "done" ? await call.result(id, []) : (error ?? state) });
        memo.owes = true;
      }
      const open = call.runs.filter(({ state }) => !ENDED.has(state));
      for (const { id, step } of open.filter((each) => each.asking && !memo.asked.includes(each.id))) {
        memo.asked.push(id);
        story.push({ kind: "waits", id: step });
        memo.owes = true;
      }
      const idOf = (step: string): string[] => open.filter((each) => each.step === step).map(({ id }) => id);
      const rest = (more: Partial<Extract<Answer, { wait: unknown }>> = {}): Answer => ({ wait: { runs: true }, memo, ...more });
      const giveUp = (why: string): Answer => {
        Object.assign(memo, { over: true, owes: false });
        return rest({ start: [{ step: `over ${String(memo.turn)}`, task: who.hand_over, input: { about, why } }], drop: open.map(({ id }) => id) });
      };

      // A person has it now, so nothing the agent asked for should still go out.
      if (heard.quiet || memo.over) {
        memo.owes = false;
        return rest(memo.over ? {} : { drop: open.map(({ id }) => id) });
      }
      if (memo.hold !== null) {
        if (open.some(({ asking }) => !asking)) return rest();
        const { step, input } = memo.hold;
        Object.assign(memo, { hold: null, over: true, owes: false });
        return rest({ start: [{ step, task: who.hand_over, input }] });
      }
      if (!memo.owes) return rest();
      if (memo.since >= who.turns) return giveUp(`It took ${String(who.turns)} turns and wasn't done.`);

      let reply: unknown;
      try {
        reply = await model({ instructions: who.instructions, uses: shown(who), story, open: open.map(({ step }) => step) });
      } catch (error) {
        memo.down += 1;
        if (memo.down > DOWN) return giveUp(`The AI couldn't be reached: ${String((error as Error).message)}`);
        return rest({ wait: { runs: true, until: new Date(call.now.getTime() + Math.min(30_000 * 2 ** (memo.down - 1), 1_800_000)) } });
      }
      Object.assign(memo, { down: 0, owes: false, turn: memo.turn + 1, since: memo.since + 1 });
      const again = (id: string, what: string): void => { story.push({ kind: "came of", id, ok: false, what }); memo.owes = true; };
      if (!Value.Check(Reply, reply)) {
        again(String(memo.turn), "That reply was the wrong shape.");
        return rest({ wait: { runs: true, until: call.now } });
      }
      const use = reply.use.map((each, index) => ({ id: `${String(memo.turn)}.${String(index + 1)}`, ...each }));
      story.push({ kind: "did", think: reply.think, use, drop: reply.drop });
      const start: Start[] = [];
      for (const { id, task, input } of use) {
        const may = who.uses.find((each) => each.task === task);
        if (may === undefined) {
          again(id, `There is nothing called ${task} to use.`);
          continue;
        }
        const values = { about, read: memo.last };
        const fixed = Object.fromEntries(Object.entries(may.fixed).map(([key, value]) => [key, values[value]]));
        if (task === who.hand_over) memo.hold = { step: id, input: { ...input, ...fixed } };
        else start.push({ step: id, task, input: { ...input, ...fixed } });
      }
      return rest({ start, drop: reply.drop.flatMap(idOf), ...(memo.owes || (memo.hold !== null && start.length === 0) ? { wait: { runs: true, until: call.now } } : {}) });
    },
  };
}
