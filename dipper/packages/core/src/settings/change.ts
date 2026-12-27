// Reads and changes the workspace's settings (concept/settings.md#every-setting-is-a-command). A
// change writes one file, checks the whole file as Dipper and Dipper Connectors would read it, and commits
// as the person. client.yaml goes through Dagster too, and back as it was when Dagster refuses it.
import { isDeepStrictEqual } from "node:util";
import Type from "typebox";
import type { Document } from "yaml";
import { Value } from "typebox/value";
import { accessNames, DIPPER_GROUP } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { aroundModels, checkBackup } from "./ai.ts";
import { CONFIG_FILE, editClientConfig } from "../client-config/edit.ts";
import type { Context } from "../command.ts";
import { clientSettingsOf, isTimeZone, type ClientConfig } from "../client-config/file.ts";
import { loadMeta } from "../cube/client.ts";
import { CommandError } from "../errors.ts";
import { homeMetricProblems } from "../home/tile.ts";
import { CLIENT_YAML } from "../loads/client-yaml.ts";
import { changeLoadConfiguration } from "../loads/configuration.ts";
import { readClientYaml } from "../loads/current.ts";
import { reloadAll } from "../loads/reload.ts";
import { listed } from "../listed.ts";
import { repoText } from "../repo/files.ts";
import { describeErrors } from "../schema/describe.ts";
import { switchedOffReports } from "../skills/switch.ts";
import { clientBlocks, type ClientBlocks } from "../toolkit/client-yaml.ts";
import { readClientSettings } from "../toolkit/library.ts";
import { validateTheme } from "../theme/load.ts";
import {
  clientYamlSettings,
  CONFIG_SETTINGS,
  mayChange,
  type Setting,
  type SettingRole,
  type SettingsFile,
} from "./keys.ts";
import { setValues, withValues } from "../repo/yaml-edit.ts";

/** Both files as they are, and every setting they may hold. */
export interface Settings {
  readonly settings: readonly Setting[];
  readonly files: Readonly<Record<SettingsFile, string | undefined>>;
}

export async function readSettings(context: Context): Promise<Settings> {
  const [config, clientYaml, published] = await Promise.all([
    repoText(context.repoDir, CONFIG_FILE),
    readClientYaml(context),
    context.sources === undefined ? undefined : readClientSettings(context.sources),
  ]);
  return {
    settings: [
      ...CONFIG_SETTINGS,
      ...(clientYaml === undefined ? [] : clientYamlSettings(published)),
    ],
    files: { [CONFIG_FILE]: config, [CLIENT_YAML]: clientYaml },
  };
}

/** Sources and pipes load by the reporting day, so a new zone would split what they loaded. */
const loadsAnything = (blocks: ClientBlocks): boolean =>
  ["sources", "pipes"].some((path) => blocks.namesUnder([path]).length > 0);

const KEEPS_SNAPSHOTS: readonly unknown[] = ["ducklake", "motherduck"];

const FIXED: Readonly<Record<string, (files: Settings["files"]) => string | undefined>> = {
  timezone: (files) =>
    files[CLIENT_YAML] === undefined
      ? undefined
      : "This workspace's time zone is client.yaml's reporting_time_zone.",
  reporting_time_zone: (files) =>
    loadsAnything(clientBlocks(files[CLIENT_YAML]))
      ? "Sources that are on have loaded their days in this time zone, and another one would split those days. It can change only while no source or pipe is on."
      : undefined,
  "ducklake.time_travel_days": (files) =>
    KEEPS_SNAPSHOTS.includes(clientBlocks(files[CLIENT_YAML]).value(["warehouse"]))
      ? undefined
      : "Only DuckLake and MotherDuck keep snapshots, and this workspace's warehouse is neither.",
};

/** Why nobody can change the setting now, or undefined. */
export const fixedBecause = (
  { key, fixed }: Setting,
  files: Settings["files"],
): string | undefined => fixed ?? FIXED[key]?.(files);

export const valueOf = ({ key, file }: Setting, files: Settings["files"]): unknown =>
  clientBlocks(files[file] ?? "").value(key.split("."));

/** One setting by its key. A mapping's name says which settings it holds. */
export function settingNamed(settings: readonly Setting[], key: string): Setting {
  const found = settings.find((each) => each.key === key);
  if (found !== undefined) {
    return found;
  }
  const under = settings.filter((each) => each.key.startsWith(`${key}.`)).map((each) => each.key);
  if (under.length > 0) {
    throw new CommandError("invalid_input", `${key} holds ${listed(under)}. Name each one.`);
  }
  const own = /^(sources|pipes)(\.|$)/u.test(key)
    ? " source.set and source.table.set change a source's settings, load.schedule.apply its schedule."
    : "";
  throw new CommandError(
    "not_found",
    `There is no setting ${key}.${own} settings.list lists them all.`,
  );
}

