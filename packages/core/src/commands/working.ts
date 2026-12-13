import Type from "typebox";
import { defineCommand } from "../command.ts";
import { strict } from "../strict.ts";
import {
  WorkingKey,
  WorkingNote,
  WorkingNotes,
  SaveWorking,
  ChangeWorking,
  ResumeWorking,
} from "../notes/working-schema.ts";
import {
  workingList,
  resumeWorking,
  saveWorking,
  editWorking,
  removeWorking,
} from "../notes/working.ts";
const base = { role: "viewer", mcp: false } as const;
export const workingCommands = [
  defineCommand({
    ...base,
    name: "working.save",
    description:
      "Keeps a private unfinished investigation from this chat for seven days. Use only a next check, an optional date and the specific evidence IDs you used, including every relevant metric. Never save preferences or conclusions.",
    input: SaveWorking,
    output: WorkingKey,
    effects: "write",
    chatOnly: true,
    run: async (input, ctx) => ({ result: await saveWorking(ctx, input) }),
  }),
  defineCommand({
    ...base,
    name: "working.list",
    description: "Lists your unexpired working notes with readable evidence in Personal.",
    input: Type.Object({}, strict),
    output: WorkingNotes,
    effects: "read",
    agent: false,
    run: async (_, ctx) => ({ result: await workingList(ctx) }),
  }),
  defineCommand({
    ...base,
    name: "working.resume",
    description:
      "Reopens your provisional lead by topic or exact version on request. Check the evidence again before drawing any conclusion. If several match, choose one in Personal.",
    input: ResumeWorking,
    output: WorkingNote,
    effects: "read",
    run: async (input, ctx) => ({ result: await resumeWorking(ctx, input) }),
  }),
  defineCommand({
    ...base,
    name: "working.edit",
    description:
      "Changes your next check and optional date. The original evidence and seven-day expiry stay fixed.",
    input: ChangeWorking,
    output: WorkingKey,
    effects: "write",
    run: async (input, ctx) => ({ result: await editWorking(ctx, input) }),
  }),
  defineCommand({
    ...base,
    name: "working.remove",
    description: "Deletes your private working note immediately. Leaves the conversation alone.",
    input: WorkingKey,
    output: WorkingKey,
    effects: "write",
    run: async (input, ctx) => Promise.resolve({ result: removeWorking(ctx, input) }),
  }),
];
