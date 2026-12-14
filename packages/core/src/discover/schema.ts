import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";

export const categories = [
  "Collections",
  "App templates",
  "Questions",
  "Routines",
  "Alerts",
  "Skills",
  "Connectors",
  "Data models",
  "Context templates",
] as const;
export const libraryFilters = [
  "All in library",
  "Mine",
  "Shared with me",
  "Workspace",
  "In progress",
  "Completed",
  "Saved for later",
  "For review",
] as const;
export const Category = Type.Enum([...categories, "Apps", "Requests"] as const);
export type Category = Static<typeof Category>;
export const LibraryFilter = Type.Enum([...libraryFilters]);
export type LibraryFilter = Static<typeof LibraryFilter>;
export const ListingId = Type.String({ minLength: 1, maxLength: 240 });
const ChecklistPreview = Type.Object(
  {
    started: Type.Optional(ListingId),
    steps: Type.Array(
      Type.Object(
        {
          title: Type.String(),
          category: Type.Optional(Category),
          verified: Type.Boolean(),
        },
        strict,
      ),
    ),
  },
  strict,
);
const ConnectorSummary = Type.Object(
  {
    active: Type.Integer({ minimum: 0 }),
    total: Type.Integer({ minimum: 1 }),
    key: Type.Enum(["Set", "Missing", "Partial", "Unknown"] as const),
  },
  strict,
);
export const connectorKeyLabels = {
  Set: "Key set",
  Missing: "No key",
  Partial: "Some keys missing",
  Unknown: "Key status unavailable",
} satisfies Record<Static<typeof ConnectorSummary>["key"], string>;
export const Listing = Type.Object(
  {
    id: ListingId,
    category: Category,
    title: Type.String(),
    description: Type.String(),
    author: Type.String(),
    audience: Type.String(),
    requirements: Type.Array(Type.String()),
    ready: Type.Boolean(),
    status: Type.String(),
    action: Type.String(),
    saved: Type.Boolean(),
    library: Type.Array(LibraryFilter),
    libraryOnly: Type.Optional(Type.Boolean()),
    checklist: Type.Optional(ChecklistPreview),
    connector: Type.Optional(ConnectorSummary),
    collections: Type.Optional(
      Type.Array(
        Type.Object({ id: ListingId, title: Type.String(), started: Type.Boolean() }, strict),
      ),
    ),
    path: Type.Optional(Type.String()),
    method: Type.Optional(Type.String()),
    prompt: Type.Optional(Type.String()),
  },
  strict,
);
export type Listing = Static<typeof Listing>;
export const Catalogue = Type.Array(Listing);

export const Browse = Type.Object(
  {
    text: Type.Optional(Type.String()),
    category: Type.Optional(Category),
    library: Type.Optional(LibraryFilter),
    ready: Type.Optional(Type.Boolean()),
  },
  strict,
);
export type Browse = Static<typeof Browse>;

export function matches(item: Listing, { text = "", category, library, ready }: Browse): boolean {
  const words = [
    item.title,
    item.description,
    item.category,
    item.author,
    item.connector ? item.status : "",
    ...item.requirements,
  ]
    .join(" ")
    .toLowerCase();
  return (
    (category === undefined || category === item.category) &&
    (library === undefined || item.library.includes(library)) &&
    (ready === undefined || item.ready === ready) &&
    text
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .every((word) => words.includes(word))
  );
}

export function listing(
  item: Pick<Listing, "id" | "category" | "title" | "description" | "action"> & Partial<Listing>,
): Listing {
  return {
    author: "Dipper",
    audience: "Everyone in this workspace",
    requirements: [],
    status: "Ready",
    ready: true,
    saved: false,
    library: [],
    ...item,
  };
}
