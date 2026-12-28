// Home's first steps and what's new (concept/interface.md#first-steps-and-news). Each step is done
// when Dipper already keeps what it asks for, so nobody marks one. A step Dipper can't check here,
// such as a pin where no database keeps them, is left out.
import { hasRole, parseAccess, type Person } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { personKey, personOf } from "../access/person.ts";
import { aiSettings } from "../ai/settings.ts";
import { listAppIds } from "../apps/files.ts";
import { readClientConfig } from "../client-config/file.ts";
import { defineCommand, type Context } from "../command.ts";
import { CALENDAR } from "../cube/built-in.ts";
import { COVERAGE } from "../cubes/coverage-file.ts";
import { addDays, todayIn } from "../dates/calendar.ts";
import { ifRefused } from "../errors.ts";
import { isGeography } from "../geo/geo-file.ts";
import { STARTER } from "../home/desk-store.ts";
import {
  buttonOf,
  HomeSteps,
  isFor,
  NEWS,
  PERSONAL_STEPS,
  SETUP_STEPS,
  type HomeNews,
  type HomeStep,
  type HomeStepId,
} from "../home/steps.ts";
import { loadListing } from "../loads/guard.ts";
import { readModel } from "../model/model.ts";
import { personalSkills } from "../skills/personal.ts";
import { NOTHING } from "../strict.ts";
import { signedIn } from "../surface.ts";
import { pinsShown } from "./pins.ts";

/** Whether a step is done, or undefined where Dipper can't tell. */
type Check = (context: Context) => Promise<boolean | undefined>;

async function some(rows: Promise<readonly unknown[]> | undefined): Promise<boolean | undefined> {
  return rows === undefined ? undefined : (await rows).length > 0;
}

/** The workspace's own people, without Dipper's support account. */
async function peopleOf({ repoDir }: Context): Promise<readonly Person[]> {
  return parseAccess(await readAccessFile(repoDir)).people.filter(({ support }) => !support);
}

/** The cubes someone made here, without the ones every new workspace starts with. */
async function ownCubes({ repoDir }: Context) {
  return (await readModel(repoDir))
    .map(({ cube }) => cube)
    .filter(({ name }) => name !== CALENDAR && name !== COVERAGE && !isGeography(name));
}

async function hasLoaded(context: Context): Promise<boolean> {
  // A load has a usual time once one of its runs has succeeded.
  return (
    context.loads !== undefined &&
    (await loadListing(context)).loads.some(({ usualSeconds }) => usualSeconds !== undefined)
  );
}

/** Whether chat can answer. Only a process that holds the AI keys can tell. */
async function chatAnswers(context: Context): Promise<boolean | undefined> {
  return context.aiKeys === undefined
    ? undefined
    : (await aiSettings(context, await readClientConfig(context.repoDir))).chat === "on";
}

const CHECKS: Readonly<Record<HomeStepId, Check>> = {
  chat: chatAnswers,
  data: async (context) => (await ownCubes(context)).length > 0 || hasLoaded(context),
  numbers: async (context) =>
    (await ownCubes(context)).some(({ measures = [] }) => measures.length > 0),
  app: async ({ repoDir }) => (await listAppIds(repoDir)).length > 0,
  invite: async (context) => (await peopleOf(context)).length > 1,
  home: async ({ homeDesks }) =>
    homeDesks === undefined ? undefined : (await homeDesks.get(STARTER)) !== undefined,
  ask: async ({ conversations, person }) => some(conversations?.list(person.email)),
  pin: async (context) => some(context.homeDesks && pinsShown(context)),
  // Only someone signed in learns of their connected apps, as in connected_app.list.
  connect: async ({ accounts, person, surface }) =>
    signedIn(surface) ? some(accounts?.connections(person.email)) : undefined,
  alert: async (context) =>
    some(
      context.routines
        ?.list({ owner: personOf(context) })
        .then((mine) => mine.filter(({ check }) => check)),
    ),
  skill: async (context) =>
    Promise.resolve(
      context.libraryDir === undefined
        ? undefined
        : personalSkills.list(context).some(({ owner }) => personKey(owner) === personOf(context)),
    ),
};

/** Whom to ask: the first person who can do it, or the role it takes while nobody has it. */
function whoCan(step: (typeof SETUP_STEPS)[number], people: readonly Person[]): string {
  const { role } = step;
  const needs = role === "developer" ? "Needs a developer" : `Needs an ${role}`;
  const able = people.find((person) => isFor(step, person));
  return able === undefined ? needs : `Ask ${able.email}`;
}

/** The steps as they stand for the person, without those Dipper can't check or start here. */
async function stepsOf(
  context: Context,
  chat: boolean,
  steps: typeof SETUP_STEPS,
): Promise<HomeStep[]> {
  const people = await peopleOf(context);
  const found = await Promise.all(
    steps.map(async (step): Promise<HomeStep[]> => {
      // Dagster may be down, or a model file may have problems.
      const done = await CHECKS[step.id](context).catch(
        ifRefused(undefined, "upstream", "invalid_file"),
      );
      const button = buttonOf(step, chat);
      if (done === undefined || button === undefined) {
        return [];
      }
      const { id, title, about } = step;
      const start = isFor(step, context.person) ? { button } : { who: whoCan(step, people) };
      return [{ id, title, about, done, ...start }];
    }),
  );
  return found.flat();
}

const isLeft = (steps: readonly HomeStep[]): boolean => steps.some(({ done }) => !done);

/** The workspace's setup while the person can do any that is left, and then their own steps. */
async function listOf(context: Context, chat: boolean): Promise<HomeSteps["list"]> {
  const { person } = context;
  if (person.admin || hasRole(person, "developer")) {
    const steps = await stepsOf(context, chat, SETUP_STEPS);
    if (steps.some(({ done, button }) => !done && button !== undefined)) {
      return { title: "Set up Dipper", steps };
    }
  }
  const steps = await stepsOf(context, chat, PERSONAL_STEPS);
  return isLeft(steps) ? { title: "Get to know Dipper", steps } : undefined;
}

/** How many days something new is listed for. */
const NEW_DAYS = 30;

function newsFor({ person, timezone, now }: Context, chat: boolean): HomeNews[] {
  const since = addDays(todayIn(timezone, now()), -NEW_DAYS);
  return NEWS.flatMap((news) => {
    const button = buttonOf(news, chat);
    const { added, title, about } = news;
    return button === undefined || added < since || !isFor(news, person)
      ? []
      : [{ added, title, about, button }];
  });
}

export const homeStepsGet = defineCommand({
  name: "home.steps.get",
  description:
    "Reads what the person's home page offers them to do next: the steps that set the workspace up, for an admin or developer who can do some that is left, or else their own first steps, each with whether it is done and what starts it. Also lists what Dipper added in the last 30 days that they can use. A step is done when Dipper keeps what it asks for, such as an alert, and is left out where that can't be checked, as conversations can't without the web server.",
  guidance: "Use when someone asks what to do first, what is left to set up, or what is new.",
  input: NOTHING,
  output: HomeSteps,
  effects: "read",
  role: "viewer",
  mcp: false,
  run: async (_input, context) => {
    const chat = (await chatAnswers(context)) === true;
    const list = await listOf(context, chat);
    return { result: { ...(list === undefined ? {} : { list }), news: newsFor(context, chat) } };
  },
});
