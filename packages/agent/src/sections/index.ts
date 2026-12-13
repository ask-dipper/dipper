// The prompt sections, in an order that keeps the AI model provider's prompt cache warm: what
// changes least comes first. Pi Durable sends a section again only when its text changes, as a
// new system entry where it changed, so the page context and the clock, which change most, go last.
import { escapeClosingTag, readBrandContextForModel, skillsFor, type Context } from "@dipper/core";
import type { Context as PiContext } from "@earendil-works/chord/context";
import { section, type PromptInput, type PromptSection } from "@earendil-works/pi-durable";
import { catalog, remotePrompt, type AgentContext } from "../support/context.ts";
import { suggest } from "./discovery.ts";
import { openingCommands } from "./opening-activity.ts";
import { clockText } from "../conversations/clock.ts";
import { ClockDoc, PageDoc } from "../conversations/docs.ts";
import { ownerContext, type Runtime } from "../runtime.ts";
import { skillsSection } from "../conversations/skill-run.ts";
import { personSection } from "./person.ts";
import { TYPED_COMMANDS } from "../command-runtime/command-names.ts";
import { toolGuidance } from "../tools/commands.ts";
import { setSections, sharedRules } from "./sets.ts";

/** How much of context.md the agent reads (concept/business-context.md#brand-context). */
const BRAND_WORDS = 1000;

/**
 * The brand's context.md, cut at BRAND_WORDS, or undefined when the repo has none. A closing tag
 * inside the file can't end its section early.
 */
export async function brandContext({ repoDir, person }: Context): Promise<string | undefined> {
  const file = await readBrandContextForModel(repoDir, person.groups);
  if (file === undefined) {
    return undefined;
  }
  const text = escapeClosingTag(file, "brand-context");
  const words = text.trim().split(/\s+/);
  if (words.length <= BRAND_WORDS) {
    return text.trim();
  }
  return `${words.slice(0, BRAND_WORDS).join(" ")}\n(context.md is cut here, at ${String(BRAND_WORDS)} words.)`;
}

type Render = (input: PromptInput, context: PiContext) => Promise<string | undefined>;

function promptOwner(runtime: Runtime) {
  const owners = new WeakMap<PromptInput, Promise<AgentContext>>();
  const asOwner = async (input: PromptInput, context: PiContext): Promise<AgentContext> => {
    const known = owners.get(input);
    if (known !== undefined) {
      return known;
    }
    const reading = ownerContext(runtime, input.read, input.conversationId, context);
    owners.set(input, reading);
    return reading;
  };
  return asOwner;
}

export function sections(runtime: Runtime): PromptSection[] {
  // One render of the prompt reads the owner once, for every section that needs them.
  const asOwner = promptOwner(runtime);
  // The commands run_command reaches for this person, by name; command.describe gives the rest.
  const commandLines = async (input: PromptInput, context: PiContext) =>
    catalog(await asOwner(input, context)).filter(({ name }) => !TYPED_COMMANDS.includes(name));
  const prompts = new WeakMap<PromptInput, ReturnType<typeof remotePrompt>>();
  const fromServer = async (input: PromptInput, workspace: Parameters<typeof remotePrompt>[0]) => {
    const pending = prompts.get(input) ?? remotePrompt(workspace);
    prompts.set(input, pending);
    return pending;
  };
  const brand: Render = async (input, context) => {
    const as = await asOwner(input, context);
    return "workspace" in as ? (await fromServer(input, as.workspace)).brand : brandContext(as);
  };
  // One line per skill the person can run; skill.get loads one's steps when it fits.
  const skills: Render = async (input, context) => {
    const as = await asOwner(input, context);
    return "workspace" in as
      ? (await fromServer(input, as.workspace)).skills
      : skillsSection(await skillsFor(as));
  };
  // The person's role, so the agent offers what they may do without looking it up first.
  const who: Render = async (input, context) =>
    personSection((await asOwner(input, context)).person);
  const { discovery } = runtime;
  const opening =
    discovery === undefined
      ? []
      : [
          openingCommands(runtime, async (ask, input, context) =>
            suggest("preload-three", ask, await asOwner(input, context), discovery),
          ),
        ];
  const page: Render = async (input, context) => {
    const state = await input.read.snapshot(PageDoc, input.conversationId, context);
    return state === undefined || state.text === "" ? undefined : state.text;
  };
  // The time the person last wrote, so it changes once a message, after everything else.
  const now: Render = async (input, context) => {
    const clock = await input.read.snapshot(ClockDoc, input.conversationId, context);
    return clockText(clock?.at ?? "", (await asOwner(input, context)).timezone);
  };
  return [
    section("rules", sharedRules, { tag: false }),
    // The same for everyone, so it comes before what follows the person.
    section("tool-guidance", toolGuidance),
    // The commands, then each command set's rules and commands, while the conversation lists it.
    ...setSections(commandLines),
    section("brand-context", brand),
    section("skills", skills),
    section("person", who),
    ...(runtime.experimentInstructions === undefined
      ? []
      : [section("experiment", async () => Promise.resolve(runtime.experimentInstructions))]),
    ...opening,
    section("page", page),
    section("now", now),
  ];
}
