// All write-permission question wording (concept/commands.md, "The in-app agent asks before a
// write"): command-specific wordings (delegating large domain tables to access-wording.ts and
// load-wording.ts), generic write questions, app.set setting verbs, recurring routine creation
// questions, and batch questions for code runs and ask_together.
import {
  CommandError,
  commands,
  commandGroup,
  DEFAULT_HOME_DAYS,
  DRAFT_KINDS,
  draftPublishApproval,
  draftsIn,
  findApp,
  listed,
  removeSummary,
  type Context,
  type RunAsk,
} from "@dipper/core";
import { remoteShown, type AgentContext } from "../support/context.ts";
import { Value } from "typebox/value";
import type { Question } from "../browser.ts";
import { ACCESS_WORDINGS } from "./access-wording.ts";
import {
  createWorkbookWording,
  refreshWorkbookWording,
  editWorkbookWording,
  warehouseRequests,
} from "./workbook-wording.ts";
import {
  ALLOW,
  batchQuestion,
  CREATE_AND_TEST,
  CREATE_ONLY,
  fieldsOf,
  type Worded,
  type Wording,
} from "./approval.ts";
import { LOAD_WORDINGS, publishWording } from "./load-wording.ts";

/** What the person sees of the thing a write is about: its title, and what it changes or deletes. */
export interface Shown {
  readonly title: string | undefined;
  readonly summary: string | undefined;
  readonly sheets?: ReadonlyMap<string, string>;
}

/** What the metrics become, or nothing when the input leaves them as they are. */
function metricsWords(metrics: unknown): string | undefined {
  if (metrics === null) {
    return "Shows the workspace's metrics again.";
  }
  return Array.isArray(metrics)
    ? `Shows ${listed(metrics.filter((each) => typeof each === "string"))}, in that order.`
    : undefined;
}

/** What the days become, or nothing when the input leaves them as they are. */
function rangeWords(range: unknown): string | undefined {
  if (range === null) {
    return `Covers the last ${String(DEFAULT_HOME_DAYS)} completed days again.`;
  }
  const fields = fieldsOf(range);
  if (fields.size === 0) {
    return undefined;
  }
  const [unit, count] = [String(fields.get("unit")), String(fields.get("count"))];
  const current = fields.get("current") === true ? ` and this ${unit} so far` : "";
  return `Covers the last ${count} completed ${unit}s${current}.`;
}

/** The wording for home.set. */
const homeWording: Worded = (input) => {
  const fields = fieldsOf(input);
  const parts = [metricsWords(fields.get("metrics")), rangeWords(fields.get("range"))];
  return {
    question: "Change your Home?",
    allowing: [
      ...parts.filter((part) => part !== undefined),
      "Only you see it. Takes effect straight away.",
    ].join(" "),
  };
};

/**
 * An issue for the Dipper team, as its own text: the person reads the title and the body as they
 * will be sent, not as the call's input.
 */
const issueWording: Worded = (input) => {
  const fields = fieldsOf(input);
  const text = [fields.get("title"), fields.get("body")].filter((each) => typeof each === "string");
  return {
    question: "File this issue with the Dipper team?",
    allowing: [...text, "Goes to Dipper's GitHub."].join("\n\n"),
  };
};

/** Deleting a removed dbt model's leftover table, which can't be undone. */
const dbtCleanupWording: Worded = (input) => ({
  question: `Delete the leftover warehouse table for ${String(fieldsOf(input).get("model"))}?`,
  allowing:
    "This permanently deletes the removed model’s leftover table or view. Dipper checks that nothing still reads it. No files change.",
});

/** Every command with words of its own. Any other write gets the plain question. */
const WORDINGS = new Map<string, (input: unknown, shown?: Shown) => Wording | undefined>([
  ...Object.entries(LOAD_WORDINGS),
  ...Object.entries(ACCESS_WORDINGS),
  ["home.set", homeWording],
  ["app.workbook.create", createWorkbookWording],
  ["app.workbook.edit", editWorkbookWording],
  ["app.workbook.refresh", refreshWorkbookWording],
  ["feedback.file", issueWording],
  ["dbt.cleanup", dbtCleanupWording],
  ["draft.publish", publishWording],
]);

