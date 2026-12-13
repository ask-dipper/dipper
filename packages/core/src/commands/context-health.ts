import Type from "typebox";
import { defineCommand } from "../command.ts";
import { strict } from "../strict.ts";
import { NoteDetail, NoteHome, NoteTarget } from "../notes/schema.ts";
import {
  Acknowledge,
  FieldRefs,
  HealthEntries,
  HealthFilter,
  needsReview,
} from "../notes/health-schema.ts";
import { checkField } from "../notes/connectors.ts";
import { health, markReviewed } from "../notes/health.ts";
import { noteContext } from "../notes/objects.ts";
import { writeContext } from "../notes/operation.ts";

export const healthCommands = [
  defineCommand({
    name: "note.health",
    description:
      "Lists current Context health issues, including stale and disputed evidence, unverified notes, broken links, private proposals and notes preserved after a deletion. A review or digest never renews evidence or authorizes a change.",
    input: HealthFilter,
    output: HealthEntries,
    role: "viewer",
    effects: "read",
    mcp: false,
    run: async (filter, ctx) => ({
      result: health(await noteContext(ctx)).filter((row) => needsReview(row, filter)),
    }),
  }),
  defineCommand({
    name: "note.review",
    description:
      "Acknowledges a preserved note after checking its restrictions or clears a broken link notice. Does not verify evidence or change access.",
    input: Acknowledge,
    output: Type.Object({ reviewed: Type.Boolean() }, strict),
    role: "viewer",
    effects: "write",
    mcp: false,
    run: async (input, ctx) => {
      await writeContext(ctx, (scope) => {
        markReviewed(scope, input);
      });
      return { result: { reviewed: true } };
    },
  }),
  defineCommand({
    name: "note.fields",
    description:
      "Lists field references available for a repeatable check on sources enabled under this connector, from the installed Pipelines contract. Never reads rows.",
    input: Type.Object({ home: NoteHome }, strict),
    output: FieldRefs,
    role: "developer",
    effects: "read",
    mcp: false,
    run: async ({ home }, ctx) => ({
      result: [...((await noteContext(ctx)).objects.get(home)?.fields ?? [])],
    }),
  }),
  defineCommand({
    name: "note.check",
    description:
      "Checks an exact connector field reference against the installed contract and enabled sources. Success verifies this one declaration. Failure disputes it. Only a person can confirm business rules or settle disputes.",
    input: Type.Object(NoteTarget, strict),
    output: NoteDetail,
    role: "developer",
    effects: "write",
    mcp: false,
    run: async (input, ctx) => ({
      result: await writeContext(ctx, (scope) => checkField(scope, input)),
    }),
  }),
];
