import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { ListingId } from "./schema.ts";

const names = Type.Array(Type.String({ minLength: 1, maxLength: 254 }), {
  uniqueItems: true,
  maxItems: 100,
});
export const Audience = Type.Object(
  { people: names, groups: names, workspace: Type.Boolean() },
  strict,
);
export type Audience = Static<typeof Audience>;
export const onlyMe = (): Audience => ({ people: [], groups: [], workspace: false });
export function personal(a: Audience): boolean {
  return !a.workspace && a.people.length === 0 && a.groups.length === 0;
}
export function audienceText(a: Audience): string {
  if (a.workspace) {
    return "Everyone in this workspace";
  }
  if (personal(a)) {
    return "Only you";
  }
  return [...a.people, ...a.groups.map((name) => `Group · ${name}`)].join(", ");
}
export const Versioned = Type.Object(
  { id: ListingId, version: Type.Integer({ minimum: 1 }) },
  strict,
);
export type Versioned = Static<typeof Versioned>;
export const Share = Type.Object({ ...Versioned.properties, audience: Audience }, strict);
export type Share = Static<typeof Share>;
export const ItemKey = Type.Object({ id: ListingId }, strict);
export const Launch = Type.Object({ ...Versioned.properties, text: Type.String() }, strict);
export type Launch = Static<typeof Launch>;

// Both the registry and the Library controls use these routes. Skills have their
// own names to distinguish running a method and removing a workspace file.
export const itemCommandsByKind = {
  example: {
    inspect: "example.get",
    create: "example.create",
    share: "example.share",
    remove: "example.remove",
  },
  skill: {
    inspect: "skill.inspect",
    create: "skill.create",
    share: "skill.share",
    remove: "skill.delete",
  },
  question: {
    inspect: "question.get",
    create: "question.create",
    share: "question.share",
    remove: "question.remove",
  },
} as const;
