// skill.resolve: task-time matching of scoped skills (concept/skills.md#scoped-skills).
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { SubjectRef } from "../repo/subject.ts";
import { resolveScopedSkills } from "./skill-authority.ts";
import { SkillName } from "../skills/summary.ts";
import { strict } from "../strict.ts";

const MatchedSkillSchema = Type.Object(
  {
    name: Type.String(),
    scope: Type.Enum(["workspace", "subject"]),
    instruction: Type.String(),
    fullAvailable: Type.Boolean(),
  },
  strict,
);

export const skillResolve = defineCommand({
  name: "skill.resolve",
  description:
    "Resolves automatic scoped skills that match the current subjects and task with today's access. Loads short exact instructions, pauses if combined length exceeds the budget, and surfaces workspace-vs-subject conflicts.",
  input: Type.Object(
    {
      subjects: Type.Optional(Type.Array(SubjectRef, { maxItems: 20 })),
      task: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
      unattended: Type.Optional(Type.Boolean()),
      choice: Type.Optional(SkillName),
    },
    strict,
  ),
  output: Type.Object(
    {
      status: Type.Enum(["ready", "conflict", "paused"]),
      reason: Type.Optional(Type.Enum(["conflict", "instructions_too_long", "needs_upgrade"])),
      applied: Type.Array(MatchedSkillSchema),
      conflicts: Type.Array(MatchedSkillSchema),
      totalWords: Type.Integer(),
      note: Type.Optional(Type.String()),
    },
    strict,
  ),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (input, context) => {
    const res = await resolveScopedSkills(context, input);
    return {
      result: {
        status: res.status,
        ...(res.reason === undefined ? {} : { reason: res.reason }),
        applied: [...res.applied],
        conflicts: [...res.conflicts],
        totalWords: res.totalWords,
        ...(res.note === undefined ? {} : { note: res.note }),
      },
    };
  },
});
