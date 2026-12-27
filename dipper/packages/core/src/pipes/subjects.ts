// Both owners configure their load installations in the same client.yaml.
// Read it once and prepare a single edit for presets and published pipes.
import { parseDocument, type Document } from "yaml";
import { builds, hasRole } from "../access/access.ts";
import type { Context } from "../command.ts";
import { ifRefused } from "../errors.ts";
import { readClientYaml } from "../loads/current.ts";
import type { RepoChange } from "../repo/files.ts";
import type { SubjectEntry } from "../repo/subject.ts";
import {
  installationAt,
  installationSubject,
  prepareInstallations,
  type Installation,
} from "../sources/subjects.ts";
import { clientBlocks, parseClientYaml } from "../toolkit/client-yaml.ts";
import { readLibrary, type Preset } from "../toolkit/library.ts";
import { isConnectionName } from "../toolkit/placement.ts";
import { publishedPipes } from "./published.ts";

// During source.add use the exact text and library the locked change validated.
// No additional file reads: anchored pipes still count for duplicate checks,
// but cannot themselves be the target of adding a preset.
interface AddedPreset {
  readonly text: string;
  readonly presets: readonly Preset[];
}

async function presetsFor(context: Context, added?: AddedPreset): Promise<readonly Preset[]> {
  if (added !== undefined) {
    return added.presets;
  }
  return context.sources === undefined
    ? []
    : readLibrary(context.sources).catch(ifRefused<Preset[]>([], "not_set_up", "upstream"));
}

async function installations(
  context: Context,
  doc: Document,
  added?: AddedPreset,
): Promise<Installation[]> {
  const blocks = clientBlocks(doc);
  const presets = await presetsFor(context, added);
  const entries: Installation[] = [];
  const developer = hasRole(context.person, "developer");
  for (const source of blocks.namesUnder(["sources"])) {
    const named = presets.find((each) => each.source === source)?.connections;
    const path = ["sources", source];
    entries.push(...installationAt(doc, path, named === false, developer));
    if (named !== false) {
      for (const connection of blocks.namesUnder(path)) {
        const configured = named === true && isConnectionName(connection);
        entries.push(...installationAt(doc, [...path, connection], configured, developer));
      }
    }
  }
  const pipes = blocks.namesUnder(["pipes"]);
  const published = new Set(
    added === undefined && pipes.length > 0 ? await publishedPipes(context) : [],
  );
  for (const name of pipes) {
    entries.push(
      ...installationAt(doc, ["pipes", name], published.has(name), builds(context.person)),
    );
  }
  return entries;
}

export async function sourceSubjects(
  context: Context,
  added?: AddedPreset,
): Promise<SubjectEntry[]> {
  const text = added?.text ?? (await readClientYaml(context));
  if (text === undefined) {
    return [];
  }
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    return [];
  }
  const entries = await installations(context, doc, added);
  return entries.map(installationSubject);
}

export async function prepareSourceSubjects(context: Context): Promise<RepoChange[]> {
  const text = await readClientYaml(context);
  if (text === undefined) {
    return [];
  }
  return prepareInstallations(text, await installations(context, parseClientYaml(text)));
}
