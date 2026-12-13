// All write-permission question wording (concept/commands.md, "The in-app agent asks before a
// write"): command-specific wordings (delegating large domain tables to access-wording.ts and
// load-wording.ts), generic write questions, app.set setting verbs, recurring routine creation
// questions, and batch questions for code runs and ask_together.
import {
  commandDefinition,
  scheduleInWords,
  DEFAULT_HOME_DAYS,
  DRAFT_KINDS,
  draftPublishApproval,
  draftsIn,
  listed,
  type RunAsk,
} from "@dipper/core";
import type { AgentContext, WritePreview } from "../runtime.ts";
import { Audience, audienceText } from "@dipper/core/browser";
import { Value } from "typebox/value";
import type { Question } from "../browser.ts";
import { ACCESS_WORDINGS } from "./access-wording.ts";
import {
  createWorkbookWording,
  refreshWorkbookWording,
  editWorkbookWording,
  warehouseRequests,
} from "./workbook-wording.ts";
import { ALLOW, CREATE_AND_TEST, CREATE_ONLY } from "../conversations/permission-choices.ts";
import { fieldsOf, writeTarget } from "../conversations/write-input.ts";
import { batchQuestion, type Worded, type Wording } from "./approval.ts";
import { LOAD_WORDINGS, publishWording } from "./load-wording.ts";