const INPUTS = new Map(commands.map((command) => [command.name, command.input]));

/** The command's own wording for this input, or undefined for the plain write question. */
export function wordingOf(name: string, input: unknown, shown?: Shown): Wording | undefined {
  const worded = WORDINGS.get(name);
  const schema = INPUTS.get(name);
  return worded === undefined || schema === undefined || !Value.Check(schema, input)
    ? undefined
    : worded(input, shown);
}

/** The commands with words of their own, for the test that each still exists. */
export const WORDED = [...WORDINGS.keys()];

const SEVERAL_SETTINGS = "Change the settings of";

/** The setting each input key changes, where a setting takes two keys. */
const SETTING: Readonly<Record<string, string>> = { color: "icon", groups: "visibility" };

const SETTING_VERBS: Readonly<Record<string, string>> = {
  title: "Rename",
  description: "Change the description of",
  icon: "Change the icon of",
  visibility: "Change who can see",
  owner: "Change the owner of",
};

/** A setting whose question says its value: the value that turns it off, and the verb either way. */
interface SaidSetting {
  readonly off: false | null;
  readonly offVerb: string;
  readonly onVerb?: string;
}

const SAID_SETTINGS: Readonly<Record<string, SaidSetting>> = {
  archived: { off: false, offVerb: "Restore", onVerb: "Archive" },
  locked: { off: false, offVerb: "Unlock", onVerb: "Lock" },
  description: { off: null, offVerb: "Remove the description of" },
};

/** The verb that says the setting's value, where one does. */
function saidVerb(setting: string, value: unknown): string | undefined {
  const said = SAID_SETTINGS[setting];
  if (said === undefined) {
    return undefined;
  }
  return value === said.off ? said.offVerb : said.onVerb;
}

/** The verb app.set's input asks with, and whether it already says the value it sets. */
function settingVerb(input: unknown): { readonly verb: string; readonly says: boolean } {
  const fields = fieldsOf(input);
  const settings = new Set(
    [...fields.keys()].filter((key) => key !== "app").map((key) => SETTING[key] ?? key),
  );
  const [setting] = settings;
  if (settings.size !== 1 || setting === undefined) {
    return { verb: SEVERAL_SETTINGS, says: false };
  }
  const said = saidVerb(setting, fields.get(setting));
  if (said !== undefined) {
    return { verb: said, says: true };
  }
  return { verb: SETTING_VERBS[setting] ?? SEVERAL_SETTINGS, says: false };
}

/** What a command does in its group, such as publish for app.publish, or the whole name when it has no dot. */
function actionOf(name: string): string {
  const dot = name.indexOf(".");
  return dot === -1 ? name : name.slice(dot + 1);
}

/** What the commands people know by name do, as a verb, by the command's name or its action. */
const VERBS: Readonly<Record<string, string>> = {
  "pin.add": "Pin",
  "pin.remove": "Unpin",
  restore_version: "Discard the draft's changes and restore an earlier version of",
  discard: "Discard the draft of",
  "draft.discard": "Discard the draft of",
  "access.publish": "Change who sees",
  "join.add": "Add a join from",
  "join.remove": "Remove a join from",
  "view.publish": "Publish",
  "view.remove": "Remove",
  "snapshot.remove": "Remove",
  "seed.remove": "Remove",
  "routine.grant.revoke": "Revoke a permission from",
};

/** What a draft.* question calls the thing a kind of draft is of, such as Cube view. */
const DRAFTED: ReadonlyMap<string, string> = new Map(
  DRAFT_KINDS.map(({ noun, singular }) => [noun, singular]),
);

