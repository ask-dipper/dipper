// Home's list of things to do in Dipper (concept/interface.md#things-to-do): a fixed catalog that
// ships with Dipper, and the rule for which of them a person's Home shows. A new person gets
// "Get to know Dipper", the things to start with, each checked off once done. Afterwards the list
// is "New things to do in Dipper": a few things they haven't done, what a release added first.
// Nothing here is written by an AI model, and nothing reaches a Node module, so the browser
// imports it.
import Type, { type Static } from "typebox";

/** A thing's name. Its words and its button are the web app's. */
export const HomeThingId = Type.Union([
  Type.Literal("inbox"),
  Type.Literal("ask"),
  Type.Literal("pin"),
  Type.Literal("skill"),
  Type.Literal("alert"),
  Type.Literal("build"),
  Type.Literal("write-skill"),
  Type.Literal("repeat"),
  Type.Literal("spreadsheet"),
  Type.Literal("schedules"),
  Type.Literal("metro-map"),
  Type.Literal("dynamic-summary"),
  Type.Literal("test-custom-app"),
  Type.Literal("ai-settings"),
  Type.Literal("mcp-servers"),
  Type.Literal("home-layout"),
]);
export type HomeThingId = Static<typeof HomeThingId>;

interface CatalogThing {
  readonly id: HomeThingId;
  /** Whether a new person starts with it, or meets it later. */
  readonly tier: "start" | "more";
  /** The day of the release that added it, such as 2026-12-08, for a thing added after the first. */
  readonly added?: string;
}

function addition(id: HomeThingId, added: string): CatalogThing {
  return { id, tier: "more", added };
}

/**
 * The catalog, in the order Home lists the things.
 *
 * A pull request that adds something people would want to try adds a thing here, in the same pull
 * request, so the release that ships the feature also tells people about it:
 *
 * 1. Add its name to `HomeThingId` above, and an entry here with `tier: "more"` and `added` set to
 *    the day the pull request merges, as `YYYY-MM-DD`. A merge to `main` is the release
 *    (docs/release-policy.md), so that is the day people get it. Home marks it New for 30 days
 *    from then and lists the newest first.
 * 2. Say who it is for in `FOR` in commands/home-offers.ts, with the roles of the command it leads
 *    to, so nobody is offered what they may not do.
 * 3. Say when it is done in `keptDone` there, from what the person has (a pin, an alert, a
 *    routine). With no such rule it is done when the person presses it: set
 *    `doneOnPress` on its words in step 4.
 * 4. Write its title, line, icon, and what the button does in `FIXED` in the web app's
 *    pages/home/home-offers.tsx: a page to open, or fixed words to send to the chat.
 *
 * The type checker refuses a thing with no step 2 or 4. Leave `added` off only for the first
 * things, and never change a shipped thing's `added` or reuse a name: people's done and hidden
 * marks are kept by name.
 */
export const HOME_THINGS: readonly CatalogThing[] = [
  { id: "ask", tier: "start" },
  { id: "pin", tier: "start" },
  { id: "skill", tier: "start" },
  { id: "alert", tier: "start" },
  { id: "build", tier: "start" },
  { id: "write-skill", tier: "start" },
  { id: "repeat", tier: "more" },
  addition("spreadsheet", "2026-12-12"),
  addition("schedules", "2026-12-13"),
  addition("metro-map", "2026-12-19"),
  addition("dynamic-summary", "2026-12-18"),
  addition("test-custom-app", "2026-12-20"),
  addition("ai-settings", "2026-12-23"),
  addition("mcp-servers", "2026-12-23"),
  addition("home-layout", "2026-12-24"),
  addition("inbox", "2026-12-24"),
];

/** One thing as it stands for a person. */
export const HomeThing = Type.Object({
  id: HomeThingId,
  tier: Type.Union([Type.Literal("start"), Type.Literal("more")]),
  added: Type.Optional(Type.String({ description: "The day a release added it." })),
  done: Type.Boolean({ description: "Whether the person has done it." }),
  hidden: Type.Boolean({ description: "Whether the person hid it." }),
});
export type HomeThing = Static<typeof HomeThing>;

const ShownOffers = Type.Object(
  {
    phase: Type.Enum(["start", "more"], {
      description:
        "start while the person still has first things to do, and more once those are done or hidden.",
    }),
    things: Type.Array(
      Type.Object({
        id: HomeThingId,
        isNew: Type.Optional(
          Type.Literal(true, { description: "A release added it in the last 30 days." }),
        ),
      }),
      { description: "The things in the order Home shows them." },
    ),
  },
  {
    description:
      "What the person's home page shows of the list now. Unset without the web server or when it shows none.",
  },
);

export const HomeOffers = Type.Object({
  things: Type.Array(HomeThing, { description: "The things for the person's role, in order." }),
  startHidden: Type.Boolean({ description: "Whether the person hid the list of first things." }),
  canMark: Type.Boolean({
    description: "Whether a thing can be marked done or hidden: false without a database.",
  }),
  shown: Type.Optional(ShownOffers),
});
export type HomeOffers = Static<typeof HomeOffers>;

/** How many things the list shows once the first ones are behind the person. */
const MORE_THINGS = 3;

/** How many days a thing a release added is marked New. */
const NEW_DAYS = 30;

/** What Home shows of the list. */
export type HomeOffersShown =
  | { readonly phase: "start"; readonly things: readonly HomeThing[]; readonly done: number }
  | { readonly phase: "more"; readonly things: readonly HomeThing[] };

const newestFirst = (a: HomeThing, b: HomeThing): number =>
  (b.added ?? "").localeCompare(a.added ?? "");

/**
 * What Home shows: the first things with what is done checked off, until all are done or the
 * person hides the list, then up to three things not done or hidden, what a release added first.
 * Nothing at all when none are left. `seen` names things the page itself knows are done, such as
 * asking a question when the person has a conversation.
 */
export function homeOffersShown(
  offers: HomeOffers,
  seen: ReadonlySet<string> = new Set(),
): HomeOffersShown | undefined {
  const things = offers.things.map((thing) => ({
    ...thing,
    done: thing.done || seen.has(thing.id),
  }));
  const start = things.filter(({ tier, hidden }) => tier === "start" && !hidden);
  if (!offers.startHidden && start.some(({ done }) => !done)) {
    return { phase: "start", things: start, done: start.filter(({ done }) => done).length };
  }
  const left = things
    .filter(({ done, hidden, tier }) => tier === "more" && !done && !hidden)
    .toSorted(newestFirst);
  return left.length === 0 ? undefined : { phase: "more", things: left.slice(0, MORE_THINGS) };
}

/** What Home shows on this day, as home.offer.list answers it. */
export function shownOffers(offers: HomeOffers, today: string): HomeOffers["shown"] {
  const shown = homeOffersShown(offers);
  return shown === undefined
    ? undefined
    : {
        phase: shown.phase,
        things: shown.things.map((thing) =>
          isNewThing(thing, today) ? { id: thing.id, isNew: true } : { id: thing.id },
        ),
      };
}

/** Whether a thing a release added still reads as New on this day, such as 2026-12-10. */
export function isNewThing({ added }: Pick<HomeThing, "added">, today: string): boolean {
  if (added === undefined) {
    return false;
  }
  const days = (Date.parse(today) - Date.parse(added)) / 86_400_000;
  return days >= 0 && days <= NEW_DAYS;
}
