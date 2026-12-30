// Labelled made-up cases for lasting choices: what counts, what must not, and that any doubt means
// nothing is suggested.
import { expect, it, mock } from "bun:test";
import {
  proposePreferences,
  type IntentGates,
  type IntentJudge,
  type Said,
} from "./preference-intent.ts";

const NOW = "2026-03-31T00:00:00.000Z";

const said = (index: number, over: Partial<Said> = {}): Said => ({
  ...{
    conversation: `c${String(index)}`,
    rootId: `t${String(index)}`,
    commands: ["query.run"],
    subjects: [],
    by: "priya",
    trigger: "human",
  },
  ...{
    shared: false,
    day: `2026-03-1${String(index)}`,
    at: `2026-03-1${String(index)}T15:00:00.000Z`,
  },
  text: `Review ${String(index)}: split sales by channel`,
  ...over,
});
const THREE = [said(0), said(1), said(2)];

const judge = (over: Partial<IntentJudge> = {}): IntentJudge => ({
  draft: async (excerpts) =>
    Promise.resolve([
      { category: "split", value: "By channel", indices: excerpts.map((_text, index) => index) },
    ]),
  sameGoal: async () => Promise.resolve("yes"),
  recurringChoice: async () => Promise.resolve("yes"),
  sensitive: async () => Promise.resolve("no"),
  ...over,
});

const run = async (messages: readonly Said[], over: Partial<IntentGates> = {}, report = mock()) =>
  proposePreferences(
    messages,
    {
      ...{ person: "priya", agreedAt: "2026-03-01T00:00:00.000Z", judge: judge() },
      ...{ closed: new Set<string>(), now: NOW, ...over },
    },
    report,
  );

it("proposes a choice asked for in three separate private chats", async () => {
  expect(await run(THREE)).toEqual([
    {
      ...{ patternKey: "choice:split", kind: "preference", detectedAt: NOW },
      dates: ["2026-03-10", "2026-03-11", "2026-03-12"],
      proposal: {
        ...{ source: "choice", count: 3, category: "split", value: "By channel" },
        conversations: ["c0", "c1", "c2"],
      },
    },
  ]);
});

it.each<[string, Partial<Said>]>([
  ["written before the yes", { at: "2026-02-20T15:00:00.000Z" }],
  ["written by someone else", { by: "sam" }],
  ["from a shared chat", { shared: true }],
  ["without a known audience", { shared: undefined }],
  ["from a scheduled run", { trigger: "schedule" }],
  ["from a run nobody can place", { trigger: "unknown" }],
  ["in the same chat as another", { conversation: "c0" }],
  ["about the same task as another", { rootId: "t0" }],
  ["with no work recorded", { commands: [] }],
  ["about a different task pattern", { commands: ["event.list"] }],
  [
    "about a different subject",
    { subjects: [{ kind: "app", id: "566372af-4d96-467f-ac01-b44ff122d218" }] },
  ],
  ["in the future", { at: "2026-04-01T12:00:00.000Z" }],
])("doesn't count one %s, and shows it to no judge", async (_why, over) => {
  const draft = mock(judge().draft);
  expect(await run([said(0), said(1), said(2, over)], { judge: judge({ draft }) })).toEqual([]);
  expect(draft).not.toHaveBeenCalled();
});

it("only sends the judge excerpts from work that actually repeated", async () => {
  const draft = mock(judge().draft);
  const other = said(3, { commands: ["event.list"], text: "What happens next week?" });
  await run([...THREE, other], { judge: judge({ draft }) });
  expect(draft).toHaveBeenCalledTimes(1);
  expect(draft).toHaveBeenCalledWith(THREE.map(({ text }) => text));
});

it("doesn't join evidence from two different patterns on the judge's say-so", async () => {
  const other = [3, 4, 5].map((index) => said(index, { commands: ["event.list"] }));
  const draft = async () =>
    Promise.resolve([{ category: "split", value: "By channel", indices: [0, 1, 3] }]);
  expect(await run([...THREE, ...other], { judge: judge({ draft }) })).toEqual([]);
});

it("doesn't take one day's work for a lasting choice", async () => {
  expect(await run(THREE.map((each) => ({ ...each, day: "2026-03-10" })))).toEqual([]);
});

it("asks no judge without a yes, and needs one that is approved", async () => {
  const draft = mock(judge().draft);
  expect(await run(THREE, { agreedAt: null, judge: judge({ draft }) })).toEqual([]);
  expect(draft).not.toHaveBeenCalled();
  expect(await run(THREE, { judge: undefined })).toEqual([]);
});

it.each<[string, Partial<IntentJudge>]>([
  ["different goals", { sameGoal: async () => Promise.resolve("no") }],
  ["goals it can't tell apart", { sameGoal: async () => Promise.resolve("unsure") }],
  ["a limit on one request", { recurringChoice: async () => Promise.resolve("no") }],
  ["an unclear choice", { recurringChoice: async () => Promise.resolve("unsure") }],
  ["a private matter", { sensitive: async () => Promise.resolve("yes") }],
  ["what may be a private matter", { sensitive: async () => Promise.resolve("unsure") }],
  [
    "excerpts it wasn't given",
    {
      draft: async () =>
        Promise.resolve([{ category: "split", value: "x", indices: [0, 1, 2, 9] }]),
    },
  ],
  [
    "too few excerpts",
    {
      draft: async () => Promise.resolve([{ category: "split", value: "x", indices: [0, 1, 1] }]),
    },
  ],
  [
    "contact details",
    {
      draft: async () =>
        Promise.resolve([{ category: "to", value: "Send to li@acme.com", indices: [0, 1, 2] }]),
    },
  ],
])("suggests nothing on %s", async (_why, over) => {
  expect(await run(THREE, { judge: judge(over) })).toEqual([]);
});

it("checks the entire proposed preference for contact details, beyond the excerpt length", async () => {
  const value = `${"Compare sales. ".repeat(20)}Send to li@acme.com`;
  const draft = async () => Promise.resolve([{ category: "format", value, indices: [0, 1, 2] }]);
  expect(await run(THREE, { judge: judge({ draft }) })).toEqual([]);
});

it("leaves alone a category that is set or never to be learned", async () => {
  expect(await run(THREE, { closed: new Set(["split"]) })).toEqual([]);
});

it("suggests nothing when the judge fails, and says so", async () => {
  const report = mock();
  const failing = judge({ sameGoal: async () => Promise.reject(new Error("Echoed private text")) });
  expect(await run(THREE, { judge: failing }, report)).toEqual([]);
  expect(report).toHaveBeenCalledTimes(1);
  expect(report).toHaveBeenCalledWith(new Error("Couldn't check for a recurring preference."));
});

it("shows the judge short excerpts with contact details and secrets masked", async () => {
  const seen: string[][] = [];
  const draft = async (excerpts: readonly string[]) => {
    seen.push([...excerpts]);
    return Promise.resolve([]);
  };
  const text = `Email li@acme.com or call (555) 123-4567, password=hunter22 ${"more ".repeat(200)}`;
  await run([said(0, { text }), said(1), said(2)], { judge: judge({ draft }) });
  const [first = ""] = seen[0] ?? [];
  expect(first).not.toMatch(/li@acme|123-4567|hunter22/u);
  expect(first.length).toBeLessThanOrEqual(280);
});