/** One change: null takes the setting out of the file, so what holds without it does again. */
type Given = Readonly<Record<string, unknown>>;

function checkValue({ key, schema }: Setting, value: unknown): void {
  if (value !== null && schema !== undefined && !Value.Check(schema, value)) {
    throw new CommandError("invalid_input", `${key}: ${describeErrors(schema, value)}`);
  }
}

const WHO: Readonly<Record<SettingRole, string>> = {
  admin: "an admin",
  developer: "a developer",
  "admin or developer": "an admin or a developer",
  "Dipper's host": "whoever hosts Dipper, with the CLI on its machine",
};

function mustBeOpen(setting: Setting, files: Settings["files"]): void {
  const fixed = fixedBecause(setting, files);
  if (fixed !== undefined) {
    throw new CommandError("conflict", `${setting.key} can't be changed. ${fixed}`);
  }
  if (setting.with !== undefined) {
    throw new CommandError("conflict", `${setting.with} changes ${setting.key}, not settings.set.`);
  }
}

function asked(context: Context, { settings, files }: Settings, given: Given): Setting[] {
  const chosen = Object.entries(given).map(([key, value]) => {
    const setting = settingNamed(settings, key);
    mustBeOpen(setting, files);
    if (!mayChange(context, setting.by)) {
      throw new CommandError(
        "forbidden",
        `Changing ${key} is for ${WHO[setting.by]}, or Dipper's support account.`,
      );
    }
    checkValue(setting, value);
    return setting;
  });
  if (new Set(chosen.map(({ file }) => file)).size > 1) {
    throw new CommandError(
      "invalid_input",
      `These settings are in two files, ${CONFIG_FILE} and ${CLIENT_YAML}. Change each file's in a call of its own.`,
    );
  }
  return chosen;
}

interface Changed {
  readonly key: string;
  readonly before?: unknown;
  readonly after?: unknown;
}

/** The changes that change something, against the file's text as it is under the lock. */
function changesIn(chosen: readonly Setting[], given: Given, files: Settings["files"]): Changed[] {
  return chosen.flatMap((setting) => {
    mustBeOpen(setting, files);
    const before = valueOf(setting, files);
    const after = given[setting.key] ?? undefined;
    return isDeepStrictEqual(before, after)
      ? []
      : [
          {
            key: setting.key,
            ...(before === undefined ? {} : { before }),
            ...(after === undefined ? {} : { after }),
          },
        ];
  });
}

const valuesOf = (changed: readonly Changed[], which: "before" | "after") =>
  new Map(changed.map((each) => [each.key, each[which]]));

const messageOf = (changed: readonly Changed[]): string =>
  `Change ${changed.map(({ key }) => key).join(", ")}`;

/** The settings both files give together, or a refusal in the files' readers' own words. */
function readable(files: Settings["files"]): ClientConfig {
  try {
    return clientSettingsOf(files[CONFIG_FILE] ?? "", files[CLIENT_YAML]);
  } catch (error) {
    // The files' readers throw plain errors in their own words, for a file someone edited.
    if (error instanceof Error) {
      throw new CommandError("invalid_input", error.message, { cause: error });
    }
    throw error;
  }
}

const Names = Type.Array(Type.String());

async function homeProblems(context: Context, names: readonly string[]): Promise<string[]> {
  if (names.length === 0) {
    return [];
  }
  const { groups } = accessNames(await readAccessFile(context.repoDir));
  return homeMetricProblems(await loadMeta(context.cube, [...groups, DIPPER_GROUP]), names);
}

/** Checks what the changed settings name elsewhere: a theme file, metrics, skills. */
async function mustBeReal(
  context: Context,
  { theme, homeMetrics }: ClientConfig,
  doc: Document,
  keys: ReadonlySet<string>,
): Promise<void> {
  const off: unknown = clientBlocks(doc.toString()).value(["skills", "off"]);
  const problems = [
    ...(keys.has("theme") ? await validateTheme(context.repoDir, theme) : []).flatMap(
      (report) => report.problems,
    ),
    ...(keys.has("home.metrics") ? await homeProblems(context, homeMetrics) : []),
    ...(keys.has("skills.off")
      ? switchedOffReports(Value.Check(Names, off) ? off : [])
      : []
    ).flatMap((report) => report.problems),
  ];
  if (problems.length > 0) {
    throw new CommandError("invalid_input", problems.join(" "));
  }
}

