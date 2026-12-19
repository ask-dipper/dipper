// The hub file, hubs/<id>.yaml (concept/apps.md#hubs): a window over apps, with its name and look,
// which apps it holds in tab order, and the filters it shares across them. A hub has no visibility,
// draft, owner, or archive of its own. Checks beyond the schema are in check.ts, and the ones that
// read the hub's apps in tabs.ts. Browser code reads these, so nothing here reaches a Node module.
import { strict } from "../strict.ts";
import Type, { type Static } from "typebox";
import { AppId, Input, Name, Color, Icon } from "@dipper/contracts";

export const HubId = Type.String({
  pattern: "^[a-z0-9]+(-[a-z0-9]+)*$",
  maxLength: 64,
  description: "The hub's file name under hubs/, without .yaml, such as sales.",
});

/** In a select filter's default, every value: the filter starts cleared. */
export const ALL = "all";

const [date, single, multiple, number] = Input.anyOf;
const appOnly = ["required", "locked", "rule"] as const;

/**
 * A hub filter. It has an app input's types, since it stands in for one in each tab. A select's
 * default may be `all`, which starts the filter cleared.
 */
export const HubFilter = Type.Union([
  Type.Omit(date, appOnly, strict),
  Type.Omit(single, appOnly, strict),
  Type.Omit(multiple, [...appOnly, "segments"], strict),
  Type.Omit(number, appOnly, strict),
]);
export type HubFilter = Static<typeof HubFilter>;

/** Which app input each hub filter replaces, where the names differ: filter name to input name. */
const FilterInputs = Type.Record(Type.String(), Name, {
  description:
    "The app input each hub filter replaces, by filter name, where the app's input has another name, such as { range: period }.",
});

/** One tab: an app's id, or the app with the inputs its filters replace. */
export const HubApp = Type.Union([
  AppId,
  Type.Object({ app: AppId, inputs: Type.Optional(FilterInputs) }, strict),
]);
export type HubApp = Static<typeof HubApp>;

export const Hub = Type.Object(
  {
    id: HubId,
    title: Type.String({ minLength: 1, description: "The hub's name, as people see it." }),
    description: Type.Optional(Type.String({ description: "What the hub is for." })),
    icon: Type.Optional(Icon),
    color: Type.Optional(Color),
    apps: Type.Array(HubApp, { description: "The hub's apps, in tab order.", minItems: 1 }),
    filters: Type.Optional(
      Type.Record(Type.String(), HubFilter, {
        description: "The filters the hub shares across its tabs, by name.",
      }),
    ),
  },
  strict,
);
export type Hub = Static<typeof Hub>;

/** What the person may do with a hub. */
export const HubCan = Type.Object(
  {
    edit: Type.Boolean({ description: "Whether the person may save or remove the hub: editors." }),
  },
  strict,
);
export type HubCan = Static<typeof HubCan>;

/** One of the hub's apps the person can open, as a tab. */
export const HubTab = Type.Object(
  {
    app: AppId,
    title: Type.String({ description: "The app's title, on its tab." }),
    description: Type.Optional(Type.String()),
    inputs: Type.Record(Type.String(), Name, {
      description:
        "The app input each hub filter replaces in this tab, by filter name. The app's own control for that input gives way to the hub's filter.",
    }),
    unbound: Type.Array(Type.String(), {
      description:
        "The hub filters that don't apply to this tab, since the app has no matching input.",
    }),
  },
  strict,
);
export type HubTab = Static<typeof HubTab>;

const { apps, ...liveProperties } = Hub.properties;

/** A hub as hub.get returns it: its filters, the tabs the person can open, and what they may do. */
export const LiveHub = Type.Object(
  {
    ...liveProperties,
    apps: Type.Optional({
      ...apps,
      description:
        "The hub's apps the person can see, as its file lists them, in tab order, for an editor to change and save. Editors only.",
    }),
    hidden: Type.Optional(
      Type.Integer({
        minimum: 0,
        description:
          "How many apps the hub holds that the person can't see. hub.save keeps them where they are. Editors only.",
      }),
    ),
    tabs: Type.Array(HubTab, {
      description:
        "The hub's apps in tab order, without the ones the person can't see and the archived ones.",
    }),
    can: HubCan,
  },
  strict,
);
export type LiveHub = Static<typeof LiveHub>;

/** What hub.list says about each hub. */
export const HubSummary = Type.Object(
  {
    id: HubId,
    title: Type.String({ description: "The hub's name, as people see it." }),
    description: Type.Optional(Type.String({ description: "What the hub is for." })),
    icon: Type.Optional(Icon),
    color: Type.Optional(Color),
    apps: Type.Array(AppId, {
      description:
        "The hub's apps the person can open, in tab order. Archived apps and apps hidden from the person are left out.",
    }),
    filters: Type.Array(Type.String(), { description: "The names of the hub's filters." }),
    createdAt: Type.String({
      description:
        "When the hub was made, such as 2026-11-18T14:00:00.000Z: its file's first commit, or the file's own time where the client repo has no history.",
    }),
    updatedAt: Type.String({
      description:
        "When the hub file last changed, such as 2026-11-18T14:00:00.000Z: its last commit, or the file's own time where the client repo has no history.",
    }),
    updatedBy: Type.Optional(
      Type.String({ description: "Who made the last commit. Unset where there is no history." }),
    ),
    can: HubCan,
  },
  strict,
);
export type HubSummary = Static<typeof HubSummary>;