function dateOf(input: unknown) {
  const date = fieldsOf(input).get("date");
  return typeof date === "string" ? date : "";
}
function timing(input: unknown) {
  const schedule = fieldsOf(input).get("schedule");
  return typeof schedule === "string" ? `${scheduleInWords(schedule)} · workspace time` : "";
}
function alertWording(input: unknown): Wording {
  const d = fieldsOf(input);
  return {
    question: `Activate the alert “${String(d.get("name"))}”?`,
    allowing: [
      timing(input),
      "Email me when this check becomes true.",
      String(d.get("sql")),
      JSON.stringify(d.get("query")),
      JSON.stringify(d.get("options")),
      d.get("app"),
      d.get("note"),
    ]
      .filter(Boolean)
      .join("\n\n"),
  };
}
function exampleWording(input: unknown): Wording {
  const d = fieldsOf(input);
  const task = d.get("prompt") ?? JSON.stringify(d.get("condition"));
  return {
    question: "Save this example privately?",
    allowing: [
      d.get("title"),
      task,
      d.get("requires"),
      `Sample · ${String(d.get("sample"))}`,
      `Suggested · ${timing(input)}`,
      `Intended audience · ${String(d.get("intendedAudience"))}. Nothing will run.`,
    ]
      .filter(Boolean)
      .join("\n\n"),
  };
}
function skillWording(input: unknown): Wording {
  const d = fieldsOf(input);
  const editing = d.has("id");
  const visibility = editing
    ? `Changes the live method for everyone with access to ${String(d.get("id"))}. Withdraws any pending review.`
    : `Intended audience · ${String(d.get("intendedAudience"))}. Only you can run it until you share it.`;
  return {
    question: editing ? "Apply these skill changes?" : "Save this skill privately?",
    allowing: [d.get("title"), d.get("description"), d.get("instructions"), visibility].join(
      "\n\n",
    ),
  };
}
function questionWording(input: unknown): Wording {
  const data = fieldsOf(input);
  const edit = data.has("id");
  return {
    question: edit
      ? "Update this question for its current readers?"
      : "Save this question privately?",
    allowing: `${String(data.get("text"))}\n\nIntended audience · ${String(data.get("intendedAudience"))}\nRequired data · ${String(data.get("requires"))}\nSaves the wording only.`,
  };
}
function shareWording(input: unknown): Wording | undefined {
  const data = fieldsOf(input);
  const sharing = data.get("audience");
  if (!Value.Check(Audience, sharing)) {
    return undefined;
  }
  return {
    question: "Change who can use this item?",
    allowing: `${String(data.get("id"))}\n${audienceText(sharing)} · Includes shared notes. No data access is granted.`,
  };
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
const WORDINGS = new Map<string, (input: unknown, shown?: WritePreview) => Wording | undefined>([
  ...Object.entries(LOAD_WORDINGS),
  ...Object.entries(ACCESS_WORDINGS),
  ["home.set", homeWording],
  ["app.workbook.create", createWorkbookWording],
  ["app.workbook.edit", editWorkbookWording],
  ["app.workbook.refresh", refreshWorkbookWording],
  [
    "working.save",
    (input) => {
      const f = fieldsOf(input);
      return {
        question: "Keep a private working note for seven days?",
        allowing: `${String(f.get("topic"))} · ${String(f.get("next"))} ${dateOf(input)}\n\nFrom this chat and ${String(f.get("evidence"))}. Only you can resume it. Removing this chat clears the note.`,
      };
    },
  ],
  [
    "working.edit",
    (input) => ({
      question: "Update your next check?",
      allowing: `${String(fieldsOf(input).get("next"))} ${dateOf(input)} · Expiry stays the same.`,
    }),
  ],
  [
    "working.remove",
    () => ({
      question: "Delete this private working note?",
      allowing: "You won’t be able to resume the investigation from it. Your chat stays in Recent.",
    }),
  ],
  [
    "collection.verify",
    (input) => ({
      question: `Have you checked the result for ${String(fieldsOf(input).get("step"))}?`,
      allowing: `This marks one collection result verified with your evidence.\n\n${String(fieldsOf(input).get("evidence"))}`,
    }),
  ],
  [
    "suggestion.approve",
    (input) => {
      const arg = fieldsOf(input);
      const fields = fieldsOf(arg.get("wording"));
      return {
        question: `Remember “${String(fields.get("title"))}” in Context?`,
        allowing: `${String(fields.get("body"))}\n\n${String(fields.get("type"))} · ${String(fields.get("home"))} · ${String(arg.get("audience"))} · ${String(fields.get("inclusion"))} · Unverified · Review every ${String(fields.get("days"))} days${fields.get("onChange") === true ? " and on change" : ""}`,
      };
    },
  ],
  ["alert.create", alertWording],
  ["example.create", exampleWording],
  [
    "example.share",
    (input) => {
      const recipients = fieldsOf(input).get("audience");
      if (!Value.Check(Audience, recipients)) {
        return undefined;
      }
      return {
        question: "Share this example?",
        allowing: `${String(fieldsOf(input).get("id"))} · ${audienceText(recipients)}. Shares the template and sample. No live schedule, permissions or past results follow it.`,
      };
    },
  ],
  ["skill.create", skillWording],
  ["skill.edit", skillWording],
  ["skill.share", shareWording],
  ["question.create", questionWording],
  ["question.update", questionWording],
  ["question.share", shareWording],
  [
    "note.wording",
    (input) => ({
      question: "Use a lower-cost model to reword this overview?",
      allowing: `For ${String(fieldsOf(input).get("id"))}. Sends the readable definitions and verified notes. Counts toward this month’s AI use unless already cached.`,
    }),
  ],
  [
    "note.save",
    (input) => {
      const fields = fieldsOf(input);
      const home = fields.get("home");
      const audience =
        home === "personal"
          ? "Only you"
          : home === "standalone"
            ? "Everyone in this workspace"
            : "Everyone with access to this object";
      return {
        question: `Save “${String(fields.get("title"))}” in Context?`,
        allowing: `${String(fields.get("body"))}\n\n${String(home)} · ${audience} · ${String(fields.get("inclusion"))} · Unverified`,
      };
    },
  ],
  [
    "request.send",
    (input) => ({
      question: `Request developer help with ${String(fieldsOf(input).get("dependency"))}?`,
      allowing:
        "The workspace developers in the preview will see your identity and this dependency in Library. No email is sent.",
    }),
  ],
  [
    "app.remove",
    (input) => ({
      question: `Delete the app ${String(fieldsOf(input).get("app"))}?`,
      allowing:
        "This removes the app and its exclusive Context notes. Referenced notes keep their previous audience and move to standalone Context for review. The app file stays in Git history.",
    }),
  ],
  ["feedback.file", issueWording],
  ["dbt.cleanup", dbtCleanupWording],
  ["draft.publish", publishWording],
]);

/** The command's own wording for this input, or undefined for the plain write question. */
export function wordingOf(name: string, input: unknown, shown?: WritePreview): Wording | undefined {
  const worded = WORDINGS.get(name);
  const schema = commandDefinition(name)?.input;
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
function writeWording(name: string, input: unknown, { title, summary }: WritePreview): Wording {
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
export function writeQuestion(name: string, input: unknown, shown: WritePreview): Question {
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
    question: `${asking(name, input, undefined)} ${timing(input)}`,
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
      writeQuestion(command, input, await as.preview(command, input)),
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
  const named = await Promise.all(
    asks.map(async ({ command, input }) => {
      const names = await as.preview(command, input, "names");
      return writeQuestion(command, input, names).question;
    }),
  );
  return batchQuestion({
    question: batchWording(asks),
    lines: named.map((each) => each.replace(/\?$/, "")),
    after: AFTER,
    none: "Run none of them.",
  });
}