/** Refuses a model setting while chat is off, which it would turn on, and a backup that can't run. */
async function checkModels(
  context: Context,
  doc: Document,
  config: ClientConfig,
  changed: readonly Changed[],
): Promise<void> {
  if (config.models === undefined && changed.some(({ key }) => key.startsWith("models."))) {
    throw new CommandError(
      "conflict",
      "Choose the regular model first, with ai.models.set, which turns chat on.",
    );
  }
  const backup = changed.find(({ key }) => key === "models.fallback")?.after;
  if (typeof backup === "string") {
    await checkBackup(context, doc, config, backup);
  }
}

async function changeConfig(
  context: Context,
  chosen: readonly Setting[],
  given: Given,
): Promise<Changed[]> {
  const models = aroundModels(context);
  const edit = async (doc: Document, config: ClientConfig) => {
    const files = {
      [CONFIG_FILE]: await repoText(context.repoDir, CONFIG_FILE),
      [CLIENT_YAML]: await readClientYaml(context),
    };
    const changed = changesIn(chosen, given, files);
    await checkModels(context, doc, config, changed);
    setValues(doc, valuesOf(changed, "after"));
    // `models` with nothing in it still says that chat is on, with Dipper's default.
    if (config.models !== undefined && !doc.has("models")) {
      doc.set("models", doc.createNode({}));
    }
    await mustBeReal(
      context,
      readable({ ...files, [CONFIG_FILE]: doc.toString() }),
      doc,
      new Set(changed.map(({ key }) => key)),
    );
    return { message: messageOf(changed), result: changed };
  };
  return editClientConfig(context, edit, models);
}

function mustKnow(context: Context, chosen: readonly Setting[]): void {
  const unknown = chosen.find(({ schema }) => schema === undefined);
  if (unknown !== undefined && context.loads === undefined) {
    throw new CommandError(
      "not_set_up",
      `Only Dipper Connectors knows what ${unknown.key} may be, and there is no Dagster here to check it. Set DIPPER_DAGSTER_URL.`,
    );
  }
}

function mustBeZone(given: Given): void {
  const zone = given["reporting_time_zone"];
  if (typeof zone === "string" && !isTimeZone(zone)) {
    throw new CommandError("invalid_input", `There is no time zone named ${zone}.`);
  }
}

async function changeClientYaml(
  context: Context,
  chosen: readonly Setting[],
  given: Given,
): Promise<Changed[]> {
  mustKnow(context, chosen);
  mustBeZone(given);
  let changed: Changed[] = [];
  await changeLoadConfiguration(
    context,
    async (before) => {
      const files = {
        [CONFIG_FILE]: await repoText(context.repoDir, CONFIG_FILE),
        [CLIENT_YAML]: before,
      };
      changed = changesIn(chosen, given, files);
      if (before === undefined || changed.length === 0) {
        return { text: before, message: "", result: undefined };
      }
      const text = withValues(before, CLIENT_YAML, valuesOf(changed, "after"));
      readable({ ...files, [CLIENT_YAML]: text });
      const old = valuesOf(changed, "before");
      return {
        text,
        message: messageOf(changed),
        result: {
          undo: (now) => (now === undefined ? now : withValues(now, CLIENT_YAML, old)),
          message: `Put ${changed.map(({ key }) => key).join(", ")} back: Dagster couldn't load the change`,
          reload: async (runner) => reloadAll(runner, () => true),
          restored: "Dipper put the settings back as they were.",
        },
      };
    },
    async (runner) => {
      if (changed.length === 0) {
        return { result: true };
      }
      const outcome = await reloadAll(runner, () => true);
      return outcome.ok ? { result: true } : { reason: outcome.reason };
    },
    "Dagster couldn't load the change",
  );
  return changed;
}

/** What to know once the settings have changed, in words. */
function nextOf(context: Context, chosen: readonly Setting[], changed: readonly Changed[]) {
  const keys = new Set(changed.map(({ key }) => key));
  const said = chosen.filter(({ key }) => keys.has(key));
  const waits =
    context.loads === undefined && said.some(({ file }) => file === CLIENT_YAML)
      ? ["Dagster isn't set up here, so it reads the change when it next starts."]
      : [];
  return [...new Set([...waits, ...said.flatMap(({ after }) => after ?? [])])].join(" ");
}

/** What a change did: each setting that changed, the file, and what to know next. */
export async function changeSettings(
  context: Context,
  given: Given,
): Promise<{ file: SettingsFile; changed: Changed[]; next?: string }> {
  const chosen = asked(context, await readSettings(context), given);
  const file = chosen[0]?.file ?? CONFIG_FILE;
  const change = file === CLIENT_YAML ? changeClientYaml : changeConfig;
  const changed = await change(context, chosen, given);
  if (changed.some(({ key }) => key === "chat.sharing")) {
    await context.conversations?.sharingChanged();
  }
  const next = nextOf(context, chosen, changed);
  return { file, changed, ...(next === "" ? {} : { next }) };
}
