// Home's things to do (concept/interface.md#things-to-do): which of Dipper's catalog are for this
// person, which they have done, and which they hid. Done comes from what Dipper already keeps,
// such as a pin, an alert, or a routine, or from the person's own mark where it keeps nothing.
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { mayRun } from "../kernel/command.ts";
import { START_LIST, type HomeMark } from "../home/offer-store.ts";
import { todayIn } from "../dates/calendar.ts";
import { pinsShown } from "./pins.ts";
import { HOME_THINGS, HomeThingId, HomeOffers, shownOffers } from "../home/offers.ts";
import { kept } from "../kept.ts";
import { NOTHING } from "../strict.ts";
import { personOf } from "../access/person.ts";
import { MCP_MANAGERS } from "./mcp-access.ts";
import { SKILL_WRITERS } from "./skills.ts";

type Gate = Parameters<typeof mayRun>[1];

const EVERYONE: Gate = { role: "viewer" };

/** Who each thing is for: the people who may run the commands it needs. */
const FOR: Readonly<Record<HomeThingId, Gate>> = {
  inbox: EVERYONE,
  ask: EVERYONE,
  pin: EVERYONE,
  "home-layout": EVERYONE,
  skill: EVERYONE,
  alert: EVERYONE,
  build: { role: "editor" },
  "write-skill": SKILL_WRITERS,
  repeat: EVERYONE,
  spreadsheet: { role: "editor" },
  "metro-map": { role: "developer" },
  "dynamic-summary": { role: "editor" },
  "test-custom-app": { role: "editor" },
  schedules: { role: "developer" },
  "ai-settings": { role: "viewer", admin: true },
  "mcp-servers": MCP_MANAGERS,
};

/** The things Dipper itself can tell are done, from what it keeps for the person. */
async function keptDone(context: Context): Promise<ReadonlySet<HomeThingId>> {
  const person = personOf(context);
  const [conversations, pins, alerts, routines] = await Promise.all([
    context.conversations?.list(context.person.email) ?? [],
    context.homeDesks === undefined ? [] : pinsShown(context),
    context.alerts?.list(person) ?? [],
    context.routines?.list({ owner: person }) ?? [],
  ]);
  const keeps: [HomeThingId, readonly unknown[]][] = [
    ["ask", conversations],
    ["pin", pins],
    ["alert", alerts],
    ["repeat", routines],
  ];
  return new Set(keeps.flatMap(([thing, items]) => (items.length > 0 ? [thing] : [])));
}

/** Whether this stack has what the thing needs. */
function works(context: Context, id: HomeThingId): boolean {
  if (id === "home-layout") {
    return context.homeDesks !== undefined;
  }
  if (id === "schedules") {
    return context.loads !== undefined;
  }
  return id !== "mcp-servers" || context.mcp?.reachable === true;
}

async function offersOf(context: Context): Promise<HomeOffers> {
  const [done, marks] = await Promise.all([
    keptDone(context),
    context.homeOffers?.list(personOf(context)) ?? [],
  ]);
  const marked = new Map(marks.map(({ thing, state }) => [thing, state]));
  const offers: HomeOffers = {
    things: HOME_THINGS.filter(
      ({ id }) => mayRun(context.person, FOR[id]) && works(context, id),
    ).map((thing) => ({
      ...thing,
      done: done.has(thing.id) || marked.get(thing.id) === "done",
      hidden: marked.get(thing.id) === "hidden",
    })),
    startHidden: marked.has(START_LIST),
    canMark: context.homeOffers !== undefined,
  };
  // A standalone process cannot see the person's conversations.
  if (context.served !== true && context.conversations === undefined) {
    return offers;
  }
  const shown = shownOffers(offers, todayIn(context.timezone, context.now()));
  return shown === undefined ? offers : { ...offers, shown };
}

export const homeOfferList = defineCommand({
  name: "home.offer.list",
  description:
    "Lists the things to do in Dipper that the person's home page can offer them: each thing for their role, whether they have done it, whether they hid it, and which of them the page shows now. A conversation, a pin, an alert, or a routine of theirs counts as done, and so does a thing they marked with home.offer.mark. Without the web server, done counts only what the local stores record, not conversations, and shown is omitted. It runs no query.",
  input: NOTHING,
  output: HomeOffers,
  effects: "read",
  role: "viewer",
  // The list belongs to the home page, as pins do.
  mcp: false,
  run: async (_input, context) => ({ result: await offersOf(context) }),
});

export const homeOfferMark = defineCommand({
  name: "home.offer.mark",
  description: `Marks one of the things to do on the person's own home page as done or hidden, so the page stops offering it. The thing "${START_LIST}" with hidden hides the whole list of first things. A thing marked done stays done. It changes nobody else's home page, and returns the list as home.offer.list does.`,
  input: Type.Object(
    {
      thing: Type.Union([HomeThingId, Type.Literal(START_LIST)]),
      state: Type.Union([Type.Literal("done"), Type.Literal("hidden")]),
    },
    { additionalProperties: false },
  ),
  output: HomeOffers,
  effects: "write",
  role: "viewer",
  // The list's own buttons mark it, so neither Dipper's agent nor Claude and ChatGPT do.
  agent: false,
  mcp: false,
  example: { thing: "skill", state: "done" },
  run: async (input, context) => {
    const store = kept(context.homeOffers, "What each person did with Home's things to do is");
    const mark: HomeMark = input;
    await store.mark(personOf(context), mark, context.now().toISOString());
    return { result: await offersOf(context) };
  },
});
