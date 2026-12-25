// A custom pipe's key (concept/connectors.md#the-key): entered in the same form as a preset's, with
// a field for each setting the draft's sign-in names, and bound to the draft's hosts. Its file is
// <pipe>.json in Dipper Connectors' settings folder, beside the presets' own.
import { isDeepStrictEqual } from "node:util";
import { Value } from "typebox/value";
import { hasRole } from "../access/access.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { settingTitle } from "../loads/titles.ts";
import { keyStatus } from "../sources/keys.ts";
import { CONNECTION, presetOfFile, type Preset } from "../toolkit/library.ts";
import type { KeyField } from "../toolkit/key-field.ts";
import { sourcesOf } from "../sources/setup.ts";
import { PipeName, type PipeDraft } from "./schema.ts";
import { readPublished } from "./published.ts";

/** The pipe's settings file. */
const pipeSettingsFile = (pipe: string): string => `${pipe}.json`;

/**
 * The name a pipe reading the settings file has, such as helpdesk for helpdesk.json, or
 * bigquery_vendor for the key of bigquery's connection vendor.
 */
export const pipeReading = (file: string): string => file.replace(/\.json$/u, "");

/** A pipe's key as a preset's: no schedule and no loads, with its draft's form when it has one. */
function pipePreset(pipe: string, form?: Preset["form"]): Preset {
  return {
    source: pipe,
    file: pipeSettingsFile(pipe),
    cadences: [],
    settings: [],
    loads: [],
    connections: false,
    ...(form === undefined ? {} : { form }),
  };
}

/** A pipe draft's key form: a field for each setting its sign-in names, bound to its hosts. */
function draftPreset(draft: PipeDraft): Preset {
  const fields: KeyField[] = draft.keys.map((field) => ({
    ...field,
    secret: true,
    kind: "text",
    required: true,
  }));
  return pipePreset(draft.pipe, { hosts: [...draft.hosts], fields });
}

/**
 * The library source named like the pipe, or that reads its settings file, such as bigquery for
 * bigquery_vendor, whose file is the key of bigquery's connection vendor.
 */
const libraryTaking = (presets: readonly Preset[], pipe: string): Preset | undefined =>
  presets.find((each) => each.source === pipe) ?? presetOfFile(presets, pipeSettingsFile(pipe));

/** Whether the pipe's name starts like a connection's of the source, such as bigquery_. */
const startsLikeConnection = ({ connections, file }: Preset, pipe: string): boolean =>
  connections && pipe.startsWith(file.slice(0, file.indexOf(CONNECTION)));

/**
 * Refuses a pipe named like a library source, or whose settings file one already reads. Dipper
 * Connectors also keeps every name that starts like a connection's, such as bigquery_2024, which
 * is no connection's own.
 */
export function mustNotShadow(presets: readonly Preset[], pipe: string): void {
  const taken =
    libraryTaking(presets, pipe) ?? presets.find((each) => startsLikeConnection(each, pipe));
  if (taken !== undefined) {
    throw new CommandError(
      "invalid_input",
      `${pipe} is taken by the connector library (${taken.source}, ${taken.file}). Name the pipe something else.`,
    );
  }
}

/**
 * The library's source by name, or else the draft of the client's own pipe by that name, as a
 * preset whose form draws its key form. A draft whose settings file a library source came to read
 * has none, so its key never overwrites that source's.
 */
export async function findPresetOrPipe(
  context: Context,
  presets: readonly Preset[],
  source: string,
): Promise<Preset | undefined> {
  const preset = presets.find((each) => each.source === source);
  if (preset !== undefined) {
    return preset;
  }
  if (libraryTaking(presets, source) !== undefined) {
    return undefined;
  }
  const stored = await context.draftStores?.["source.pipe"]?.get(source);
  return stored?.draft === undefined ? undefined : draftPreset(stored.draft.definition);
}

/**
 * A published pipe's key form, from the pipe's own file: a field for each setting its sign-in
 * names, bound to its hosts. Undefined for a pipe that takes no key, or whose file breaks
 * Dipper Connectors' rules, since its hosts can't be trusted.
 */
