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
    groups: ["template", "app", "hub", "input", "theme", "pin"],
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
    groups: ["working", "suggestion", "term", "event", "context", "note"],
  },
  {
    name: "skills",
    groups: ["connector", "example", "question", "collection", "request", "skill", "catalogue"],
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
  "docs",
  "usage",
  "view",
  "command",
];

/** Commands every conversation lists, though their group is in a set: reads most answers use. */
const ALWAYS = new Set(["metric.list", "cube.list", "event.list"]);

/** The set a command is listed under, or undefined for one every conversation lists. */
export function setOf(command: string): string | undefined {
  if (ALWAYS.has(command)) {
    return undefined;
  }
  const group = commandGroup(command);
  return COMMAND_SETS.find((set) => set.groups.includes(group))?.name;
}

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

/** Shared commands first, then each set's short rules and the commands this person may run. */
export function setSections(
  prompt: (
    input: PromptInput,
    context: PiContext,
  ) => Promise<{
    readonly commands: ReadonlyMap<string | undefined, readonly string[]>;
  }>,
): PromptSection[] {
  function forSet(name?: string) {
    const key = name === undefined ? "commands" : `commands-${name}`;
    const rules = name === undefined ? undefined : shortRules(name);
    return section(key, async (input, context) => {
      const names = (await prompt(input, context)).commands.get(name);
      if (names === undefined) {
        return rules;
      }
      const line = `Commands: ${names.join(", ")}`;
      return rules === undefined ? line : `${rules}\n\n${line}`;
    });
  }
  return [forSet(), ...COMMAND_SETS.map(({ name }) => forSet(name))];
}
