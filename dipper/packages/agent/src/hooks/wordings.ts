// All write-permission question wording (concept/commands.md, "The in-app agent asks before a
// write"): command-specific wordings (delegating large domain tables to access-wording.ts and
// load-wording.ts), generic write questions, app.set setting verbs, recurring routine creation
// questions, and batch questions for code runs and run_command batches.
import {
  buildsOn,
  callOf,
  commandDefinition,
  scheduleInWords,
  TaskCall,
  DRAFT_KINDS,
  draftsIn,
  exactCall,
  listed,
  routineAction,
  type RunAsk,
  fieldsOf,
  APPLY,
} from "@dipper/core";
import type { AgentContext, WritePreview } from "../runtime.ts";
import {
  InboxProposal,
  proposedActions,
  Audience,
  audienceText,
  cronOf,
  PlainSchedule,
  Preset,
  presetName,
} from "@dipper/core/browser";
import { Value } from "typebox/value";
import type { Question } from "../browser.ts";
import { HOME_WORDINGS } from "./home-wording.ts";
import { ACCESS_WORDINGS } from "./access-wording.ts";
import {
  createWorkbookWording,
  refreshWorkbookWording,
  editWorkbookWording,
  warehouseRequests,
} from "./workbook-wording.ts";
import { CREATE_AND_TEST, CREATE_ONLY } from "../conversations/permission-choices.ts";
import { writeTarget } from "../conversations/write-input.ts";
import {
  batchQuestion,
  briefly,
  detailsOf,
  textsOf,
  YES_OR_NO,
  type Worded,
  type Wording,
} from "./approval.ts";
import { modelsWording } from "./ai-wording.ts";
import { limitsWording } from "./limits-wording.ts";
import { LOAD_WORDINGS, publishWording } from "./load-wording.ts";
import { PLAIN_WORDINGS } from "./plain-wording.ts";
import { SETTINGS_WORDINGS } from "./settings-wording.ts";
import { MCP_WORDINGS } from "./mcp-wording.ts";
import { APPLY_CHOICES, OUTSIDE_WORDINGS } from "./outside-wording.ts";

const EFFECT = "Takes effect straight away.";

function timing(input: unknown) {
  const given = fieldsOf(input);
  // A check on new data looks each hour when nobody says how often.
  const asked =
    given.get("schedule") ?? (onNewData(given.get("check")) ? { every: "hour" } : undefined);
  const schedule = Value.Check(PlainSchedule, asked) ? cronOf(asked) : asked;
  return typeof schedule === "string" ? `${scheduleInWords(schedule)} · workspace time` : "";
}

const onNewData = (check: unknown): boolean => fieldsOf(check).get("newData") === true;

/** When a check is true, for the end of a sentence. */
const trueWhen = (check: unknown): string =>
  onNewData(check) ? "new data comes in" : `${watchedBy(check) ?? "its check"} turns true`;

/** What a routine's check watches for: its preset in words, when it has one. */
function watchedBy(check: unknown): string | undefined {
  if (onNewData(check)) {
    return "new data";
  }
  const preset = fieldsOf(check).get("preset");
  return Value.Check(Preset, preset) ? presetName(preset, preset.measure) : undefined;
}

const CHANNELS: Readonly<Record<string, string>> = {
  inbox: "Tells you in your inbox when it becomes true.",
  email: "Emails you when it becomes true.",
  both: "Tells you in your inbox and by email when it becomes true.",
};

