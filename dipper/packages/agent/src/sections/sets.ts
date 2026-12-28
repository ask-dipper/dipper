// The prompt sections that follow the command sets (concept/agent-runtime.md#command-sets): the
// rules every conversation reads, the commands in no set, and a section for each set with the short
// form of its rules and its commands. Each set has its own section, so the prompt keeps a stable order the AI
// model provider caches.
import { commandGroup } from "@dipper/core";
import { section, type PromptInput, type PromptSection } from "@earendil-works/pi-durable";
import type { Context as PiContext } from "@earendil-works/chord/context";
import { isShort, lineText, RULES, ruleText, type Rule } from "./rules.ts";

/** A set of commands, with the rules that go with them, which the prompt lists together. */
interface CommandSet {
  readonly name: string;
  /** The command groups it holds, by the prefix of their names, such as app. */
  readonly groups: readonly string[];
}

const COMMAND_SETS: readonly CommandSet[] = [
  { name: "query", groups: ["query"] },
  { name: "answers", groups: ["answer"] },
  { name: "functions", groups: ["function", "connection"] },
  {
    name: "model",
    groups: [
      "metric",
      "segment",
      "dimension",
      "cube",
      "model",
      "mart",
      "dbt",
      "draft",
      "lineage",
      "workspace",
    ],
  },
  { name: "apps", groups: ["app", "hub", "input", "analysis", "theme", "pin"] },
  { name: "alerts", groups: ["alert", "schedule"] },
  { name: "routines", groups: ["routine", "inbox"] },
  { name: "brand", groups: ["term", "event", "context", "subject", "note"] },
  { name: "skills", groups: ["skill"] },
  { name: "loads", groups: ["load", "run", "source", "dagster", "toolkit"] },
  { name: "mcp", groups: ["mcp"] },
  { name: "code", groups: ["code"] },
  { name: "access", groups: ["access", "person", "whoami", "settings"] },
  { name: "memory", groups: ["memory", "discovery"] },
  { name: "ai", groups: ["ai"] },
  { name: "web", groups: ["web"] },
];

/** Commands every conversation lists, though their group is in a set: reads most answers use. */
const ALWAYS = new Set(["metric.list", "cube.list", "event.list", "context.assemble"]);

/** The set a command is listed under, or undefined for one every conversation lists. */
export function setOf(command: string): string | undefined {
  if (ALWAYS.has(command)) {
    return undefined;
  }
  const group = commandGroup(command);
  return COMMAND_SETS.find((set) => set.groups.includes(group))?.name;
}

/** The rules of a set, or of none, as text, or undefined when it has none. */
function rulesFor(set: string | undefined, text: (rule: Rule) => string): string | undefined {
  const texts = RULES.filter((rule) => rule.set === set).map(text);
  return texts.length === 0 ? undefined : texts.join("\n\n");
}

/** The rules every conversation reads. */
export const sharedRules = (): string => rulesFor(undefined, ruleText) ?? "";

/** A set's own rules, or undefined when it has none. */
export const setRules = (set: string): string | undefined => rulesFor(set, ruleText);

/**
 * A rule's short form, for the prompt: its first line and the lines it marks kept. The rest comes
 * on request (hooks/set-rules.ts).
 */
const shortText = (rule: Rule): string => rule.lines.filter(isShort).map(lineText).join("\n");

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
    const rules = name === undefined ? undefined : rulesFor(name, shortText);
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
