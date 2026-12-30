// The steps that set Dipper up and the ones that get a person started, and what's new
// (concept/interface.md#first-steps-and-news). All the words are here, fixed, and never written by
// an AI model. commands/home-steps.ts says whether each step is done.
import Type, { type Static } from "typebox";
import { hasRole, type Person, type Role } from "../access/access.ts";
import { addDays } from "../dates/calendar.ts";
import { NewsPicture } from "../inbox/schema.ts";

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
  picture: NewsPicture,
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

export interface News extends Offer {
  /** Names it for good, so new words don't send it to anyone's Inbox again. */
  readonly id: string;
  /** The day the pull request merged, such as 2026-12-24. It shows for 30 days from then. */
  readonly added: string;
  /**
   * What its picture shows, for someone who can't see it. The picture itself is two files in
   * packages/ui/public/news/, one light and one dark, which `pnpm news:pictures` saves.
   */
  readonly picture: string;
}

/** A piece of news's picture, as Help and Inbox get it. Its files are named after the news. */
export const pictureOf = ({ id, picture }: News): NewsPicture => ({ name: id, alt: picture });

/**
 * What's new. A pull request that adds something people would want to try adds an entry here, with
 * the day it merges, a picture of it and one button that tries it (docs/release-policy.md). It also goes to each person's Inbox, once
 * (passes/news.ts). Delete an entry once it is over 30 days old, with its
 * picture and its story. A message already in someone's Inbox then shows its words alone.
 */
