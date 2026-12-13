import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { NoteHome, NoteType } from "./schema.ts";
export const SourceKey = Type.String({ pattern: "^[0-9a-f]{28}$" });
export const CitationKeys = Type.Object({ keys: Type.Array(SourceKey, { maxItems: 80 }) }, strict);
export const Lookup = Type.Object(
  {
    text: Type.String({ maxLength: 20000 }),
    scope: Type.Optional(Type.Array(NoteHome, { maxItems: 64 })),
  },
  strict,
);
export type Lookup = Static<typeof Lookup>;
export const Source = Type.Object(
  {
    key: SourceKey,
    id: NoteHome,
    kind: Type.String(),
    title: Type.String(),
    audience: Type.String(),
    status: Type.Enum([
      "Current",
      "Verified",
      "Unverified",
      "Stale",
      "Disputed",
      "Changed",
    ] as const),
    canEdit: Type.Boolean(),
    type: Type.Optional(NoteType),
    body: Type.Optional(Type.String()),
    home: Type.Optional(Type.String()),
    by: Type.Optional(Type.String()),
    at: Type.Optional(Type.String()),
    evidence: Type.Optional(Type.String()),
    expiresAt: Type.Optional(Type.String()),
  },
  strict,
);
export type Source = Static<typeof Source>;
export const Sources = Type.Array(Source);
export const MentionTargets = Type.Array(
  Type.Object({ id: NoteHome, title: Type.String(), kind: Type.String() }, strict),
);

/** Only the revision handle travels in a reply. The title, access and evidence are live. */
export function citedAnswer(raw: string): { text: string; keys: string[] } {
  const keys = new Set<string>();
  const text = raw.replace(/\[\[cite:([0-9a-f]{28})\]\]/gu, (_tag, key: string) => {
    keys.add(key);
    return "";
  });
  // Don't flash a partial marker at the end of a streaming answer.
  return {
    text: text.replace(/\[\[(?:c(?:i(?:t(?:e(?::[a-f0-9]{0,28}\]?)?)?)?)?)?$/u, "").trimEnd(),
    keys: [...keys].slice(0, 80),
  };
}
