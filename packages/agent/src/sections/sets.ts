// The prompt sections that follow the command sets (concept/agent-runtime.md#command-sets): the
// rules every conversation reads, the commands in no set, and a section for each set with the short
// form of its rules and its commands. Each set has its own section, so the prompt keeps a stable order the AI
// model provider caches.
import { commandGroup } from "@dipper/core";
import { section, type PromptInput, type PromptSection } from "@earendil-works/pi-durable";
import type { Context as PiContext } from "@earendil-works/chord/context";
import { isShort, lineText, RULES, ruleText } from "./rules.ts";

/** A set of commands, with the rules that go with them, which the prompt lists together. */
export interface CommandSet {
  readonly name: string;
  /** The command groups it holds, by the prefix of their names, such as app. */
  readonly groups: readonly string[];
}

export const COMMAND_SETS: readonly CommandSet[] = [
  {
    name: "query",
    groups: ["query"],
  },
  {
    name: "answers",
    groups: ["answer"],
  },
  {
    name: "stats",
    groups: ["stats"],
  },
  {
    name: "model",
    groups: ["metric", "segment", "dimension", "cube", "model", "mart", "dbt", "draft", "lineage"],
  },
  {
    name: "apps",
    groups: ["app", "hub", "input", "theme", "pin"],
  },
  {
    name: "alerts",
    groups: ["alert"],
  },
  {
    name: "routines",
    groups: ["routine"],
  },
  {
    name: "brand",
    groups: ["term", "event", "context"],
  },
  {
    name: "skills",
    groups: ["skill"],
  },
  {
    name: "loads",
    groups: ["load", "run", "source", "dagster", "toolkit"],
  },
  {
    name: "code",
    groups: ["code"],
  },
  {
    name: "access",
    groups: ["access"],
  },
  {
    name: "web",
    groups: ["web"],
  },
];

/** Command groups listed in the shared prompt section rather than a dedicated command set. */
export const SHARED_GROUPS: readonly string[] = [
  "discover",
  "dataset",
  "export",
  "calendar",
  "home",
  "token",
  "feedback",
  "freshness",
  "warehouse",
  "stack",
  "guide",
  "usage",
  "view",
  "command",
];

/** Commands every conversation lists, though their group is in a set: reads most answers use. */
const ALWAYS = new Set(["metric.list", "cube.list", "event.list"]);

/** The set a command is listed under, or undefined for one every conversation lists. */
export function setOf(
  command: string,
  sets: readonly CommandSet[] = COMMAND_SETS,
): string | undefined {
  if (ALWAYS.has(command)) {
    return undefined;
  }
  const group = commandGroup(command);
  return sets.find((set) => set.groups.includes(group))?.name;
}

/** A command the prompt lists, by its name alone: command.describe gives the rest. */
interface Listed {
  readonly name: string;
}

type Lines = (input: PromptInput, context: PiContext) => Promise<readonly Listed[]>;

/** The rules every conversation reads. */
export function sharedRules(): string {
  return RULES.filter((rule) => rule.set === undefined)
    .map(ruleText)
    .join("\n\n");
}

/** A set's own rules, or undefined when it has none. */
export function setRules(set: string): string | undefined {
  const texts = RULES.filter((rule) => rule.set === set).map(ruleText);
  return texts.length === 0 ? undefined : texts.join("\n\n");
}

/**
 * A set's rules in their short form, for the prompt: each rule's first line and the lines it marks
 * kept. Undefined when it has no rules. The rest comes on request (hooks/set-rules.ts).
 */
export function shortRules(set: string): string | undefined {
  const texts = RULES.filter((rule) => rule.set === set).map((rule) =>
    rule.lines.filter(isShort).map(lineText).join("\n"),
  );
  return texts.length === 0 ? undefined : texts.join("\n\n");
}

/** The commands' names on one line, or undefined when there are none. */
function joined(lines: readonly Listed[]): string | undefined {
  return lines.length === 0 ? undefined : `Commands: ${lines.map(({ name }) => name).join(", ")}`;
}

/**
 * The commands section, which lists the commands in no set, and then a section for each set: the
 * short form of its rules and its commands' names. `lines` gives the commands the person may run
 * from the chat, without the typed tools.
 */
export function setSections(lines: Lines): PromptSection[] {
  const shared = section("commands", async (input, context) =>
    joined((await lines(input, context)).filter(({ name }) => setOf(name) === undefined)),
  );
  const perSet = COMMAND_SETS.map((set) =>
    section(`commands-${set.name}`, async (input, context) => {
      const own = (await lines(input, context)).filter(({ name }) => setOf(name) === set.name);
      const parts = [shortRules(set.name), joined(own)].filter((part) => part !== undefined);
      // A set with nothing for this person, such as loads for a viewer, has no section at all.
      return parts.length === 0 ? undefined : parts.join("\n\n");
    }),
  );
  return [shared, ...perSet];
}
