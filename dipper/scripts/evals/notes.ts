// The company notes an eval case plants: written and published by a person before anyone asks, in
// memory, so no case needs a database or leaves one behind.
import {
  contextFor,
  memoryStores,
  runCommand,
  type Config,
  type Context,
  type Surface,
} from "@dipper/core";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { memoryNotes } from "../../packages/core/src/test/memory-notes.ts";

export const PlantedNote = Type.Object(
  {
    /** Who wrote it, from Acme's access.yaml. */
    by: Type.String({ pattern: "^[^@\\s]+@[^@\\s]+$" }),
    title: Type.String({ minLength: 1 }),
    aliases: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { minItems: 1 })),
    text: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);
export type PlantedNote = Static<typeof PlantedNote>;

const WEB: Surface = { name: "web", via: "session" };
const ADMIN = "maya@acme.com";
const Draft = Type.Object({ id: Type.String(), revision: Type.String() });

/** What a case's contexts read its notes from. Nothing for a case with none, which keeps no notes. */
export async function plantedNotes(
  config: Config,
  planted: readonly PlantedNote[] = [],
): Promise<Pick<Context, "notes" | "signsIn">> {
  if (planted.length === 0) {
    return {};
  }
  const notes = memoryNotes();
  const stores = {
    ...memoryStores(
      (error) => {
        throw error;
      },
      { testAudit: true },
    ),
    notes,
  };
  const run = async (email: string, command: string, input: unknown): Promise<unknown> => {
    const context = {
      ...(await contextFor(config, email, WEB, { stores })),
      signsIn: true,
    };
    const reply = await runCommand(command, input, context);
    if (!reply.ok) {
      throw new Error(`${command}: ${reply.error.message}`);
    }
    return reply.result;
  };
  try {
    await run(ADMIN, "subject.initialize", {});
    for (const { by, ...words } of planted) {
      const { id, revision } = Value.Parse(Draft, await run(by, "note.create", words));
      await run(by, "note.publish", { id, revision });
    }
  } finally {
    await stores.close();
  }
  // A note belongs to a person, so it needs sign-in, which an eval has no secret for.
  return { notes, signsIn: true };
}
