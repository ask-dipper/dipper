// settings.list, settings.get, and settings.set (concept/settings.md#every-setting-is-a-command):
// every key of dipper.config.yaml, and client.yaml's own settings beside its sources and pipes,
// made from the schemas the files are checked against (settings/keys.ts).
import Type, { type Static } from "typebox";
import { defineCommand, type Context } from "../command.ts";
import {
  fixedBecause,
  readSettings,
  changeSettings,
  settingNamed,
  valueOf,
} from "../settings/change.ts";
import { mayChange, type Setting } from "../settings/keys.ts";
import { NOTHING } from "../strict.ts";

/** Who may read the settings. Each setting says who changes it. */
const FOR_SETTINGS = {
  role: "developer",
  orAdmin: true,
  orSupport: true,
  mcp: "developer",
} as const;

const Key = Type.String({
  description: "The setting's dotted name, as settings.list gives it, such as usage.ceiling.",
});

const SettingEntry = Type.Object({
  key: Key,
  file: Type.String({ description: "The file in the client repo that holds it." }),
  about: Type.String({ description: "What it does." }),
  value: Type.Optional(
    Type.Unknown({ description: "What the file sets it to. Left out where the file doesn't." }),
  ),
  unset: Type.Optional(Type.Unknown({ description: "What holds while the file doesn't set it." })),
  by: Type.String({ description: "Who may change it, beside Dipper's support account." }),
  canChange: Type.Boolean({ description: "Whether you may change it now." }),
  with: Type.Optional(
    Type.String({ description: "The command that changes it, where settings.set doesn't." }),
  ),
  fixed: Type.Optional(Type.String({ description: "Why nobody can change it now." })),
});

function entryOf(
  context: Context,
  setting: Setting,
  files: Parameters<typeof valueOf>[1],
): Static<typeof SettingEntry> {
  const { key, file, about, by, unset, with: command } = setting;
  const value = valueOf(setting, files);
  const fixed = fixedBecause(setting, files);
  return {
    key,
    file,
    about,
    ...(value === undefined ? {} : { value }),
    ...(unset === undefined ? {} : { unset }),
    by,
    canChange: fixed === undefined && mayChange(context, by),
    ...(command === undefined ? {} : { with: command }),
    ...(fixed === undefined ? {} : { fixed }),
  };
}

export const settingsList = defineCommand({
  name: "settings.list",
  description:
    "Lists every setting of the workspace: the week start, time zone, theme, Home's default numbers and refresh, AI models, providers and monthly limits, switched-off skills, alert hours and failure limits, dbt layers, and Dipper Connectors' own settings. Each comes with what it does, its value now, what holds without one, and who may change it. A source's own settings are in source.list. Admins, developers, and Dipper's support account only.",
  input: NOTHING,
  output: Type.Object({ settings: Type.Array(SettingEntry) }),
  effects: "read",
  ...FOR_SETTINGS,
  run: async (_input, context) => {
    const { settings, files } = await readSettings(context);
    return { result: { settings: settings.map((each) => entryOf(context, each, files)) } };
  },
});

export const settingsGet = defineCommand({
  name: "settings.get",
  description:
    "Returns one setting of the workspace, as settings.list lists it, with what its value may be. Admins, developers, and Dipper's support account only.",
  input: Type.Object({ key: Key }, { additionalProperties: false }),
  output: Type.Object({
    ...SettingEntry.properties,
    takes: Type.Optional(Type.Unknown({ description: "What its value may be, as a JSON Schema." })),
  }),
  effects: "read",
  ...FOR_SETTINGS,
  example: { key: "home.refresh" },
  run: async ({ key }, context) => {
    const { settings, files } = await readSettings(context);
    const setting = settingNamed(settings, key);
    const { schema } = setting;
    return {
      result: {
        ...entryOf(context, setting, files),
        ...(schema === undefined ? {} : { takes: schema }),
      },
    };
  },
});

export const settingsSet = defineCommand({
  name: "settings.set",
  description:
    "Changes settings of the workspace, one or several of one file, and commits the change as the person. Everyone in the workspace gets it. null takes a setting out, so what holds without one does again. The whole file is checked first, and nothing is saved if any of it is wrong. A setting in client.yaml is also loaded by Dagster, and put back if Dagster refuses it. settings.list says who may change each, and which command changes the few this one doesn't, such as ai.models.set and usage.limits.set. Returns each setting that changed, before and after.",
  guidance:
    "Use when someone asks to change a workspace setting, such as the week start, a default Home number, or when alerts stay quiet. Read settings.get first for what the value may be, say what it is now and who it affects, and ask. For Linear load and build incidents, confirm alerts.linear.team_id with the developer. The host mounts the key. Never ask for it in chat. Settings that only work together, such as alerts.quiet.start and alerts.quiet.end, go in one call. Never tell anyone to edit dipper.config.yaml or client.yaml.",
  input: Type.Object(
    {
      settings: Type.Record(Type.String(), Type.Unknown(), {
        minProperties: 1,
        description:
          'Each setting\'s new value by its dotted name, such as { "week_start": "sunday" }. null takes it out.',
      }),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({
    file: Type.String({ description: "The file the settings are in." }),
    changed: Type.Array(
      Type.Object({
        key: Key,
        before: Type.Optional(Type.Unknown({ description: "Left out where it wasn't set." })),
        after: Type.Optional(Type.Unknown({ description: "Left out where it was taken out." })),
      }),
      { description: "The settings that changed. Empty when each had its value already." },
    ),
    next: Type.Optional(Type.String({ description: "What to know now, in words." })),
  }),
  effects: "write",
  ...FOR_SETTINGS,
  example: { settings: { "alerts.quiet.start": "22:00", "alerts.quiet.end": "06:00" } },
  run: async ({ settings }, context) => ({ result: await changeSettings(context, settings) }),
});