export const NEWS: readonly News[] = [
  {
    id: "choose-what-dipper-always-reads",
    added: "2026-12-30",
    role: "viewer",
    title: "See what Dipper always reads",
    about:
      "Check which documents Dipper starts with and how many tokens they use. Admins can choose who gets each one.",
    label: "See the documents",
    page: "/knowledge",
    picture:
      "What Dipper knows, showing two notes included in every answer and their estimated token count.",
  },
  {
    id: "edit-dbt-templates",
    added: "2026-12-30",
    role: "developer",
    title: "Keep more of your dbt templates",
    about:
      "Edit a model without first rewriting its nested macros, simple variables, list loops or target conditions.",
    label: "See how to edit a table",
    page: "/docs/shape-tables.html",
    picture: "A model’s SQL with the list of columns ringed above a loop that sums each one.",
  },
  {
    id: "see-what-dipper-knows",
    added: "2026-12-30",
    role: "viewer",
    title: "See what Dipper knows",
    about:
      "Find what your team wrote about a topic. Open a note to see when Dipper uses it or add a correction.",
    label: "See what Dipper knows",
    page: "/knowledge",
    picture:
      "What Dipper knows, showing a note and an event about the spring collection. The note is open, with when Dipper reads it marked.",
  },
  {
    id: "start-an-app-from-a-template",
    added: "2026-12-28",
    role: "editor",
    title: "Start an app from a template",
    about: "Pick one, such as a weekly review, and Dipper builds it on your data with you.",
    label: "See templates",
    page: "/new",
    picture:
      "Three templates side by side, with a weekly review of revenue, orders and channels in front.",
  },
  {
    id: "hand-a-routine-to-the-workspace",
    added: "2026-12-28",
    role: "developer",
    title: "Hand a routine to the workspace",
    about:
      "It goes on if you leave, with only the access you give it. In the routine's chat, press the person icon to hand it over.",
    label: "Open Inbox",
    page: "/inbox",
    picture:
      "A routine’s header with Workspace ringed. Its menu says the workspace owns the routine, and that it may see what a viewer in finance can.",
  },
  {
    id: "try-a-cube-change-in-a-dashboard",
    added: "2026-12-26",
    role: "developer",
    title: "Try a cube change in a dashboard",
    about: "Check a chart against a draft metric before publishing either change.",
    label: "Open Apps",
    page: "/apps",
    picture:
      "A draft of the Weekly sales app. A ringed line says it previews the draft of the orders cube.",
  },
  {
    id: "let-an-analyst-query-the-warehouse",
    added: "2026-12-26",
    role: "admin",
    title: "Let an analyst query the warehouse",
    about:
      "They run SQL on any table and share notebooks. Models and metrics stay with developers.",
    label: "Open People",
    page: "/settings/people",
    picture:
      "The list of people in Settings. Sam is an editor, and the warehouse scope beside him is ringed.",
  },
  {
    id: "pick-how-technical-dipper-talks",
    added: "2026-12-25",
    role: "viewer",
    title: "Pick how technical Dipper talks",
    about: "From no jargon at all to full data engineering language, just for you.",
    label: "Open Profile",
    page: "/settings/profile",
    picture:
      "A slider from Not technical to Data engineer, set to Good with data, above an example of how Dipper would say something.",
  },
  {
    id: "bring-a-chart-from-any-app-onto-home",
    added: "2026-12-24",
    role: "viewer",
    title: "Bring a chart from any app onto Home",
    about: "Its filters are yours to change. The app stays as it is.",
    label: "Add a chart",
    ask: "I'd like a chart from one of my apps on my Home. Ask me which one.",
    page: "/docs/home.html",
    picture: "Home with a ringed chart of net revenue over time among its number tiles.",
  },
  {
    id: "answer-approval-requests-in-your-inbox",
    added: "2026-12-24",
    role: "viewer",
    title: "Answer approval requests in your Inbox",
    about: "Reports, alerts and anything waiting on you, in one place.",
    label: "Open Inbox",
    page: "/inbox",
    picture:
      "A request in Inbox from Sam to load past Shopify orders, with its Allow button ringed.",
  },
  {
    id: "choose-your-ai-models",
    added: "2026-12-23",
    role: "admin",
    title: "Choose your AI models",
    about: "Use your own keys, pick the models Dipper answers with, and set spending limits.",
    label: "Open AI and API keys",
    page: "/settings/api",
    picture:
      "The AI settings, with a regular model and a fast model, what each costs, and the regular model ringed.",
  },
  {
    id: "use-your-other-services-in-chat",
    added: "2026-12-23",
    role: "admin",
    title: "Use your other services in chat",
    about: "Add a service your team uses, and say which of its tools run or ask first.",
    label: "Open MCP servers",
    page: "/settings/mcp-servers",
    picture:
      "The tools of a help desk service in Settings. Each kind can always run, ask first or never run.",
  },
  {
    id: "test-a-custom-app",
    added: "2026-12-20",
    role: "editor",
    title: "Test a custom app",
    about: "Try a button or filter and see what changes, without saving anything.",
    label: "Choose an app",
    ask: "Ask me which custom app and control to test. Try it in a read-only browser with app.custom.interact and tell me what happened. Don't edit the app.",
    page: "/docs/custom-apps.html",
    picture:
      "A custom app with a list of customers to win back. Its filter, set to High risk, is ringed.",
  },
  {
    id: "compare-us-markets",
    added: "2026-12-19",
    role: "developer",
    title: "Compare US markets",
    about: "See where orders outpace population on a metro map.",
    label: "Check my markets",
    ask: "Can we map orders by US metro area relative to population? Check for a metro code first. Otherwise preview matching by private ZIP and city/state, show coverage and exclusions, and ask before changing the model.",
    page: "/docs/charts.html",
    picture:
      "A map of US metro areas colored by orders relative to population, beside a ranking led by Burlington, Vermont.",
  },
  {
    id: "add-a-dynamic-summary-to-an-app",
    added: "2026-12-18",
    role: "editor",
    title: "Add a dynamic summary to an app",
    about: "See what changed in your charts and numbers, in words that update with the data.",
    label: "Add a summary",
    ask: "Help me choose an app, then add a dynamic summary to its draft. Ask me what it should explain.",
    page: "/docs/build-an-app.html",
    picture:
      "A ringed summary at the top of an app says net revenue rose 9% even as orders fell 7%.",
  },
  {
    id: "choose-when-data-loads-run",
    added: "2026-12-13",
    role: "developer",
    title: "Choose when data loads run",
    about: "Set weekday hours, pause a refresh or stagger several loads.",
    label: "Open Data health",
    page: "/data-health",
    picture:
      "The schedule menu of a Shopify load, open on choices from every 5 minutes to weekly, with Hourly picked.",
  },
  {
    id: "create-a-spreadsheet",
    added: "2026-12-12",
    role: "editor",
    title: "Create a spreadsheet",
    about: "Build a plan with formulas across sheets and share it with your team.",
    label: "Open Apps",
    page: "/apps",
    picture:
      "A spreadsheet plan with sales, costs and profit for four months, and a tab for each of its sheets.",
  },
];

/** How many days something new is listed for. */
const NEW_DAYS = 30;

/** Whether it is still new on this day, such as 2026-12-28. */
export const isNew = ({ added }: News, today: string): boolean =>
  added >= addDays(today, -NEW_DAYS);

/** How it starts here: in the chat when there is one, or else on its page. */
export function buttonOf(
  { label, ask, page }: Pick<Offer, "label" | "ask" | "page">,
  chat: boolean,
): HomeStepButton | undefined {
  if (chat && ask !== undefined) {
    return { label, ask };
  }
  return page === undefined ? undefined : { label, page };
}

/** Whether the person can do it. */
export function isFor({ role }: Offer, person: Person): boolean {
  return role === "admin" ? person.admin : hasRole(person, role);
}
