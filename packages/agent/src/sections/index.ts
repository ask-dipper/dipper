// The prompt sections, in an order that keeps the AI model provider's prompt cache warm: what
// changes least comes first. Pi Durable sends a section again only when its text changes, as a
// new system entry where it changed, so the page context and the clock, which change most, go last.
import { commandsFor, skillsFor } from "@dipper/core";
import type { Context as PiContext } from "@earendil-works/chord/context";
import { section, type PromptInput, type PromptSection } from "@earendil-works/pi-durable";
import { remotePrompt } from "../support/context.ts";
import { brandContext } from "./brand.ts";
import { suggest } from "./discovery.ts";
import { openingCommands } from "./opening-activity.ts";
import { clockText } from "../conversations/clock.ts";
import { ClockDoc, PageDoc } from "../conversations/docs.ts";
import { ownerContext, type Runtime } from "../runtime.ts";
import { skillsSection } from "../conversations/skill-run.ts";
import { personSection } from "./person.ts";
import { TYPED_COMMANDS } from "../command-runtime/command-names.ts";
import { toolGuidance } from "../tools/commands.ts";
import { setOf, setSections, sharedRules } from "./sets.ts";

type Render = (input: PromptInput, context: PiContext) => Promise<string | undefined>;

/** Read the person and group their commands once for this render of the prompt. */
function promptFor(runtime: Runtime) {
  const read = async (input: PromptInput, context: PiContext) => {
    const owner = await ownerContext(runtime, input.read, input.conversationId, context);
    const names = commandsFor(owner)
      .map(({ name }) => name)
      .filter((name) => !TYPED_COMMANDS.includes(name));
    return { owner, commands: Map.groupBy(names, setOf) };
  };
  const inputs = new WeakMap<PromptInput, ReturnType<typeof read>>();
  return async (input: PromptInput, context: PiContext) => {
    const known = inputs.get(input);
    if (known !== undefined) {
      return known;
    }
    const reading = read(input, context);
    inputs.set(input, reading);
    return reading;
  };
}

export function sections(runtime: Runtime): PromptSection[] {
  const prompt = promptFor(runtime);
  const remote = new WeakMap<PromptInput, ReturnType<typeof remotePrompt>>();
  const fromServer = async (input: PromptInput, workspace: Parameters<typeof remotePrompt>[0]) => {
    const pending = remote.get(input) ?? remotePrompt(workspace);
    remote.set(input, pending);
    return pending;
  };
  const brand: Render = async (input, context) => {
    const { owner } = await prompt(input, context);
    return "workspace" in owner
      ? (await fromServer(input, owner.workspace)).brand
      : brandContext(owner);
  };
  // One line per skill the person can run; skill.get loads one's steps when it fits.
  const skills: Render = async (input, context) => {
    const { owner } = await prompt(input, context);
    return "workspace" in owner
      ? (await fromServer(input, owner.workspace)).skills
      : skillsSection(await skillsFor(owner));
  };
  // The person's role, so the agent offers what they may do without looking it up first.
  const who: Render = async (input, context) =>
    personSection((await prompt(input, context)).owner.person);
  const { discovery } = runtime;
  const opening =
    discovery === undefined
      ? []
      : [
          openingCommands(runtime, async (ask, input, context) =>
            suggest("preload-three", ask, (await prompt(input, context)).owner, discovery),
          ),
        ];
  const page: Render = async (input, context) => {
    const state = await input.read.snapshot(PageDoc, input.conversationId, context);
    return state === undefined || state.text === "" ? undefined : state.text;
  };
  // The time the person last wrote, so it changes once a message, after everything else.
  const now: Render = async (input, context) => {
    const clock = await input.read.snapshot(ClockDoc, input.conversationId, context);
    return clockText(clock?.at ?? "", (await prompt(input, context)).owner.timezone);
  };
  return [
    section("rules", sharedRules, { tag: false }),
    // The same for everyone, so it comes before what follows the person.
    section("tool-guidance", toolGuidance),
    // The commands, then each command set's rules and commands, while the conversation lists it.
    ...setSections(prompt),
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