/** A routine with only a check, which people call an alert. */
function alertWording(input: unknown, check: unknown): Wording {
  const name = fieldsOf(input).get("name");
  const { channel = "both", note } = Object.fromEntries(fieldsOf(check));
  const watched = watchedBy(check);
  return {
    question: `Activate the alert “${typeof name === "string" ? name : (watched ?? "")}”?`,
    effect: [
      timing(input),
      CHANNELS[String(channel)],
      watched === undefined ? undefined : `Watches for ${watched}.`,
      ...briefly(typeof note === "string" ? [note] : []),
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

/** A routine whose prompt or skill runs in a chat when its check turns true. */
function checkedChatWording(input: unknown, check: unknown): Wording {
  const { prompt, skill } = Object.fromEntries(fieldsOf(input));
  const asked = [prompt, skill].filter((each) => typeof each === "string");
  return {
    question: asking("routine.create", input, undefined),
    effect: [
      timing(input),
      `Looks at the data then, and runs only when ${trueWhen(check)}.`,
      ...briefly(asked.map((each) => `When it does, it is asked: ${each}`)),
    ].join("\n"),
  };
}

const createWording: Worded = (input, shown) => {
  const given = fieldsOf(input);
  const check = given.get("check");
  if (check === undefined || given.has("task")) {
    return taskWording("routine.create")(input, shown);
  }
  return given.has("prompt") || given.has("skill")
    ? checkedChatWording(input, check)
    : alertWording(input, check);
};

function skillWording(input: unknown): Wording {
  const d = fieldsOf(input);
  const editing = d.has("id");
  const visibility = editing
    ? `Changes how it works for everyone with access to ${String(d.get("id"))}.`
    : `Meant for ${String(d.get("intendedAudience"))}. Only you can run it until you share it.`;
  const said = [d.get("title"), d.get("description")].filter((each) => typeof each === "string");
  return {
    question: editing ? "Apply these skill changes?" : "Save this skill privately?",
    effect: [briefly(said).join("\n"), visibility].filter(Boolean).join("\n\n"),
  };
}
function shareWording(input: unknown): Wording | undefined {
  const data = fieldsOf(input);
  const sharing = data.get("audience");
  if (!Value.Check(Audience, sharing)) {
    return undefined;
  }
  return {
    question: "Change who can use this skill?",
    effect: `${String(data.get("id"))}\n${audienceText(sharing)} · No data access is granted.`,
  };
}

/**
 * An issue for the Dipper team, as its own text: the person reads the title and the body as they
 * will be sent, not as the call's input.
 */
function issueWording(input: unknown, shown?: WritePreview): Wording {
  const fields = fieldsOf(input);
  const text = [fields.get("title"), fields.get("body"), shown?.summary];
  return {
    question: "File this issue with the Dipper team?",
    effect: "Goes to the Dipper team’s private GitHub inbox.",
    sends: text.filter((each) => typeof each === "string").join("\n\n"),
  };
}

/** Deleting a removed dbt model's leftover table, which can't be undone. */
const dbtCleanupWording: Worded = (input) => ({
  question: `Delete the leftover warehouse table for ${String(fieldsOf(input).get("model"))}?`,
  effect:
    "This deletes the removed model’s leftover table for good. Dipper first checks that nothing still reads it.",
});

/** Publishing past checks that failed on live data or couldn't run. Any other publish asks plainly. */
const publishAnywayWording = (input: unknown, shown?: WritePreview): Wording | undefined => {
  const checks = fieldsOf(input).get("acknowledge");
  return Array.isArray(checks)
    ? {
        question: asking("app.publish", input, shown?.title).replace("?", " anyway?"),
        effect: `These saved checks failed against live data or couldn’t run: ${listed(checks.map(String))}. Takes effect straight away.`,
      }
    : undefined;
};

/** What a routine without AI does each time. The person's yes to it is the routine's permission. */
const taskWording = (name: string) => (input: unknown, shown?: WritePreview) => {
  const task = fieldsOf(input).get("task");
  if (!Value.Check(TaskCall, task)) {
    return undefined;
  }
  const { command, input: given } = callOf(task);
  const does = writeQuestion(command, given, { title: undefined, summary: undefined });
  const each = [does.question.replace(/\?$/, "."), ...sentencesOf(does)].join(" ");
  return {
    question: asking(name, input, undefined),
    effect: [
      timing(input),
      fieldsOf(input).has("check")
        ? `Each time ${trueWhen(fieldsOf(input).get("check"))}: ${each}`
        : `Each time it runs: ${each}`,
      shown?.summary,
      routineAction(task) === undefined
        ? "It changes nothing."
        : "It does exactly this, as you, and doesn’t ask again. Changing what it does asks you first.",
      given["draft"] === true
        ? "This runs a draft nobody has published, with your access. If its code changes, the routine pauses until you allow it again."
        : undefined,
    ]
      .filter(Boolean)
      .join("\n\n"),
  };
};

const requestWording: Worded = (input) =>
  Value.Check(InboxProposal, input)
    ? {
        question: `Ask ${input.to} for approval?`,
        effect: [
          ...proposedActions(input.commands).map((action) => `- ${action}`),
          "\nNothing runs until they allow it. It then runs with their access.",
        ].join("\n"),
      }
    : undefined;
/** Every command with words of its own. Any other write gets the plain question. */
const WORDINGS = new Map<string, Worded>([
  ...Object.entries(PLAIN_WORDINGS),
  ...Object.entries(LOAD_WORDINGS),
  ...Object.entries(ACCESS_WORDINGS),
  ...Object.entries(SETTINGS_WORDINGS),
  ...Object.entries(MCP_WORDINGS),
  ...Object.entries(HOME_WORDINGS),
  ...Object.entries(OUTSIDE_WORDINGS),
  ["app.publish", publishAnywayWording],
  ["usage.limits.set", limitsWording],
  ["ai.models.set", modelsWording],
  ["app.workbook.create", createWorkbookWording],
  ["app.workbook.edit", editWorkbookWording],
  ["app.workbook.refresh", refreshWorkbookWording],
  ["routine.create", createWording],
  ["routine.update", taskWording("routine.update")],
  ["inbox.request", requestWording],
  ["skill.create", skillWording],
  ["skill.edit", skillWording],
  ["skill.share", shareWording],
  [
    "app.remove",
    (input) => ({
      question: `Delete the app ${String(fieldsOf(input).get("app"))}?`,
      effect:
        "This removes the app. Reusing its name won't restore links to it. Archive it instead to keep those links.",
    }),
  ],
  [
    "cube.remove",
    (input) => ({
      question: `Remove the cube ${String(fieldsOf(input).get("cube"))}?`,
      effect:
        "This removes every member of the cube. Adding the same names again won't restore links to those members.",
    }),
  ],
  [
    "app.folder.rename",
    (input) => ({
      question: `Rename the folder ${String(fieldsOf(input).get("folder"))} to ${String(fieldsOf(input).get("to"))}?`,
      effect: "Everyone sees the new name on the Apps page. Who can see each app stays the same.",
    }),
  ],
  ["feedback.file", issueWording],
  ["dbt.cleanup", dbtCleanupWording],
  ["draft.publish", publishWording],
]);

/** The command's own wording for this input, or undefined for the plain write question. */
function wordingOf(name: string, input: unknown, shown?: WritePreview): Wording | undefined {
  const worded = WORDINGS.get(name);
  const schema = commandDefinition(name)?.input;
  return worded === undefined || schema === undefined || !Value.Check(schema, input)
    ? undefined
    : worded(input, shown);
}

const SEVERAL_SETTINGS = "Change the settings of";

/** The setting each input key changes, where a setting takes two keys. */
const SETTING: Readonly<Record<string, string>> = { color: "icon", groups: "visibility" };

const SETTING_VERBS: Readonly<Record<string, string>> = {
  title: "Rename",
  description: "Change the description of",
  icon: "Change the icon of",
  folder: "Change the folder of",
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
  "app.table.restore": "Restore the records left out of",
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

/** What a question calls the thing a kind of draft is of, such as Cube view. */
export const DRAFTED: ReadonlyMap<string, string> = new Map(
  DRAFT_KINDS.map(({ noun, singular }) => [noun, singular]),
);

/** A name from code as words that start a sentence: "Week start" for week_start or weekStart. */
function inWords(name: string): string {
  const words = name.replaceAll(/[._]/g, " ").replaceAll(/([a-z])([A-Z])/g, "$1 $2");
  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
}

/** What the command does, as a verb, such as "Publish" for app.publish. */
function verbOf(name: string): string {
  const action = actionOf(name);
  return VERBS[name] ?? VERBS[action] ?? inWords(action);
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
  if (kind === "cube.review" && name === "draft.publish") {
    return `Record what the columns of the cube ${target} hold?`;
  }
  return `${verbOf(name)} the ${DRAFTED.get(kind) ?? kind} ${target}?`;
}

/** "Archive Weekly sales?", from the command's name and the thing its input names. */
function asking(name: string, input: unknown, title: string | undefined): string {
  const { label, key } = writeTarget(name, input);
  const verb = name === "app.set" ? settingVerb(input).verb : verbOf(name);
  if (title !== undefined) {
    return key === "app" ? `${verb} ${title}?` : `${verb} the ${label} ${title}?`;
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
 * Other fields the question leaves out, such as the kind and the value the question's
 * own words already state.
 */
const UNSHOWN: Readonly<Record<string, readonly string[]>> = {
  "app.restore_version": ["replace"],
  "metric.restore_version": ["replace"],
  "draft.discard": ["kind"],
  "draft.publish": ["kind"],
  "model.rename": ["kind"],
  // The summary says who gets it (write-preview.ts).
  "term.publish": ["id", "activation", "audience", "alwaysFor"],
  "event.publish": ["id", "activation", "audience", "alwaysFor"],
  "hub.save": ["id"],
};

/** What Dipper checks the call against, which says nothing to the person. Details hold it. */
const INTERNAL = ["version", "revision", "commit", "confirm", "grantId"];

/** The value as words, or undefined when it holds more than a word or a list of them. */
function saidValue(value: unknown): string | undefined {
  if (value === null) {
    return "none";
  }
  if (Array.isArray(value)) {
    const texts = textsOf(value);
    return texts.length === value.length && texts.length > 0 ? listed(texts) : undefined;
  }
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? String(value)
    : undefined;
}

/** A setting's value in a few plain words, or undefined when it is too long or nested for that. */
function valueInWords(value: unknown): string | undefined {
  const said = saidValue(value);
  return said === undefined || said.length > 80 || said.includes("\n") ? undefined : said;
}

/**
 * What else the input holds that a glance takes in, such as "Title: Weekly revenue.". The rest is
 * under Details with the whole call, and the words say so.
 */
function settingsInWords(name: string, input: unknown): string {
  const unshown = [writeTarget(name, input).key, ...INTERNAL, ...(UNSHOWN[name] ?? [])];
  if (name === "app.set" && settingVerb(input).says) {
    unshown.push(...Object.keys(SAID_SETTINGS));
  }
  const rest = [...fieldsOf(input)].filter(([key]) => !unshown.includes(key));
  const said = rest.map(([key, value]) => ({ key: inWords(key), value: valueInWords(value) }));
  const plain = said.filter(({ value }) => value !== undefined);
  const long = said.filter(({ value }) => value === undefined).map(({ key }) => key.toLowerCase());
  return [
    ...plain.map(({ key, value }) => `${key}: ${String(value)}.`),
    ...(long.length === 0 ? [] : [`See Details for its ${listed(long)}.`]),
  ].join(" ");
}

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
    effect: `${lines}\n\nDipper publishes them in one commit, or none of them if any can't run.`,
  };
}

/** A write: what it does, to what, and with what. */
function writeWording(name: string, input: unknown, { title, summary }: WritePreview): Wording {
  const together = draftsIn(name, input);
  if (together !== undefined) {
    return togetherWording(together, summary);
  }
  return {
    question: asking(name, input, title),
    effect: [summary, settingsInWords(name, input), EFFECT].filter(Boolean).join(" "),
  };
}

/** The question Dipper asks before a write or external command. */
export function writeQuestion(name: string, input: unknown, shown: WritePreview): Question {
  const { question, effect, details, sends } =
    wordingOf(name, input, shown) ?? writeWording(name, input, shown);
  const warehouse = name === "app.workbook.edit" ? warehouseRequests(input) : undefined;
  return {
    header: "Permission",
    ...(warehouse ? { warehouse } : {}),
    question,
    effect,
    // All that a call sends is shown in the open, so the exact call would only say it again.
    ...(sends === undefined
      ? { details: detailsOf(details, shown.details, exactCall(name, input)) }
      : { sends }),
    options: name === APPLY ? APPLY_CHOICES : YES_OR_NO,
  };
}

/** The question Dipper asks before creating a recurring routine. */
export function routineCreateQuestion(name: string, input: unknown): Question {
  const prompt = fieldsOf(input).get("prompt");
  return {
    header: "Permission",
    question: `${asking(name, input, undefined)} ${timing(input)}`,
    effect:
      typeof prompt === "string" ? briefly([`Each time, it is asked: ${prompt}`]).join("") : "",
    details: exactCall(name, input),
    options: [
      {
        label: CREATE_AND_TEST,
        description:
          "Runs it once now, so you can check it and choose what it may do without asking.",
      },
      { label: CREATE_ONLY, description: "Waits for its first scheduled time." },
      { label: "Don't allow", description: "" },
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

const AFTER = "Each takes effect straight away, one by one.";

/** What doesn't happen when an earlier change fails, if one of these builds on another. */
const stops = (asks: readonly RunAsk[]): string[] =>
  asks.some((ask) => asks.some((earlier) => buildsOn(ask, earlier)))
    ? ["If the new first day can’t be saved, no days load."]
    : [];

/** What a change's own question says it does, a sentence each, without the words all share. */
function sentencesOf({ effect = "" }: Question): string[] {
  const said = effect.replace(EFFECT, "").trim();
  return said === "" ? [] : said.split(/(?<=[.!?])\s+/);
}

/** Why changes asked about together can't be put to the person. */
interface Refused {
  readonly refused: string;
}

/** What the person sees of each change, or every reason the connected Dagster won't make them. */
async function previews(
  as: AgentContext,
  asks: readonly RunAsk[],
  detail: "full" | "names",
): Promise<Refused | { readonly shown: readonly (RunAsk & { readonly shown: WritePreview })[] }> {
  const shown = await Promise.all(
    asks.map(async ({ command, input }) => ({
      command,
      input,
      shown: await as.preview(command, input, detail),
    })),
  );
  const refusals = shown.flatMap((each) => each.shown.refusal ?? []);
  return refusals.length === 0 ? { shown } : { refused: [...new Set(refusals)].join("\n") };
}

/** One question for several changes, and each with the question it would have had on its own. */
interface Together {
  readonly question: Question;
  readonly changes: readonly (RunAsk & {
    readonly question: string;
    readonly shown: WritePreview;
  })[];
}

/**
 * One question for changes the agent asked about together (tools/ask-together.ts). Each point holds
 * what the change's own question would say, what it does on a line below it, so the person sees all they allow, such as whether a
 * history load reloads days it has. What every line would repeat is said once, after the list.
 */
export async function togetherQuestion(
  as: AgentContext,
  asks: readonly RunAsk[],
): Promise<Together | Refused> {
  const previewed = await previews(as, asks, "full");
  if ("refused" in previewed) {
    return previewed;
  }
  const own = previewed.shown.map(({ command, input, shown }) =>
    writeQuestion(command, input, shown),
  );
  const said = own.map(sentencesOf);
  const shared = (said[0] ?? []).filter((each) => said.every((other) => other.includes(each)));
  const lines = own.map(({ question }, index) => {
    const rest = (said[index] ?? []).filter((each) => !shared.includes(each)).join(" ");
    return [question.replace(/\?$/, ""), rest].filter(Boolean).join("\n");
  });
  const question = batchQuestion({
    question: batchWording(asks),
    lines,
    after: [...shared, AFTER, ...stops(asks)].join(" "),
    details: detailsOf(...own.map(({ details, sends }) => details ?? sends)),
  });
  const changes = previewed.shown.map((each, index) => ({
    ...each,
    question: own[index]?.question ?? "",
  }));
  return { question, changes };
}

/** The one question for a code run's changes, each named as its own question would name it. */
export async function runQuestion(
  as: AgentContext,
  asks: readonly RunAsk[],
): Promise<Question | Refused> {
  const previewed = await previews(as, asks, "names");
  if ("refused" in previewed) {
    return previewed;
  }
  const own = previewed.shown.map(({ command, input, shown }) =>
    writeQuestion(command, input, shown),
  );
  return batchQuestion({
    question: batchWording(asks),
    lines: own.map(({ question }) => question.replace(/\?$/, "")),
    after: AFTER,
    details: detailsOf(...own.map(({ details, sends }) => details ?? sends)),
  });
}
