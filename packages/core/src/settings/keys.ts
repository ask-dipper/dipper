// The workspace's settings, one by one, made from the schemas the files are checked against
// (concept/settings.md#every-setting-is-a-command): each key of dipper.config.yaml, and each
// workspace key of client.yaml that Pipelines' contract publishes. A key added to either is listed
// and can be set at once. SAID only adds what a schema can't say, and a key it leaves out still
// works, for admins.
import Type, { IsObject, type TSchema } from "typebox";
import { Value } from "typebox/value";
import type { Person } from "../access/access.ts";
import { DEFAULT_FAILURES } from "../alerts/decide.ts";
import { mayRun } from "../command.ts";
import { ClientConfigFile, DEFAULT_PRIMARY_MODEL } from "../context.ts";
import { CLIENT_YAML } from "../loads/client-yaml.ts";

export const CONFIG_FILE = "dipper.config.yaml";

export type SettingsFile = typeof CONFIG_FILE | typeof CLIENT_YAML;

/** Who may change a setting. Dipper's support account may change any that can be changed. */
export type SettingRole = "admin" | "developer" | "admin or developer";

const GATES = {
  admin: { role: "viewer", admin: true },
  developer: { role: "developer" },
  "admin or developer": { role: "developer", orAdmin: true },
} as const;

export const mayChange = (person: Person, by: SettingRole): boolean =>
  person.support || mayRun(person, GATES[by]);

interface Said {
  readonly about: string;
  readonly by: SettingRole;
  /** What holds while the file doesn't set it. */
  readonly unset?: unknown;
  /** Why no command changes it. */
  readonly fixed?: string;
  /** What to know once it has changed. */
  readonly after?: string;
}

export interface Setting extends Said {
  /** Its dotted path in the file, such as usage.ceiling. */
  readonly key: string;
  readonly file: SettingsFile;
  /** What it may be. Undefined for a client.yaml key only Pipelines knows, which Dagster checks. */
  readonly schema?: TSchema;
}

const RESTART = "The in-app agent uses it once Dipper's web server next starts.";
const model = (about: string, unset?: unknown): Said => ({
  about,
  by: "admin or developer",
  after: RESTART,
  ...(unset === undefined ? {} : { unset }),
});
const layer = (named: string): Said => ({
  about: `The folders under the dbt project's model path that hold ${named}.`,
  by: "developer",
});

/** What a schema can't say of each setting: who changes it, and what holds until someone does. */
export const SAID: Readonly<Record<string, Said>> = {
  timezone: {
    about: "The reporting time zone, for a workspace without Pipelines.",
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
    about: "The metrics on Home until a person chooses their own.",
    by: "admin or developer",
    unset: [],
  },
  "home.refresh": {
    about: "When Home's numbers are read again, as a cron line in the workspace's time zone.",
    by: "admin or developer",
    unset: "5 0 * * *",
  },
  "models.primary": model("The AI model the in-app agent runs on.", DEFAULT_PRIMARY_MODEL),
  "models.fast": model("The cheaper AI model for simple conversations and dynamic summaries."),
  "models.fallback": model("The AI model a run moves to when the primary one fails."),
  "models.overview": model("The AI model that titles and sums up conversations."),
  "models.thinking": model("How long the primary model thinks until a person chooses."),
  "models.fast_thinking": model("How long the fast model thinks until a person chooses."),
  "models.router.sample_rate": model("The share of new conversations routed, from 0 to 1.", 1),
  "models.router.threshold": model(
    "How sure routing must be that a question is hard before it goes to the primary model, from 0 to 1.",
    0.5,
  ),
  "skills.off": {
    about: "The built-in skills this workspace doesn't offer. skill.switch changes one at a time.",
    by: "admin or developer",
    unset: [],
  },
  "dbt_layers.staging": { ...layer("staging models"), unset: ["staging"] },
  "dbt_layers.intermediate": { ...layer("intermediate models"), unset: ["intermediate"] },
  "dbt_layers.marts": { ...layer("marts"), unset: ["marts"] },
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
    by: "admin",
  },
  "usage.ceiling": {
    about: "The AI model use in US dollars a month at which new chat runs stop.",
    by: "admin",
  },
  version: {
    about: "The version of client.yaml's format.",
    by: "developer",
    fixed: "It says which format the file is in, and changes only with Pipelines itself.",
  },
  client: {
    about: "The client's name in Pipelines.",
    by: "developer",
    fixed: "It names this client's stack, which is set up once under that name.",
  },
  warehouse: {
    about: "The kind of warehouse Pipelines loads into.",
    by: "developer",
    fixed:
      "Everything loaded is in this warehouse, and another one would start empty. lake.move.preview prepares a DuckLake's move to a bucket or back.",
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
      "How many days of snapshots a DuckLake keeps for time travel. Lowering it deletes the older ones for good at the next nightly maintenance.",
    by: "developer",
    unset: 7,
  },
  "alerts.slack.dagster_url": {
    about: "Dagster's address, which a Slack message about a failed run links to.",
    by: "developer",
  },
};

/** What each of client.yaml's workspace settings may be. Pipelines publishes only their names. */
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

/** What client.yaml may set beside its sources and pipes, by the names Pipelines publishes. */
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
  return keys.map((key) => settingOf(key, CLIENT_YAML, CLIENT_YAML_VALUES[key]));
}
