// Server half of the local agent. Only the server touches client files or
// constructs command contexts. Nothing here can start a run or choose a model.
import { failure, maskContacts, mayRun, skillsFor, type Context } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { checkFiles, keepFiles } from "../attachments/csv-files.ts";
import { CsvFile, MAX_FILES } from "../browser.ts";
import { skillBlock, skillsSection } from "../conversations/skill-run.ts";
import { shownOf } from "../hooks/wordings.ts";
import { brandContext } from "../sections/brand.ts";
import { FileRefused } from "../errors.ts";
import { offered } from "./commands.ts";

const Skill = Type.Object({ name: Type.String(), hasText: Type.Boolean() });
const Change = Type.Object({ name: Type.String(), input: Type.Object({}) });
const Files = Type.Object({ files: Type.Array(CsvFile, { maxItems: MAX_FILES }) });

async function preview(as: Context, input: unknown) {
  if (!Value.Check(Change, input)) {
    return null;
  }
  const command = offered(input.name, input.input);
  if (!command || !mayRun(as.person, command) || !Value.Check(command.input, input.input)) {
    return null;
  }
  const { title, sheets, summary } = await shownOf(as, input.name, input.input);
  return { title, summary, sheets: sheets === undefined ? undefined : [...sheets] };
}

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
      return {
        email,
        role,
        support,
        admin,
        groups,
        timezone: as.timezone,
        web: as.web !== undefined,
      };
    }
    case "__prompt":
      return { brand: await brandContext(as), skills: skillsSection(await skillsFor(as)) };
    case "__skill": {
      if (!Value.Check(Skill, input)) {
        return null;
      }
      const skill = (await skillsFor(as)).find((each) => each.name === input.name);
      return skill === undefined ? null : skillBlock(skill, input.hasText);
    }
    case "__shown":
      return preview(as, input);
    case "__files":
      return saveFiles(as, input);
    default:
      return failure("unknown_command", "Unknown developer chat request.");
  }
}
