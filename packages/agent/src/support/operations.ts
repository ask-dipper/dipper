// Server half of the local agent. Only the server touches client files or
// constructs command contexts. Nothing here can start a run or choose a model.
import { commandsFor, failure, maskContacts, skillsFor, type Context } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { checkFiles, keepFiles } from "../attachments/csv-files.ts";
import { CsvFile, MAX_FILES } from "../browser.ts";
import { skillBlock } from "../conversations/skill-run.ts";
import { promptContent } from "../prompt-content.ts";
import { FileRefused } from "../errors.ts";
import { previewForWorkspace } from "./write-preview.ts";

const Skill = Type.Object({ name: Type.String(), hasText: Type.Boolean() });
const Files = Type.Object({ files: Type.Array(CsvFile, { maxItems: MAX_FILES }) });

async function saveFiles(as: Context, input: unknown) {
  if (!as.origin || !Value.Check(Files, input)) {
    return null;
  }
  try {
    const notes = await keepFiles(
      as.attachedFiles,
      { ...as.origin, person: as.person.email },
      checkFiles(input.files),
    );
    return notes.map((note) => ({ ...note, text: maskContacts(note.text) }));
  } catch (error) {
    if (error instanceof FileRefused) {
      return failure("invalid_file", error.message);
    }
    throw error;
  }
}

/** Only prompts and UI metadata needed by the signed-in person's local agent. */
export async function supportOperation(
  as: Context,
  name: string,
  input: unknown,
): Promise<unknown> {
  switch (name) {
    case "__profile": {
      const { email, role, support, admin, groups } = as.person;
      const commands = commandsFor(as);
      return {
        email,
        role,
        support,
        admin,
        groups,
        timezone: as.timezone,
        weekStart: as.weekStart,
        web: as.web !== undefined,
        dagster: as.loads !== undefined,
        sandbox: as.sandbox !== undefined,
        lakeMoves: commands.some((command) => command.name === "lake.move.preview"),
        estimates: commands.some((command) => command.name === "source.table.estimate"),
      };
    }
    case "__prompt": {
      const content = promptContent(as);
      return { brand: await content.brand(), skills: await content.skills() };
    }
    case "__skill": {
      if (!Value.Check(Skill, input)) {
        return null;
      }
      const skill = (await skillsFor(as)).find((each) => each.name === input.name);
      return skill === undefined ? null : skillBlock(skill, input.hasText);
    }
    case "__shown":
      return previewForWorkspace(as, input);
    case "__files":
      return saveFiles(as, input);
    default:
      return failure("unknown_command", "Unknown developer chat request.");
  }
}
