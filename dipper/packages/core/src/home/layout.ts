// Persist references and geometry only. Titles, permissions, replies and data are read as the
// visitor each time. An icon has its own ID, even inside a folder, so copies can be named separately.
import Type, { type Static, type TProperties } from "typebox";
import { AppId, Input, strict } from "@dipper/contracts";
import { Metric } from "../model/metric-result.ts";

export const DESK_COLUMNS = 12;
export const DESK_ROWS = 6;
const Name = Type.String({ minLength: 1, maxLength: 100, pattern: "\\S" });
const Id = Type.String({
  pattern: "^[a-zA-Z0-9_-]{1,80}$",
  description: "Unique on this Home, including inside folders.",
});
const Target = Type.String({ minLength: 1, maxLength: 2048, pattern: "\\S" });
const ShortcutFields = {
  id: Id,
  kind: Type.Enum(["app", "hub", "chat", "skill", "link"]),
  target: {
    ...Target,
    description: "The app or hub ID, skill name, conversation ID or HTTPS address.",
  },
  name: Type.Optional(Name),
};
export const HomeShortcut = Type.Object(ShortcutFields, strict);
export type HomeShortcut = Static<typeof HomeShortcut>;

const Spot = {
  x: Type.Integer({ minimum: 0, maximum: DESK_COLUMNS - 1 }),
  y: Type.Integer({ minimum: 0, maximum: DESK_ROWS - 1 }),
};
const Size = {
  w: Type.Integer({ minimum: 1, maximum: DESK_COLUMNS }),
  h: Type.Integer({ minimum: 1, maximum: DESK_ROWS }),
};
const Values = Type.Record(Type.String(), Type.Unknown());
const Scene = Type.Enum([
  "hills",
  "pond",
  "mountains",
  "forest",
  "dunes",
  "seaside",
  "snow",
  "city",
  "sky",
]);
const Sky = Type.Enum(["now", "morning", "noon", "dusk"]);

function content<P extends TProperties>(place: P) {
  return Type.Union([
    Type.Object({ ...place, ...ShortcutFields }, strict),
    Type.Object(
      {
        ...place,
        id: Id,
        kind: Type.Literal("folder"),
        name: Name,
        inside: Type.Array(HomeShortcut),
      },
      strict,
    ),
    Type.Object(
      { ...place, id: Id, kind: Type.Literal("number"), metric: Metric.properties.name },
      strict,
    ),
    Type.Object(
      {
        ...place,
        id: Id,
        kind: Type.Literal("component"),
        app: AppId,
        component: Name,
        inputs: Type.Optional(Values),
      },
      strict,
    ),
    Type.Object(
      { ...place, id: Id, kind: Type.Literal("note"), text: Type.String({ maxLength: 4000 }) },
      strict,
    ),
    Type.Object(
      { ...place, id: Id, kind: Type.Enum(["ask", "chats", "recents", "tips", "fresh", "work"]) },
      strict,
    ),
  ]);
}

/** An addition gets a free spot and a suitable size unless the person gives one. */
const Addition = content({});
export type HomeAddition = Static<typeof Addition>;
export const HomeTile = content({ ...Spot, ...Size });
export type HomeTile = Static<typeof HomeTile>;
export type HomeComponent = Extract<HomeTile, { kind: "component" }>;
export type HomeFolder = Extract<HomeTile, { kind: "folder" }>;

const HomeWindow = Type.Object(
  {
    kind: Type.Enum(["app", "hub"]),
    target: AppId,
    x: Type.Integer({ minimum: 0, maximum: 32768 }),
    y: Type.Integer({ minimum: 0, maximum: 32768 }),
    w: Type.Integer({ minimum: 1, maximum: 32768 }),
    h: Type.Integer({ minimum: 1, maximum: 32768 }),
  },
  strict,
);
export type HomeWindow = Static<typeof HomeWindow>;

export const HomeLayout = Type.Object(
  {
    items: Type.Array(HomeTile, { maxItems: DESK_COLUMNS * DESK_ROWS }),
    windows: Type.Array(HomeWindow, { maxItems: 100 }),
    scene: Scene,
    sky: Sky,
    filters: Values,
  },
  strict,
);
export type HomeLayout = Static<typeof HomeLayout>;

