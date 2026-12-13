import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { Dependency, Evidence, RequestTarget } from "./request-schema.ts";
import { Category, ListingId } from "./schema.ts";

export const CollectionKey = Type.Object({ id: ListingId }, strict);
const title = Type.String({ maxLength: 120, pattern: "\\S" });
const Target = Type.Object(
  {
    item: ListingId,
    result: Evidence,
    optional: Type.Boolean(),
    dependency: Type.Optional(Dependency),
  },
  strict,
);
export type Target = Static<typeof Target>;
export const CreateCollection = Type.Object(
  {
    title,
    description: Evidence,
    steps: Type.Array(Target, { minItems: 1, maxItems: 20 }),
  },
  strict,
);
export type CreateCollection = Static<typeof CreateCollection>;
export const CollectionTemplate = Type.Object(
  {
    ...CreateCollection.properties,
    id: ListingId,
    author: Type.String(),
  },
  strict,
);
export type CollectionTemplate = Static<typeof CollectionTemplate>;

const Check = Type.Object({ by: Type.String(), at: Type.String(), evidence: Evidence }, strict);
const Choice = Type.Object(
  {
    item: ListingId,
    action: Type.Enum(["Skip", "Reuse", "Set up"] as const),
    app: Type.Optional(ListingId),
    check: Type.Optional(Check),
  },
  strict,
);
export type Choice = Static<typeof Choice>;
export const Started = Type.Object(
  {
    ...RequestTarget,
    owner: Type.String(),
    template: CollectionTemplate,
    at: Type.String(),
    choices: Type.Array(Choice),
  },
  strict,
);
export type Started = Static<typeof Started>;
const stepKey = { ...RequestTarget, step: ListingId };
export const ChangeStep = Type.Object(
  {
    ...stepKey,
    action: Type.Enum(["Skip", "Reuse", "Set up", "Reset"] as const),
    app: Type.Optional(ListingId),
  },
  strict,
);
export type ChangeStep = Static<typeof ChangeStep>;
export const VerifyStep = Type.Object({ ...stepKey, evidence: Evidence }, strict);
export type VerifyStep = Static<typeof VerifyStep>;

const ResultStep = Type.Object(
  {
    ...Target.properties,
    title: Type.String(),
    category: Category,
    permission: Type.String(),
    requirements: Type.Array(Type.String()),
    available: Type.Boolean(),
    status: Type.Enum([
      "Not set up",
      "Unavailable",
      "Needs data",
      "Waiting on developer",
      "Set up",
      "Verified",
      "Skipped",
    ] as const),
    request: Type.Optional(
      Type.Object(
        { id: ListingId, status: Type.String(), evidence: Type.Optional(Type.String()) },
        strict,
      ),
    ),
    reused: Type.Optional(
      Type.Object({ id: ListingId, title: Type.String(), path: Type.String() }, strict),
    ),
    check: Type.Optional(Check),
  },
  strict,
);
export type ResultStep = Static<typeof ResultStep>;
export const Checklist = Type.Object(
  {
    ...RequestTarget,
    template: ListingId,
    title: Type.String(),
    description: Type.String(),
    started: Type.Boolean(),
    complete: Type.Boolean(),
    copies: Type.Array(
      Type.Object({ id: ListingId, at: Type.String(), progress: Type.String() }, strict),
    ),
    total: Type.Integer(),
    verified: Type.Integer(),
    steps: Type.Array(ResultStep),
    markdown: Type.String(),
  },
  strict,
);
export type Checklist = Static<typeof Checklist>;
