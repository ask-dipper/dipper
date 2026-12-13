import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { Audience, Versioned } from "../discover/share-schema.ts";
import { SkillInput, SkillSummary } from "./summary.ts";

const title = Type.String({ pattern: "\\S", maxLength: 120 });
const method = {
  title,
  description: Type.String({ pattern: "\\S", maxLength: 1024 }),
  instructions: Type.String({ pattern: "\\S", maxLength: 40000 }),
};
export const CreateSkill = Type.Object(
  { ...method, intendedAudience: Type.String({ pattern: "\\S", maxLength: 300 }) },
  strict,
);
export type CreateSkill = Static<typeof CreateSkill>;
export const CopySkill = Type.Object({ ...Versioned.properties, title }, strict);
export type CopySkill = Static<typeof CopySkill>;
export const EditSkill = Type.Object(
  { ...Versioned.properties, ...method, confirm: Type.Literal(true) },
  strict,
);
export type EditSkill = Static<typeof EditSkill>;
export const SwitchSkill = Type.Object(
  { ...Versioned.properties, enabled: Type.Boolean() },
  strict,
);
export type SwitchSkill = Static<typeof SwitchSkill>;
export const ReviewSkill = Type.Object(
  { ...Versioned.properties, decision: Type.Enum(["Approve", "Decline"] as const) },
  strict,
);
export type ReviewSkill = Static<typeof ReviewSkill>;
const common = {
  ...Versioned.properties,
  name: Type.String(),
  inputs: Type.Array(SkillInput),
  enabled: Type.Boolean(),
  pending: Type.Boolean(),
};
export const PersonalSkill = Type.Object(
  {
    ...common,
    ...CreateSkill.properties,
    owner: Type.String(),
    audience: Audience,
  },
  strict,
);
export type PersonalSkill = Static<typeof PersonalSkill>;
export const SkillDetail = Type.Object(
  {
    ...common,
    title: Type.String(),
    description: Type.String(),
    instructions: Type.String(),
    kind: SkillSummary.properties.kind,
    author: Type.String(),
    audience: Type.String(),
    canRun: Type.Boolean(),
    canEdit: Type.Boolean(),
    canSwitch: Type.Boolean(),
    canReview: Type.Boolean(),
    canCopy: Type.Boolean(),
    hasAccess: Type.Boolean(),
    sharing: Type.Optional(Audience),
    intendedAudience: Type.Optional(Type.String()),
  },
  strict,
);
export type SkillDetail = Static<typeof SkillDetail>;
