// The prompt sections, in an order that keeps the AI model provider's prompt cache warm: what
// changes least comes first. Pi Durable sends a section again only when its text changes, as a
// new system entry where it changed, so the page context and the clock, which change most, go last.
import {
  escapeClosingTag,
  listCommands,
  readBrandContextForModel,
  skillsFor,
  type Context,
} from "@dipper/core";
import type { Context as PiContext } from "@earendil-works/chord/context";
import { section, type PromptInput, type PromptSection } from "@earendil-works/pi-durable";
import { messageDataOf } from "../conversations/message-entry.ts";
import { MOST_CHARACTERS } from "../hooks/judge.ts";
import { suggest } from "./discovery.ts";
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
async function brandContext({ repoDir, person }: Context): Promise<string | undefined> {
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

// After a compaction the base sections can be new again. Only a lone first message
// qualifies, and only its stored typed text, never the expanded prompt or attachments.
async function openingText(runtime: Runtime, input: PromptInput, context: PiContext) {
  const conversation = await runtime.harness().conversation(input.conversationId, context);
  const page = await conversation?.entries({ order: "ascending" }, 2, undefined, context);
  const first = page?.items[0];
  if (!first || page.items.length !== 1) {
    return "";
  }
  const text = messageDataOf(first)?.text ?? "";
  return text.length > MOST_CHARACTERS ? "" : text.trim();
}

export function sections(runtime: Runtime): PromptSection[] {
  // One render of the prompt reads the owner once, for every section that needs them.
  const owners = new WeakMap<PromptInput, Promise<Context>>();
  const asOwner = async (input: PromptInput, context: PiContext): Promise<Context> => {
    const known = owners.get(input);
    if (known !== undefined) {
      return known;
    }
    const reading = ownerContext(runtime, input.read, input.conversationId, context);
    owners.set(input, reading);
    return reading;
  };
  // The commands run_command reaches for this person, by name; command.describe gives the rest.
  const commandLines = async (input: PromptInput, context: PiContext) =>
    listCommands(await asOwner(input, context)).filter(
      ({ name }) => !TYPED_COMMANDS.includes(name),
    );
  const brand: Render = async (input, context) => brandContext(await asOwner(input, context));
  // One line per skill the person can run; skill.get loads one's steps when it fits.
  const skills: Render = async (input, context) => {
    return skillsSection(await skillsFor(await asOwner(input, context)));
  };
  // The person's role, so the agent offers what they may do without looking it up first.
  const who: Render = async (input, context) =>
    personSection((await asOwner(input, context)).person);
  const opening: Render = async (input, context) => {
    if (!runtime.discovery || input.shown["rules"] !== undefined) {
      return undefined;
    }
    const ask = await openingText(runtime, input, context);
    if (ask === "") {
      return undefined;
    }
    const { instructions } = await suggest(
      "preload-three",
      ask,
      await asOwner(input, context),
      runtime.discovery,
    );
    return instructions || undefined;
  };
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
    ...(runtime.discovery ? [section("opening-commands", opening)] : []),
    section("page", page),
    section("now", now),
  ];
}