const Coordinate = {
  x: Type.Optional(Spot.x),
  y: Type.Optional(Spot.y),
  w: Type.Optional(Size.w),
  h: Type.Optional(Size.h),
};
/** command.describe lists each op with the first sentence of its description. */
const about = (description: string) => ({ ...strict, description });
const Placement = Type.Object(
  { id: Id, ...Spot, w: Type.Optional(Size.w), h: Type.Optional(Size.h) },
  strict,
);
export type HomePlacement = Static<typeof Placement>;
export const HomeEdit = Type.Union([
  Type.Object(
    {
      op: Type.Literal("add"),
      item: Addition,
      ...Coordinate,
      into: Type.Optional({
        ...Id,
        description:
          "Put a new shortcut directly in a visible folder or together with another shortcut.",
      }),
    },
    about(
      "Adds a widget, shortcut or folder, in the first free spot unless x and y say where. Give the item a new id.",
    ),
  ),
  Type.Object(
    {
      op: Type.Literal("place"),
      items: Type.Array(Placement, { minItems: 1, maxItems: DESK_COLUMNS * DESK_ROWS }),
    },
    about(
      "Puts several items exactly where you say, all at once. Use it to swap items or rearrange Home. Leave out w and h to keep a size. Anything else they land on moves to the nearest free spot. It is refused, and says why, when two of them overlap, one doesn't fit, or a size isn't one the item can have.",
    ),
  ),
  Type.Object(
    { op: Type.Literal("move"), id: Id, ...Coordinate },
    about(
      "Moves or resizes one item the way dragging it does. A smaller item steps around a larger one, so it can land beside the spot you gave. Use place for an exact spot. Moving a shortcut that is in a folder takes it out.",
    ),
  ),
  Type.Object(
    { op: Type.Literal("file"), id: Id, into: Id },
    about("Moves a shortcut into a folder, or onto another shortcut to make a folder of the two."),
  ),
  Type.Object(
    { op: Type.Literal("rename"), id: Id, name: Type.Union([Name, Type.Null()]) },
    about("Renames a shortcut or folder on Home only. Null clears the name."),
  ),
  Type.Object(
    { op: Type.Literal("remove"), id: Id },
    about(
      "Removes an item. A folder takes its shortcuts with it, and removing the last shortcut to an app or hub unpins it.",
    ),
  ),
  Type.Object(
    { op: Type.Literal("write"), id: Id, text: Type.String({ maxLength: 4000 }) },
    about("Replaces the text of a Home note, which only its person sees."),
  ),
  Type.Object(
    { op: Type.Literal("wallpaper"), scene: Scene, sky: Sky },
    about("Changes the wallpaper and its time of day. A sky of now follows the clock."),
  ),
  Type.Object(
    { op: Type.Literal("window"), box: HomeWindow },
    about("Saves where an app's or hub's window opens, in pixels."),
  ),
  Type.Object(
    { op: Type.Literal("filter"), id: Type.Optional(Id), inputs: Values },
    about(
      "Replaces the filters the app widgets share, or with id one widget's own. The names and values are under bindings in home.layout.get.",
    ),
  ),
  Type.Object({ op: Type.Literal("tidy") }, about("Closes the gaps between items.")),
  Type.Object(
    { op: Type.Literal("reset") },
    about("Starts over from the team's layout, on its own. It can't be undone."),
  ),
]);
export type HomeEdit = Static<typeof HomeEdit>;

export const HomeBinding = Type.Object(
  {
    id: Id,
    title: Type.String(),
    inputs: Type.Record(Type.String(), Input),
    values: Values,
    applied: Type.Array(Type.String()),
    shared: Type.Array(Type.String()),
    ignored: Type.Array(Type.String()),
    problem: Type.Optional(Type.String()),
  },
  strict,
);
export type HomeBinding = Static<typeof HomeBinding>;

export const HomeWidget = Type.Object({
  app: AppId,
  appTitle: Type.String(),
  component: Type.String(),
  title: Type.String(),
  kind: Type.String(),
});
export type HomeWidget = Static<typeof HomeWidget>;
export const HomeVersions = Type.Object(
  {
    version: Type.Integer({
      minimum: 0,
      description: "The personal layout version from home.layout.get.",
    }),
    starterVersion: Type.Integer({
      minimum: 0,
      description: "The team layout version from home.layout.get.",
    }),
  },
  strict,
);
export type HomeVersions = Static<typeof HomeVersions>;

export const HomeDesktop = Type.Object({
  bindings: Type.Array(HomeBinding),
  narrow: Type.Optional(Type.Object({ items: Type.Array(HomeTile), rows: Type.Integer() })),
  layout: HomeLayout,
  ...HomeVersions.properties,
  source: Type.Enum(["team", "default", "personal"]),
  canSave: Type.Boolean(),
  canSetStarter: Type.Boolean(),
});
export type HomeDesktop = Static<typeof HomeDesktop>;
