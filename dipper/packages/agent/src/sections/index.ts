// The prompt sections, in an order that keeps the AI model provider's prompt cache warm: what
// changes least comes first. Pi Durable sends a section again only when its text changes, as a
// new system entry where it changed, so the page context and the clock, which change most, go last.
import { agentGuidesFor, commandsFor, personKey } from "@dipper/core";
import type { Context as PiContext } from "@earendil-works/chord/context";
import { section, type PromptInput, type PromptSection } from "@earendil-works/pi-durable";

import { clockText } from "../conversations/clock.ts";
import { ClockDoc, InfoDoc } from "../conversations/docs.ts";
import { senderContext, type Runtime } from "../runtime.ts";
import { pageOf } from "../conversations/page.ts";
import { peopleSection } from "./people.ts";
import { personSection } from "./person.ts";
import { preferencesSection } from "./preferences.ts";
import { HOSTED } from "./rules.ts";
import { TYPED_COMMANDS } from "../content/command-names.ts";
import { setOf, setSections, sharedRules } from "./sets.ts";
import { toolGuidance } from "./tool-guidance.ts";

type Owner = Awaited<ReturnType<typeof senderContext>>;

type Render = (input: PromptInput, context: PiContext) => Promise<string | undefined>;

/** Read the person and group their commands once for this render of the prompt. */
function promptFor(runtime: Runtime) {
  const read = async (input: PromptInput, context: PiContext) => {
    const owner = await senderContext(runtime, input.read, input.conversationId, context);
    const names = commandsFor(owner)
      .map(({ name }) => name)
      .filter((name) => !TYPED_COMMANDS.includes(name));
    return { owner, commands: Map.groupBy(names, setOf), content: owner.prompt() };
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

type PromptFor = ReturnType<typeof promptFor>;

/** What this person prefers. A shared chat has several people, so it has none. */
const preferencesOf =
  (prompt: PromptFor): Render =>
  async (input, context) => {
    const info = await input.read.snapshot(InfoDoc, input.conversationId, context);
    if (info === undefined || info.shared === true) {
      return undefined;
    }
    const { content } = await prompt(input, context);
    return preferencesSection(await content.remembered(), info.routine === undefined);
  };

const USE_TEMPLATE =
  'When the person picks a template, read its steps with app.template.get {"template":"..."} first, then the guide for that kind of app.';

/** The agent guides the person's chat can read, and where a template's steps are. */
async function guideSection(owner: Owner): Promise<string | undefined> {
  const available = await agentGuidesFor(owner);
  if (available.length === 0) {
    return undefined;
  }
  const hasTemplates = commandsFor(owner).some(({ name }) => name === "app.template.get");
  return [
    'Before substantial work, read the matching guide with guide.get {"name":"..."}. Reuse it for related steps. Skip for simple lookups and edits.',
    ...(hasTemplates ? [USE_TEMPLATE] : []),
    ...available.map(({ name, description }) => `${name}: ${description}`),
  ].join("\n");
}

export function sections(runtime: Runtime): PromptSection[] {
  const prompt = promptFor(runtime);
  const brand: Render = async (input, context) => (await prompt(input, context)).content.brand();
  const guides: Render = async (input, context) =>
    guideSection((await prompt(input, context)).owner);
  // One line per skill the person can run. skill.get loads the steps when a skill fits.
  const skills: Render = async (input, context) => (await prompt(input, context)).content.skills();
  const servers: Render = async (input, context) =>
    (await prompt(input, context)).content.mcpServers();
  // The person's role, so the agent offers what they may do without looking it up first, and how
  // technical its words are with them, read each time so a change in Settings holds from the next message.
  const who: Render = async (input, context) => {
    const { owner, content } = await prompt(input, context);
    return personSection(owner.person, await content.fluency());
  };
  const page: Render = async (input, context) => {
    const { owner } = await prompt(input, context);
    const sender = personKey(owner.person.email);
    const state = await pageOf(input.read, input.conversationId, sender, context);
    return state === undefined || state.text === "" ? undefined : state.text;
  };
  const people: Render = async (input, context) => {
    const info = await input.read.snapshot(InfoDoc, input.conversationId, context);
    const { owner } = await prompt(input, context);
    return info === undefined ? undefined : peopleSection(info, personKey(owner.person.email));
  };
  // The time the person last wrote, so it changes once a message, after everything else.
  const now: Render = async (input, context) => {
    const clock = await input.read.snapshot(ClockDoc, input.conversationId, context);
    const { timezone, weekStart } = (await prompt(input, context)).owner;
    return clockText(clock?.at ?? "", timezone, weekStart);
  };
  return [
    section("rules", sharedRules, { tag: false }),
    section("hosted", () => HOSTED),
    // The same for everyone, so it comes before what follows the person.
    section("tool-guidance", toolGuidance),
    // The commands, then each command set's rules and commands, while the conversation lists it.
    ...setSections(prompt),
    section("guides", guides),
    section("brand-context", brand),
    section("skills", skills),
    section("mcp-servers", servers),
    section("person", who),
    section("preferences", preferencesOf(prompt)),
    ...(runtime.experimentInstructions === undefined
      ? []
      : [section("experiment", async () => Promise.resolve(runtime.experimentInstructions))]),
    section("people", people),
    section("page", page),
    section("now", now),
  ];
}
