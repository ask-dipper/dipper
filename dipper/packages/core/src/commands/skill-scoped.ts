// skill.resolve, skill.propose, and skill.approve: task-time matching and bound proposals for
// scoped skills (concept/skills.md#scoped-skills).
import { createHash } from "node:crypto";
import Type from "typebox";
import { Value } from "typebox/value";
import { checkedAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError, required } from "../errors.ts";
import { changeRepoFile } from "../model/change-repo.ts";
import { repoText } from "../repo/files.ts";
import { newSubjectId, SubjectRef } from "../repo/subject.ts";
import { checkSkill, skillFile } from "../skills/file.ts";
import { checkPublication } from "../skills/publication.ts";
import { requireSkillAuthority, resolveScopedSkills } from "./skill-authority.ts";
import { SkillName } from "../skills/summary.ts";
import { strict } from "../strict.ts";
import { subjectResolver } from "./subjects.ts";

const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

const ProposalPayload = Type.Object(
  {
    skill: SkillName,
    text: Type.String({ minLength: 1, maxLength: 40_000 }),
    priorHash: Type.String(),
    evidence: Type.Optional(Type.Array(Type.String(), { maxItems: 20 })),
    digest: Type.String(),
    proposer: Type.String(),
  },
  strict,
);

function proposalDigest(
  skill: string,
  text: string,
  priorHash: string,
  evidence: readonly string[] | undefined,
): string {
  return sha256(JSON.stringify({ skill, text, priorHash, evidence: evidence ?? [] }));
}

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
      reason: Type.Optional(Type.Enum(["conflict", "instructions_too_long"])),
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

async function defaultApprover(context: Context, named?: string): Promise<string> {
  if (named !== undefined) {
    return named.toLowerCase();
  }
  const { people } = checkedAccess(await readAccessFile(context.repoDir)).file;
  const reviewer = people.find((p) => p.admin === true || p.role === "developer");
  if (reviewer === undefined) {
    throw new CommandError("not_found", "No admin or developer is listed in access.yaml.");
  }
  return reviewer.email.toLowerCase();
}

export const skillPropose = defineCommand({
  name: "skill.propose",
  description:
    "Proposes an exact skill revision and scope for review in the Inbox. Binds the proposal to the exact text, prior publication, and any cited evidence.",
  input: Type.Object(
    {
      skill: SkillName,
      text: Type.String({ minLength: 1, maxLength: 40_000 }),
      approver: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
      evidence: Type.Optional(
        Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { maxItems: 20 }),
      ),
    },
    strict,
  ),
  output: Type.Object(
    {
      id: Type.String(),
      digest: Type.String(),
      approver: Type.String(),
      warnings: Type.Array(Type.String()),
    },
    strict,
  ),
  effects: "write",
  mcp: "analyst",
  role: "viewer",
  run: async ({ skill, text, approver: asked, evidence }, context) => {
    const file = skillFile(skill);
    const saved = text.endsWith("\n") ? text : `${text}\n`;
    const prior = await repoText(context.repoDir, file);
    const warnings = await checkPublication(context, skill, saved, prior === undefined);
    const priorHash = sha256(prior ?? "");
    const digest = proposalDigest(skill, saved, priorHash, evidence);
    const id = `skill-proposal:${newSubjectId()}`;
    const proposer = context.person.email.toLowerCase();
    const approver = await defaultApprover(context, asked);
    const now = context.now().toISOString();
    const payload = {
      skill,
      text: saved,
      priorHash,
      ...(evidence === undefined ? {} : { evidence }),
      digest,
      proposer,
    };
    const inbox = required(context.inbox, "Inbox is not available for skill proposals.");
    await inbox.save(
      {
        id,
        source: "approval",
        subject: `Skill proposal: ${skill}`,
        starter: proposer,
        updatedAt: now,
        version: 1,
        messages: [
          {
            id: newSubjectId(),
            at: now,
            author: proposer,
            text: `Proposed skill ${skill} (${digest.slice(0, 12)})`,
            question: true,
            request: {
              to: approver,
              commands: [],
              description: `Publish skill ${skill}`,
              details: JSON.stringify(payload),
              target: skill,
              state: "pending",
            },
          },
        ],
      },
      proposer,
    );
    return { result: { id, digest, approver, warnings } };
  },
});

async function loadProposal(context: Context, id: string, digest: string) {
  const inbox = required(context.inbox, "Inbox is not available for skill proposals.");
  const item = await inbox.get(context.person.email.toLowerCase(), id);
  const details = item?.messages[0]?.request?.details;
  if (details === undefined) {
    throw new CommandError("not_found", "No accessible skill proposal has that ID.");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(details);
  } catch {
    throw new CommandError("invalid_input", "That Inbox item is not a skill proposal.");
  }
  if (!Value.Check(ProposalPayload, raw) || raw.digest !== digest) {
    throw new CommandError(
      "conflict",
      "The proposal digest does not match. Review the exact proposed revision before approving.",
    );
  }
  return raw;
}

async function checkProposalSubjects(
  context: Context,
  subjects: readonly SubjectRef[] | undefined,
): Promise<void> {
  const resolve = await subjectResolver(context);
  for (const ref of subjects ?? []) {
    if ((await resolve(ref)) === undefined) {
      throw new CommandError(
        "conflict",
        "A subject named by this skill proposal is no longer accessible.",
      );
    }
  }
}

export const skillApprove = defineCommand({
  name: "skill.approve",
  description:
    "Approves and publishes a skill proposal by exact proposal ID and digest. Rechecks publishing authority, subject access, and unchanged prior publication at execution. Never runs on a schedule.",
  input: Type.Object(
    {
      id: Type.String({ minLength: 1, maxLength: 120 }),
      digest: Type.String({ pattern: "^[0-9a-f]{64}$" }),
    },
    strict,
  ),
  output: Type.Object(
    {
      file: Type.String(),
      warnings: Type.Array(Type.String()),
      alreadyPublished: Type.Boolean(),
    },
    strict,
  ),
  effects: "write",
  mcp: "analyst",
  role: "editor",
  run: async ({ id, digest }, context) => {
    if (context.surface.name === "schedule") {
      throw new CommandError("forbidden", "Skill proposals cannot be approved from a schedule.");
    }
    const raw = await loadProposal(context, id, digest);
    const file = skillFile(raw.skill);
    const parsed = checkSkill(raw.skill, raw.text).skill;
    await checkProposalSubjects(context, parsed?.applies?.subjects);
    const current = await repoText(context.repoDir, file);
    if (current === raw.text) {
      return { result: { file, warnings: [], alreadyPublished: true } };
    }
    if (sha256(current ?? "") !== raw.priorHash) {
      throw new CommandError(
        "conflict",
        "The skill changed after this proposal was submitted. Submit a new proposal.",
      );
    }
    const warnings = await checkPublication(context, raw.skill, raw.text, current === undefined);
    await requireSkillAuthority(
      context,
      parsed,
      current === undefined ? undefined : checkSkill(raw.skill, current).skill,
    );
    await changeRepoFile(context, file, (before) => {
      if (sha256(before ?? "") !== raw.priorHash) {
        throw new CommandError(
          "conflict",
          "The skill changed concurrently. Review and propose again.",
        );
      }
      return {
        text: raw.text,
        message: `Approve skill ${raw.skill} (proposed by ${raw.proposer})`,
        result: null,
      };
    });
    return { result: { file, warnings, alreadyPublished: false } };
  },
});
