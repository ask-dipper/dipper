import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";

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
function personal(a: Audience): boolean {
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