async function publishedPreset(context: Context, pipe: string): Promise<Preset | undefined> {
  if (!Value.Check(PipeName, pipe)) {
    return undefined;
  }
  const published = await readPublished(context, pipe);
  if (
    published === undefined ||
    published.problems !== undefined ||
    published.settings.length === 0
  ) {
    return undefined;
  }
  const fields: KeyField[] = published.settings.map((name) => ({
    name,
    label: settingTitle(name),
    description: `What the pipe ${pipe} signs in with. Find it in the tool's own settings.`,
    secret: true,
    kind: "text",
    required: true,
  }));
  return pipePreset(pipe, { hosts: published.hosts, fields });
}

/** Whether the person may see pipe drafts, whose hosts and fields a key form would show. */
const seesDrafts = ({ person }: Context): boolean => hasRole(person, "developer");

/**
 * Whose key a source.key command acts on: the library's source by name, or the client's own pipe,
 * from its draft for a developer and otherwise as it is published. An admin who doesn't build
 * enters a published pipe's key and learns nothing of a draft.
 */
export async function findKeyed(
  context: Context,
  presets: readonly Preset[],
  source: string,
): Promise<Preset | undefined> {
  const preset = presets.find((each) => each.source === source);
  if (preset !== undefined || libraryTaking(presets, source) !== undefined) {
    return preset;
  }
  const drafted = seesDrafts(context)
    ? await findPresetOrPipe(context, presets, source)
    : undefined;
  return drafted ?? publishedPreset(context, source);
}

/**
 * The key a client's own pipe left once its draft is gone, such as after source.pipe.remove, as a
 * preset with no form: enough to delete the key, never to enter one. Undefined when none is set,
 * or when the file is a library source's, such as bigquery_vendor.json for bigquery's connection
 * vendor, which no pipe can have. An admin who doesn't build deletes only one entered in Dipper: a
 * file an operator wrote by hand could be anything.
 */
export async function leftPipeKey(
  context: Context,
  presets: readonly Preset[],
  source: string,
): Promise<Preset | undefined> {
  if (!Value.Check(PipeName, source) || libraryTaking(presets, source) !== undefined) {
    return undefined;
  }
  const key = await keyStatus(sourcesOf(context).settingsDir, pipeSettingsFile(source));
  const theirs = key.setBy !== undefined || seesDrafts(context);
  return key.set && theirs ? pipePreset(source) : undefined;
}

function sameHosts(first: readonly string[], second: readonly string[]): boolean {
  return isDeepStrictEqual(new Set(first), new Set(second));
}

/** A draft and a published load share one file. Keep the published key usable. */
export async function protectPublishedKey(context: Context, preset: Preset): Promise<void> {
  const published = await readPublished(context, preset.source);
  if (published === undefined) {
    return;
  }
  if (
    published.problems !== undefined ||
    (published.settings.length > 0 && !sameHosts(published.hosts, preset.form?.hosts ?? []))
  ) {
    throw new CommandError(
      "conflict",
      `Check the published pipe ${preset.source} before replacing its key. Use a different pipe name to change hosts while the published pipe still uses this key.`,
    );
  }
}

/**
 * Refuses a check or a publish until the pipe's key is set for the draft's hosts, so the key never
 * goes to a host its person didn't confirm. Changing a host means entering the key again.
 */
export async function mustHaveKeyFor(context: Context, draft: PipeDraft): Promise<void> {
  if (draft.keys.length === 0) {
    return;
  }
  const key = await keyStatus(sourcesOf(context).settingsDir, pipeSettingsFile(draft.pipe));
  if (!key.set) {
    throw new CommandError(
      "invalid_input",
      `${draft.pipe} has no key yet. Show its form with source.key.form; the person enters it there.`,
    );
  }
  if (!sameHosts(key.hosts ?? [], draft.hosts)) {
    throw new CommandError(
      "invalid_input",
      `${draft.pipe}'s key was entered for other hosts than the draft's. Show its form with source.key.form so the person enters it again for these hosts.`,
    );
  }
}
