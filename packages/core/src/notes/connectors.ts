import type { Context } from "../command.ts";
import { CommandError, invalidInput } from "../errors.ts";
import { connectorTitle } from "../loads/titles.ts";
import { readClientYaml } from "../loads/current.ts";
import { parseClientYaml } from "../sources/client-yaml.ts";
import { installedSources, type Staging } from "../sources/library.ts";
import { fieldOf, type FieldRef } from "./health-schema.ts";
import type { NoteContext } from "./objects.ts";
import { notes } from "./records.ts";
import { noteDetail } from "./access.ts";
import type { NoteDetail } from "./schema.ts";
import { checkNote } from "./write.ts";

interface Connector {
  id: string;
  title: string;
  version: unknown[];
  sources: string[];
  active: number;
  fields: FieldRef[];
}
function columns(staging: Staging | undefined, source: string): FieldRef[] {
  return Object.entries(staging?.by_source[source] ?? {}).flatMap(([table, fields]) =>
    fields.map((f) => ({ source, table, column: f.name })),
  );
}
/** No key files. Keep settings out of note and search results. Only the digest is retained. */
async function definitions(ctx: Context): Promise<Connector[]> {
  if (ctx.sources === undefined) {
    return [];
  }
  const [{ presets, staging }, text] = await Promise.all([
    installedSources(ctx.sources),
    readClientYaml(ctx),
  ]);
  const yaml = parseClientYaml(text ?? "{}");
  const result = new Map<string, Connector>();
  for (const preset of presets) {
    if (preset.connector === undefined) {
      continue;
    }
    const id = `connector:${preset.connector}`;
    const row: Connector = result.get(id) ?? {
      id,
      title: connectorTitle(preset.connector),
      version: [],
      sources: [],
      active: 0,
      fields: [],
    };
    const source = preset.source;
    const path = ["sources", source];
    const enabled = yaml.hasIn(path);
    const block: unknown = yaml.getIn(path);
    row.sources.push(source);
    row.version.push([preset, enabled, block, staging?.by_source[source]]);
    if (enabled) {
      row.active += 1;
      row.fields.push(...columns(staging, source));
    }
    result.set(id, row);
  }
  return [...result.values()];
}
export async function connectors(ctx: Context): Promise<Connector[]> {
  try {
    return await definitions(ctx);
  } catch (error) {
    // Without a readable contract, fail closed for these homes. Personal Context still works.
    if (
      error instanceof CommandError &&
      ["not_set_up", "upstream", "invalid_input"].includes(error.code)
    ) {
      return [];
    }
    throw error;
  }
}

export function checkField(ctx: NoteContext, target: { id: string; version: number }): NoteDetail {
  const note = noteDetail(ctx, notes.find(ctx, target.id));
  const ref = fieldOf(note);
  const fields = ctx.objects.get(note.home)?.fields;
  if (!ref || !fields) {
    throw invalidInput(
      "Only an exact connector field reference can be checked automatically. Confirm other claims with a person.",
    );
  }
  if (note.status === "Disputed") {
    throw invalidInput("Only a person can resolve a dispute. Review the contrary evidence.");
  }
  const match = fields.some(
    (f) => f.source === ref.source && f.table === ref.table && f.column === ref.column,
  );
  const evidence = match
    ? "The installed Pipelines contract lists this column and the source is enabled. This checks the declaration only, not whether rows arrived."
    : "The source is off or the installed Pipelines contract no longer lists this field.";
  return checkNote(ctx, { ...target, evidence }, match ? "Verified" : "Disputed");
}
