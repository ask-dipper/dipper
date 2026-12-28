// The workspace's settings, one by one, made from the schemas the files are checked against
// (concept/settings.md#every-setting-is-a-command): each key of dipper.config.yaml, and each
// workspace key of client.yaml that Dipper Connectors' contract publishes. A key added to either is listed
// and can be set at once. SAID only adds what a schema can't say, and a key it leaves out still
// works, for admins.
import Type, { IsObject, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { DEFAULT_FAST_MODEL, DEFAULT_PRIMARY_MODEL } from "../ai/settings-file.ts";
import { ClientConfigFile, DEFAULT_FAILURES } from "../client-config/file.ts";
import { DEFAULT_DISCOVERY } from "../discovery/settings.ts";
import { CONFIG_FILE } from "../client-config/edit.ts";
import type { Context } from "../command.ts";
import { mayRun } from "../calls/command.ts";
import type { Surface } from "../calls/caller.ts";
import { CLIENT_YAML } from "../loads/client-yaml.ts";

export type SettingsFile = typeof CONFIG_FILE | typeof CLIENT_YAML;

/** Who may change a setting. Dipper's support account may change any that can be changed. */
export type SettingRole = "admin" | "developer" | "admin or developer" | "Dipper's host";

const GATES = {
  admin: { role: "viewer", admin: true },
  developer: { role: "developer" },
  "admin or developer": { role: "developer", orAdmin: true },
} as const;

/**
 * Whether the call comes from the host's own machine, where the file could be edited anyway: the
 * CLI running on it, never one signed in from elsewhere.
 */
const onHostMachine = (surface: Surface): boolean =>
  surface.name === "cli" && (surface.via === "process" || surface.via === "operator");

export const mayChange = (
  { person, surface }: Pick<Context, "person" | "surface">,
  by: SettingRole,
): boolean =>
  person.support || (by === "Dipper's host" ? onHostMachine(surface) : mayRun(person, GATES[by]));

interface Said {
  readonly about: string;
  readonly by: SettingRole;
  /** What holds while the file doesn't set it. */
  readonly unset?: unknown;
  /** The command that changes it, where it needs more than a value: a key, a price, a person. */
  readonly with?: string;
  /** Why no command changes it. */
  readonly fixed?: string;
  /** What to know once it has changed. */
  readonly after?: string;
}

export interface Setting extends Said {
  /** Its dotted path in the file, such as usage.ceiling. */
  readonly key: string;
  readonly file: SettingsFile;
  /** What it may be. Undefined for a client.yaml key only Dipper Connectors knows, which Dagster checks. */
  readonly schema?: TSchema;
}

const model = (about: string, rest: Partial<Said> = {}): Said => ({
  about,
  by: "admin",
  after: "Dipper uses it from the next message.",
  ...rest,
});
const MODELS = { with: "ai.models.set" };
const LIMITS = { by: "admin", with: "usage.limits.set" } as const;
const layer = (named: string): Said => ({
  about: `The folders under the dbt project's model path that hold ${named}.`,
  by: "developer",
});

/** What a schema can't say of each setting: who changes it, and what holds until someone does. */
export const SAID: Readonly<Record<string, Said>> = {
  timezone: {
    about: "The reporting time zone, for a workspace without Dipper Connectors.",
    by: "developer",
    after:
      "A calendar cube, and any SQL that names the old zone, keeps it until it is changed too.",
  },
  week_start: {
    about: "The first day of a week in dates and charts.",
    by: "admin or developer",
    unset: "monday",
  },
  theme: {
    about:
      "The theme file with the chart palette. theme.palette.set changes the palette in it, and makes one where there is none.",
    by: "admin",
  },
  "home.metrics": {
    about: "Starting numbers for new desktops until an admin saves a team layout.",
    by: "admin or developer",
    unset: [],
  },
  "home.refresh": {
    about: "When Home's numbers are read again, as a cron line in the workspace's time zone.",
    by: "admin or developer",
    unset: "5 0 * * *",
  },
  "models.enabled": model("Whether AI chat is on once a regular model is set up.", MODELS),
  "models.primary": model("The regular AI model, which answers most questions.", {
    ...MODELS,
    unset: DEFAULT_PRIMARY_MODEL,
  }),
  "models.fast": model("The cheaper AI model for simple questions and dynamic summaries.", {
    ...MODELS,
    unset: DEFAULT_FAST_MODEL,
  }),
  "models.fallback": model(
    "The backup AI model. No run moves to it yet, and its provider can't be removed while it is named.",
  ),
  "models.thinking": model("How long the regular model thinks before it answers.", MODELS),
  "models.fast_thinking": model("How long the fast model thinks before it answers.", MODELS),
  "models.router.sample_rate": model(
    "The share of new conversations whose first message may go to the fast model, from 0 to 1. ai.models.set turns this on and off.",
    { unset: 1 },
  ),
  "models.router.threshold": model(
    "How sure Jev must be that a question is hard before it goes to the regular model, from 0 to 1.",
    { unset: 0.5 },
  ),
  ai_providers: {
    about:
      "The AI providers admins added or gave another address, by ID. ai.provider.remove takes one out. Keys are never here.",
    by: "admin",
    with: "ai.provider.save",
  },
  "skills.off": {
    about: "The built-in skills this workspace doesn't offer. skill.switch changes one at a time.",
    by: "admin or developer",
    unset: [],
  },
  "dbt_layers.staging": { ...layer("staging models"), unset: ["staging"] },
  "dbt_layers.intermediate": { ...layer("intermediate models"), unset: ["intermediate"] },
  "dbt_layers.marts": { ...layer("marts"), unset: ["marts"] },
  "chat.sharing": {
    about:
      "Whether people can invite coworkers into their chats with Dipper. Turning it off closes each shared chat to everyone but its owner at once.",
    by: "admin",
    unset: true,
    after: "Turning it on again gives people back the chats they were in.",
  },
  connection_names: {
    about: "What people call each connection of a source, wherever its loads and key are shown.",
    by: "developer",
    with: "source.connection.name.set",
    unset: {},
  },
  "alerts.quiet.start": {
    about: "When the hours begin in which no alert's check runs, such as 22:00.",
    by: "admin or developer",
  },
  "alerts.quiet.end": {
    about: "When the hours end in which no alert's check runs, such as 06:00.",
    by: "admin or developer",
  },
  "alerts.failures.intraday": {
    about:
      "How many failed runs in a row before the owner hears, for an alert that runs more than once a day.",
    by: "admin or developer",
    unset: DEFAULT_FAILURES.intraday,
  },
  "alerts.failures.daily": {
    about:
      "How many failed runs in a row before the owner hears, for an alert that runs daily or less.",
    by: "admin or developer",
    unset: DEFAULT_FAILURES.daily,
  },
  "alerts.failures.pause_after_days": {
    about: "How many days of only failures before an alert pauses.",
    by: "admin or developer",
    unset: DEFAULT_FAILURES.pauseAfterDays,
  },
  "usage.fair_use": {
    about:
      "The AI model use in US dollars a month that the workspace's plan includes. Use above it is recorded as overage.",
    by: "Dipper's host",
  },
  "usage.ceiling": {
    about: "The AI model use in US dollars a month at which the agent stops for everyone.",
    ...LIMITS,
  },
  "usage.per_person": {
    about: "The AI model use in US dollars a month at which the agent stops for each person.",
    ...LIMITS,
  },
  "usage.people": {
    about: "The people with a monthly limit of their own, in US dollars, by email.",
    ...LIMITS,
  },
  "discovery.enabled": {
    about:
      "Whether private pattern discovery is available for people who opt in. Turning it off hides suggestions without changing individual consent.",
    by: "admin",
    unset: DEFAULT_DISCOVERY.enabled,
  },
  "discovery.min_count": {
    about:
      "How many distinct repetitions of the same work are needed inside the window before Dipper suggests a skill or routine.",
    by: "admin",
    unset: DEFAULT_DISCOVERY.minCount,
  },
  "discovery.window_days": {
    about:
      "How many days of post-consent activity Dipper looks back across when detecting repeated work (up to 90 days).",
    by: "admin",
    unset: DEFAULT_DISCOVERY.windowDays,
  },
  "discovery.require_cadence": {
    about:
      "When false, repetition alone suggests a skill and regular timing suggests a routine. When true, only patterns with a regular time cadence are suggested.",
    by: "admin",
    unset: DEFAULT_DISCOVERY.requireCadence,
  },
  "discovery.cadence_min_match": {
    about:
      "Minimum share of occurrences (0.5 to 1) that must match a discovered time cadence to suggest a routine.",
    by: "admin",
    unset: DEFAULT_DISCOVERY.cadenceMinMatch,
  },
  "discovery.cadence_hour_spread": {
    about:
      "Maximum local hour spread for occurrences to count as happening at the same time of day.",
    by: "admin",
    unset: DEFAULT_DISCOVERY.cadenceHourSpread,
  },
  "discovery.kinds": {
    about: "Which suggestion kinds the workspace offers: skill, routine, or both.",
    by: "admin",
    unset: [...DEFAULT_DISCOVERY.kinds],
  },
  "discovery.ai_clustering": {
    about:
      "Whether to use the fast AI model to group semantically similar workflows beyond exact activity fingerprints.",
    by: "admin",
    unset: DEFAULT_DISCOVERY.aiClustering,
  },
  version: {
    about: "The version of client.yaml's format.",
    by: "developer",
    fixed: "It says which format the file is in, and changes only with Dipper Connectors itself.",
  },
  client: {
    about: "The client's name in Dipper Connectors.",
    by: "developer",
    fixed: "It names this client's stack, which is set up once under that name.",
  },
  warehouse: {
    about: "The kind of warehouse Dipper Connectors loads into.",
    by: "developer",
    fixed:
      "Everything loaded is in this warehouse, and another one would start empty. A host moves a DuckLake to a bucket or back with Dipper Connectors' lake-cutover.",
  },
  reporting_time_zone: {
    about: "The time zone of every date and schedule in the workspace.",
    by: "developer",
    after: "A calendar cube keeps the old zone until it is changed too.",
  },
  "dbt.build_after_loads": {
    about: "Whether the dbt project builds by itself once loads have changed raw data.",
    by: "developer",
    unset: false,
  },
  "ducklake.time_travel_days": {
    about:
      "How many days of snapshots a DuckLake or MotherDuck keeps for time travel. Lowering it deletes the older ones for good at the next nightly maintenance.",
    by: "developer",
    unset: 7,
  },
  "alerts.slack.dagster_url": {
    about: "Dagster's address, which a Slack message about a failed run links to.",
    by: "developer",
  },
};

/** What each of client.yaml's workspace settings may be. Dipper Connectors publishes only their names. */
const CLIENT_YAML_VALUES: Readonly<Record<string, TSchema>> = {
  version: Type.Integer(),
  client: Type.String(),
  warehouse: Type.String(),
  reporting_time_zone: Type.String({
    description: "A time zone's IANA name, such as America/New_York.",
  }),
  "dbt.build_after_loads": Type.Boolean(),
  "ducklake.time_travel_days": Type.Integer({ minimum: 1 }),
  "alerts.slack.dagster_url": Type.String({ pattern: "^https?://\\S+$" }),
};

/** Only offer new controls when the installed connector contract advertises them. */
const PUBLISHED_ONLY: Readonly<Record<string, TSchema>> = {
  "dbt.full_refresh_after_history": Type.Boolean({
    description:
      "After a successful history load, refresh incremental models from scratch. Off by default. Check cost and protect standard incremental archives with full_refresh: false. Other incremental and custom models require a review and meta: {history_rebuildable: true}. No automatic retry.",
    default: false,
  }),
};

/** The parts of client.yaml with commands of their own: source.*, load.*, and source.pipe.*. */
const OWN_COMMANDS = new Set(["sources", "pipes"]);

function descriptionOf(schema: TSchema | undefined): string | undefined {
  const described = Type.Object({ description: Type.String() });
  const plain: unknown = schema;
  return Value.Check(described, plain) ? plain.description : undefined;
}

function settingOf(key: string, file: SettingsFile, schema: TSchema | undefined): Setting {
  const said: Said = SAID[key] ?? {
    about: descriptionOf(schema) ?? `${key} in ${file}.`,
    by: file === CLIENT_YAML ? "developer" : "admin",
    ...(schema !== undefined && "default" in schema ? { unset: schema.default } : {}),
  };
  return { key, file, ...said, ...(schema === undefined ? {} : { schema }) };
}

/** Every value a schema's object holds, however deep, by its dotted path. */
function leavesOf(schema: TSchema, path: readonly string[] = []): [string, TSchema][] {
  return IsObject(schema)
    ? Object.entries(schema.properties).flatMap(([name, inner]) => leavesOf(inner, [...path, name]))
    : [[path.join("."), schema]];
}

/** Every setting of dipper.config.yaml. */
export const CONFIG_SETTINGS: readonly Setting[] = leavesOf(ClientConfigFile).map(([key, schema]) =>
  settingOf(key, CONFIG_FILE, schema),
);

/** What client.yaml may set beside its sources and pipes, by the names Dipper Connectors publishes. */
function publishedKeys(settings: Readonly<Record<string, readonly string[]>>, at = ""): string[] {
  return (settings[at] ?? [])
    .filter((name) => at !== "" || !OWN_COMMANDS.has(name))
    .flatMap((name) => {
      const key = at === "" ? name : `${at}.${name}`;
      return Object.hasOwn(settings, key) ? publishedKeys(settings, key) : [key];
    });
}

/** Every workspace setting of client.yaml: those the contract publishes, or the ones Dipper knows. */
export function clientYamlSettings(
  published: Readonly<Record<string, readonly string[]>> | undefined,
): Setting[] {
  const keys = published === undefined ? Object.keys(CLIENT_YAML_VALUES) : publishedKeys(published);
  return keys.map((key) =>
    settingOf(key, CLIENT_YAML, CLIENT_YAML_VALUES[key] ?? PUBLISHED_ONLY[key]),
  );
}
