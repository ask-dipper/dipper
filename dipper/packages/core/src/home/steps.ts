// The steps that set Dipper up and the ones that get a person started, and what's new
// (concept/interface.md#first-steps-and-news). All the words are here, fixed, and never written by
// an AI model. commands/home-steps.ts says whether each step is done.
import Type, { type Static } from "typebox";
import { hasRole, type Person, type Role } from "../access/access.ts";

const StepId = Type.Enum([
  ...(["chat", "data", "numbers", "app", "invite", "home"] as const),
  ...(["ask", "pin", "connect", "alert", "skill"] as const),
]);
export type HomeStepId = Static<typeof StepId>;

/** The lowest role that can do it, or an admin of any role. */
type Audience = Role | "admin";

/** Something to try. `ask` goes to the chat. Without a chat, or without `ask`, it opens `page`. */
interface Offer {
  readonly role: Audience;
  readonly title: string;
  readonly about: string;
  readonly label: string;
  readonly ask?: string;
  readonly page?: string;
}

const Button = Type.Union(
  [
    Type.Object({ label: Type.String(), ask: Type.String({ description: "Words for the chat." }) }),
    Type.Object({ label: Type.String(), page: Type.String({ description: "A page to open." }) }),
  ],
  { description: "What starts it: words to send to the chat, or a page to open." },
);
export type HomeStepButton = Static<typeof Button>;

const HomeStep = Type.Object({
  id: StepId,
  title: Type.String(),
  about: Type.String(),
  done: Type.Boolean(),
  button: Type.Optional(Button),
  who: Type.Optional(
    Type.String({
      description: "Whom to ask, when the person can't do it, such as Ask dev@acme.com.",
    }),
  ),
});
export type HomeStep = Static<typeof HomeStep>;

const HomeNews = Type.Object({
  added: Type.String({ description: "The day it shipped, such as 2026-12-24." }),
  title: Type.String(),
  about: Type.String(),
  button: Button,
});
export type HomeNews = Static<typeof HomeNews>;

export const HomeSteps = Type.Object({
  list: Type.Optional(
    Type.Object(
      { title: Type.String(), steps: Type.Array(HomeStep) },
      {
        description:
          "The workspace's setup, for an admin or developer who can do some that is left, or else the person's own first steps. Left out once every step is done.",
      },
    ),
  ),
  news: Type.Array(HomeNews, {
    description: "What Dipper added in the last 30 days that the person can use, newest first.",
  }),
});
export type HomeSteps = Static<typeof HomeSteps>;

interface Step extends Offer {
  readonly id: HomeStepId;
}

/** The steps that set a workspace up, in order. */
export const SETUP_STEPS: readonly Step[] = [
  {
    id: "chat",
    role: "admin",
    title: "Turn on AI chat",
    about: "Add a key from Anthropic, OpenAI or another provider, and cap what a month can cost.",
    label: "Set up chat",
    page: "/settings/api",
  },
  {
    id: "data",
    role: "developer",
    title: "Bring in your first data",
    about: "Connect a tool like Shopify, or point Dipper at tables you already have.",
    label: "Connect a tool",
    ask: "I'd like to bring in our first data. Ask me which tool it is in, or whether the tables are already in the warehouse.",
    page: "/docs/connect-a-tool.html",
  },
  {
    id: "numbers",
    role: "developer",
    title: "Agree on your first numbers",
    about: "Say once what counts as an order or net revenue. It then means the same everywhere.",
    label: "Define a number",
    ask: "I'd like to define our first number. Ask me what it should count.",
    page: "/docs/make-it-chartable.html",
  },
  {
    id: "app",
    role: "editor",
    title: "Build the first app",
    about: "Give your team one page worth opening, such as weekly sales.",
    label: "Build an app",
    ask: "I'd like to make a new app. Ask me what it should show.",
    page: "/docs/build-an-app.html",
  },
  {
    id: "invite",
    role: "admin",
    title: "Invite your team",
    about: "Pick what each person can see, then send them a way in.",
    label: "Invite people",
    page: "/settings/people",
  },
  {
    id: "home",
    role: "admin",
    title: "Set the Home they start with",
    about: "Arrange your own, then hand a copy to everyone who joins.",
    label: "Set team Home",
    page: "/",
  },
];

/** The steps that get one person started, in order. */
export const PERSONAL_STEPS: readonly Step[] = [
  {
    id: "ask",
    role: "viewer",
    title: "Ask a question",
    about: "Try “Anything unusual this week?” You get a number or a chart back.",
    label: "Ask it",
    ask: "Anything unusual this week?",
  },
  {
    id: "pin",
    role: "viewer",
    title: "Keep an app on Home",
    about: "Put the pages you check most one click away.",
    label: "Browse apps",
    page: "/apps",
  },
  {
    id: "connect",
    role: "viewer",
    title: "Use Dipper in Claude or ChatGPT",
    about: "Ask about the same numbers there, from your phone too.",
    label: "Connect",
    page: "/settings/devices",
  },
  {
    id: "alert",
    role: "viewer",
    title: "Hear when a number moves",
    about: "Dipper checks on a schedule and tells you when it crosses a line.",
    label: "Set an alert",
    ask: "I'd like to set an alert. Ask me which number to watch.",
    page: "/docs/alerts.html",
  },
  {
    id: "skill",
    role: "viewer",
    title: "Teach Dipper a job you repeat",
    about: "Save it as a skill, then run it with one word.",
    label: "Write a skill",
    ask: "I'd like to write a skill of my own. Ask me what job it should do.",
  },
];

