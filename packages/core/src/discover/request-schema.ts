import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { ListingId } from "./schema.ts";

export const Dependency = Type.String({
  maxLength: 160,
  pattern: "^\\S([^\\n\\r]*\\S)?$",
  description: "The missing source or model by name. No keys or private details.",
});
const Audience = Type.String({
  pattern: "^[a-f0-9]{64}$",
  description:
    "The exact audience token from request.preview, after showing who receives the request.",
});
export const RequestTarget = { id: ListingId, version: Type.Integer({ minimum: 1 }) };
export const Evidence = Type.String({ maxLength: 500, pattern: "\\S" });
export const DependencyRequest = Type.Object(
  {
    ...RequestTarget,
    dependency: Dependency,
    requester: Type.String(),
    developers: Type.Array(Type.String()),
    at: Type.String(),
    status: Type.Enum(["Waiting on developer", "Fulfilled", "Cancelled"] as const),
    resolvedBy: Type.Optional(Type.String()),
    resolvedAt: Type.Optional(Type.String()),
    evidence: Type.Optional(Evidence),
  },
  strict,
);
export type DependencyRequest = Static<typeof DependencyRequest>;
export const RequestView = Type.Object(
  {
    ...DependencyRequest.properties,
    canReview: Type.Boolean(),
    canCancel: Type.Boolean(),
    reroute: Type.Boolean(),
  },
  strict,
);
export type RequestView = Static<typeof RequestView>;
export const RequestPreview = Type.Object(
  {
    dependency: Dependency,
    developers: Type.Array(Type.String()),
    audience: Audience,
    instruction: Type.String(),
    request: Type.Optional(RequestView),
  },
  strict,
);
export type RequestPreview = Static<typeof RequestPreview>;
export const SendRequest = Type.Object({ dependency: Dependency, audience: Audience }, strict);
export type SendRequest = Static<typeof SendRequest>;
export const FulfilRequest = Type.Object({ ...RequestTarget, evidence: Evidence }, strict);
export type FulfilRequest = Static<typeof FulfilRequest>;