/** What the command does, as a verb, such as "Publish" for app.publish. */
function verbOf(name: string): string {
  const action = actionOf(name);
  const words = action.replaceAll(/[._]/g, " ");
  return VERBS[name] ?? VERBS[action] ?? words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The thing a write changes and the input key that names it. A pin names an app or a hub by its own
 * key, which the input gives.
 */
function writeTarget(
  name: string,
  input?: unknown,
): { readonly label: string; readonly key: string } {
  if (name === "routine.create") {
    return { label: "routine", key: "name" };
  }
  if (name.startsWith("routine.")) {
    return { label: "routine", key: "id" };
  }
  if (name.startsWith("pin.")) {
    const noun = [...fieldsOf(input)].some(([key]) => key === "hub") ? "hub" : "app";
    return { label: noun, key: noun };
  }
  if (name.startsWith("draft.")) {
    return { label: "draft", key: "name" };
  }
  if (name === "model.rename") {
    return { label: "model", key: "name" };
  }
  if (name.startsWith("dbt.snapshot.")) {
    return { label: "dbt snapshot", key: "snapshot" };
  }
  if (name.startsWith("dbt.seed.")) {
    return { label: "dbt seed", key: "seed" };
  }
  if (name.startsWith("cube.view.")) {
    return { label: "Cube view", key: "view" };
  }
  const group = commandGroup(name);
  return { label: group, key: group };
}

/**
 * "Publish the Cube view sales?" or "Rename the metric orders.count?", from a draft.* command or
 * model.rename, the kind of thing, and its name.
 */
function kindAsking(name: string, kind: string, target: string): string {
  if (name === "model.rename") {
    return `${verbOf(name)} the ${kind} ${target}?`;
  }
  if (kind === "cube.access") {
    return name === "draft.publish"
      ? `Change who sees the cube ${target}?`
      : `${verbOf(name)} ${DRAFTED.get(kind) ?? kind} ${target}?`;
  }
  return `${verbOf(name)} the ${DRAFTED.get(kind) ?? kind} ${target}?`;
}

/** "Archive Weekly sales?", from the command's name and the thing its input names. */
function asking(name: string, input: unknown, title: string | undefined): string {
  const { label, key } = writeTarget(name, input);
  const verb = name === "app.set" ? settingVerb(input).verb : verbOf(name);
  if (key === "app" && title !== undefined) {
    return `${verb} ${title}?`;
  }
  const fields = fieldsOf(input);
  const target = fields.get(key);
  const kind = fields.get("kind");
  const kinded = name.startsWith("draft.") || name === "model.rename";
  if (kinded && typeof kind === "string" && typeof target === "string") {
    return kindAsking(name, kind, target);
  }
  return typeof target === "string" ? `${verb} the ${label} ${target}?` : `${verb}: ${name}?`;
}

/**
 * Other fields the question leaves out: discard counters, and the kind and the value the question's
 * own words already state.
 */
const UNSHOWN: Readonly<Record<string, readonly string[]>> = {
  "app.discard": ["version"],
  "app.restore_version": ["replace", "version"],
  "draft.discard": ["kind", "version"],
  "draft.publish": ["kind"],
  "model.rename": ["kind"],
};

/** What else the input holds, such as `title "Weekly revenue"`, so the person sees all they allow. */
function details(name: string, input: unknown): string {
  const unshown = [writeTarget(name, input).key, ...(UNSHOWN[name] ?? [])];
  if (draftPublishApproval(name, input) !== undefined) {
    unshown.push("version");
  }
  if (name === "app.set" && settingVerb(input).says) {
    unshown.push(...Object.keys(SAID_SETTINGS));
  }
  const rest = [...fieldsOf(input)].filter(([key]) => !unshown.includes(key));
  const parts = rest.map(([key, value]) => `${key.replaceAll("_", " ")} ${JSON.stringify(value)}`);
  return parts.length === 0 ? "" : `With ${parts.join(", ")}. `;
}

/** Use app and sheet names only when the person can see them. */
async function appNames(as: Context, input: unknown): Promise<Pick<Shown, "title" | "sheets">> {
  const id = fieldsOf(input).get("app");
  if (typeof id !== "string") {
    return { title: undefined };
  }
  try {
    const { title, workbook } = await findApp(as, id);
    return workbook === undefined
      ? { title }
      : { title, sheets: new Map(workbook.sheets.map((sheet) => [sheet.id, sheet.name])) };
  } catch (error) {
    if (error instanceof CommandError) {
      return { title: undefined };
    }
    throw error;
  }
}

/**
 * What the draft changes, when the call publishes one at the version it names, or what a remove
 * deletes, when its question says so, such as a dbt snapshot's history. A draft that moved past
 * that version has no summary: the publish is refused, so nothing of it goes live.
 */
export async function publishSummary(
  as: AgentContext,
  name: string,
  input: unknown,
): Promise<string | undefined> {
  if ("workspace" in as) {
    return (await remoteShown(as.workspace, name, input)).summary;
  }
  const together = draftsIn(name, input);
  if (together !== undefined) {
    const lines = await Promise.all(together.map(async (one) => publishSummary(as, name, one)));
    const read = lines.filter((line) => line !== undefined);
    return read.length === lines.length ? read.map((line) => `- ${line}`).join("\n") : undefined;
  }
  const approval = draftPublishApproval(name, input);
  if (approval === undefined) {
    return removeSummary(as, name, input);
  }
  const fields = fieldsOf(input);
  const version = fields.get("version");
  const named = fields.get(writeTarget(name).key);
  return typeof version === "number" && typeof named === "string"
    ? approval.summary(as, named, version)
    : undefined;
}

/** Resolves the app title and publish/remove summary shown in a write's permission card. */
export async function shownOf(as: AgentContext, name: string, input: unknown): Promise<Shown> {
  if ("workspace" in as) {
    return remoteShown(as.workspace, name, input);
  }
  return {
    ...(await appNames(as, input)),
    summary: await publishSummary(as, name, input),
  };
}

/** "the metric orders.paid_share", for a draft whose changes can't be read. */
function draftNamed(draft: unknown): string {
  const fields = fieldsOf(draft);
  const kind = fields.get("kind");
  const named = fields.get("name");
  const what = typeof kind === "string" ? (DRAFTED.get(kind) ?? kind) : "draft";
  return `the ${what} ${typeof named === "string" ? named : ""}`.trimEnd();
}

/**
 * Several drafts that draft.publish puts in one commit: what each changes, or its kind and name
 * when a draft moved past the version named, which core then refuses.
 */
function togetherWording(drafts: readonly unknown[], summary: string | undefined): Wording {
  const lines = summary ?? drafts.map((draft) => `- ${draftNamed(draft)}`).join("\n");
  return {
    question: `Publish these ${String(drafts.length)} drafts together?`,
    allowing: `${lines}\n\nDipper publishes them in one commit, or none of them if any can't run.`,
  };
}

/** A write: what it does, to what, and with what. */
function writeWording(name: string, input: unknown, { title, summary }: Shown): Wording {
  const together = draftsIn(name, input);
  if (together !== undefined) {
    return togetherWording(together, summary);
  }
  const changes = summary === undefined ? "" : `${summary} `;
  return {
    question: asking(name, input, title),
    allowing: `${changes}${details(name, input)}Takes effect straight away.`,
  };
}

/** The question Dipper asks before a write or external command. */
export function writeQuestion(name: string, input: unknown, shown: Shown): Question {
  const { question, allowing } = wordingOf(name, input, shown) ?? writeWording(name, input, shown);
  const warehouse = name === "app.workbook.edit" ? warehouseRequests(input) : undefined;
  return {
    header: "Permission",
    ...(warehouse ? { warehouse } : {}),
    question,
    options: [
      { label: ALLOW, description: allowing },
      { label: "Don't allow", description: "Don't run it." },
    ],
  };
}

/** The question Dipper asks before creating a recurring routine. */
export function routineCreateQuestion(name: string, input: unknown): Question {
  return {
    header: "Permission",
    question: asking(name, input, undefined),
    options: [
      {
        label: CREATE_AND_TEST,
        description: `${details(name, input)}Creates the routine, opens its conversation, and runs it now so you can verify it and grant permissions.`,
      },
      {
        label: CREATE_ONLY,
        description: "Creates the routine on its schedule without running it now.",
      },
      { label: "Don't allow", description: "Don't create it." },
    ],
  };
}

/** The things a batch question counts, as in "Publish these 12 apps?". */
const COUNTED = new Set([
  "app",
  "hub",
  ...DRAFT_KINDS.filter((kind) => kind.batchable !== undefined).map((kind) => kind.singular),
]);

/** "Publish these 12 apps?" when every call does the same to one kind of thing, else a count. */
function batchWording(asks: readonly RunAsk[]): string {
  const count = String(asks.length);
  const [first] = asks;
  const name = first?.command ?? "";
  const { label } = writeTarget(name, first?.input);
  const same = asks.every(
    ({ command, input }) => command === name && writeTarget(command, input).label === label,
  );
  return same && COUNTED.has(label)
    ? `${verbOf(name)} these ${count} ${label}s?`
    : `Make these ${count} changes?`;
}

const EFFECT = "Takes effect straight away.";
const AFTER = "Each takes effect straight away, one by one.";

/** What a change's own question says under Allow, a sentence each, without the words all share. */
function sentencesOf(question: Question): string[] {
  const allowing = (question.options[0]?.description ?? "").replace(EFFECT, "").trim();
  return allowing === "" ? [] : allowing.split(/(?<=[.!?])\s+/);
}

/**
 * One question for changes the agent asked about together (tools/ask-together.ts). Each line holds
 * what the change's own question would say, so the person sees all they allow, such as whether a
 * history load reloads days it has. What every line would repeat is said once, after the list.
 */
export async function togetherQuestion(
  as: AgentContext,
  asks: readonly RunAsk[],
): Promise<Question> {
  const own = await Promise.all(
    asks.map(async ({ command, input }) =>
      writeQuestion(command, input, await shownOf(as, command, input)),
    ),
  );
  const said = own.map(sentencesOf);
  const shared = (said[0] ?? []).filter((each) => said.every((other) => other.includes(each)));
  const lines = own.map(({ question }, index) => {
    const rest = (said[index] ?? []).filter((each) => !shared.includes(each));
    return [question.replace(/\?$/, rest.length === 0 ? "" : "."), ...rest].join(" ");
  });
  return batchQuestion({
    question: batchWording(asks),
    lines,
    after: [...shared, AFTER].join(" "),
    none: "Run none of them.",
  });
}

/** The one question for a code run's changes, each named as its own question would name it. */
export async function runQuestion(as: AgentContext, asks: readonly RunAsk[]): Promise<Question> {
  const shown = async ({ command, input }: RunAsk): Promise<Shown> => {
    if (asks.length === 1) {
      return shownOf(as, command, input);
    }
    const names =
      "workspace" in as
        ? await remoteShown(as.workspace, command, input)
        : await appNames(as, input);
    return { ...names, summary: undefined };
  };
  const [only] = asks;
  if (only !== undefined && asks.length === 1) {
    return writeQuestion(only.command, only.input, await shown(only));
  }
  const named = await Promise.all(
    asks.map(async (ask) => writeQuestion(ask.command, ask.input, await shown(ask)).question),
  );
  return batchQuestion({
    question: batchWording(asks),
    lines: named.map((each) => each.replace(/\?$/, "")),
    after: AFTER,
    none: "Run none of them.",
  });
}