interface News extends Offer {
  /** The day the pull request merged, such as 2026-12-24. It shows for 30 days from then. */
  readonly added: string;
}

/**
 * What's new. A pull request that adds something people would want to try adds an entry here, with
 * the day it merges and one button that tries it. Delete an entry once it is over 30 days old.
 */
export const NEWS: readonly News[] = [
  {
    added: "2026-12-28",
    role: "editor",
    title: "Start an app from a template",
    about: "Pick one, such as a weekly review, and Dipper builds it on your data with you.",
    label: "See templates",
    page: "/new",
  },
  {
    added: "2026-12-28",
    role: "developer",
    title: "Hand a routine to the workspace",
    about: "It goes on if you leave, with only the access you give it. Open its chat to start.",
    label: "Open Inbox",
    page: "/inbox",
  },
  {
    added: "2026-12-26",
    role: "developer",
    title: "Try a cube change in a dashboard",
    about: "Check a chart against a draft metric before publishing either change.",
    label: "Open Apps",
    page: "/apps",
  },
  {
    added: "2026-12-26",
    role: "admin",
    title: "Let an analyst query the warehouse",
    about:
      "They run SQL on any table and share notebooks. Models and metrics stay with developers.",
    label: "Open People",
    page: "/settings/people",
  },
  {
    added: "2026-12-25",
    role: "viewer",
    title: "Pick how technical Dipper talks",
    about: "From no jargon at all to full data engineering language, just for you.",
    label: "Open Profile",
    page: "/settings/profile",
  },
  {
    added: "2026-12-24",
    role: "viewer",
    title: "Bring a chart from any app onto Home",
    about: "Its filters are yours to change. The app stays as it is.",
    label: "Add a chart",
    ask: "I'd like a chart from one of my apps on my Home. Ask me which one.",
    page: "/docs/home.html",
  },
  {
    added: "2026-12-24",
    role: "viewer",
    title: "Answer approval requests in your Inbox",
    about: "Reports, alerts and anything waiting on you, in one place.",
    label: "Open Inbox",
    page: "/inbox",
  },
  {
    added: "2026-12-23",
    role: "admin",
    title: "Choose your AI models",
    about: "Use your own keys, pick the models Dipper answers with, and set spending limits.",
    label: "Open AI and API keys",
    page: "/settings/api",
  },
  {
    added: "2026-12-23",
    role: "admin",
    title: "Use your other services in chat",
    about: "Add a service your team uses, and say which of its tools run or ask first.",
    label: "Open MCP servers",
    page: "/settings/mcp-servers",
  },
  {
    added: "2026-12-20",
    role: "editor",
    title: "Test a custom app",
    about: "Try a button or filter and see what changes, without saving anything.",
    label: "Choose an app",
    ask: "Ask me which custom app and control to test. Try it in a read-only browser with app.custom.interact and tell me what happened. Don't edit the app.",
    page: "/docs/custom-apps.html",
  },
  {
    added: "2026-12-19",
    role: "developer",
    title: "Compare US markets",
    about: "See where orders outpace population on a metro map.",
    label: "Check my markets",
    ask: "Can we map orders by US metro area relative to population? Check for a metro code first. Otherwise preview matching by private ZIP and city/state, show coverage and exclusions, and ask before changing the model.",
    page: "/docs/charts.html",
  },
  {
    added: "2026-12-18",
    role: "editor",
    title: "Add a dynamic summary to an app",
    about: "See what changed in your charts and numbers, in words that update with the data.",
    label: "Add a summary",
    ask: "Help me choose an app, then add a dynamic summary to its draft. Ask me what it should explain.",
    page: "/docs/build-an-app.html",
  },
  {
    added: "2026-12-13",
    role: "developer",
    title: "Choose when data loads run",
    about: "Set weekday hours, pause a refresh or stagger several loads.",
    label: "Open Data health",
    page: "/data-health",
  },
  {
    added: "2026-12-12",
    role: "editor",
    title: "Create a spreadsheet",
    about: "Build a plan with formulas across sheets and share it with your team.",
    label: "Open Apps",
    page: "/apps",
  },
];

/** How it starts here: in the chat when there is one, or else on its page. */
export function buttonOf({ label, ask, page }: Offer, chat: boolean): HomeStepButton | undefined {
  if (chat && ask !== undefined) {
    return { label, ask };
  }
  return page === undefined ? undefined : { label, page };
}

/** Whether the person can do it. */
export function isFor({ role }: Offer, person: Person): boolean {
  return role === "admin" ? person.admin : hasRole(person, role);
}
