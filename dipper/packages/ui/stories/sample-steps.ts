// First steps and news as home.steps.get returns them, for stories and tests.
import type { HomeStep, HomeSteps } from "@dipper/core/browser";

export const SAMPLE_NEWS: HomeSteps["news"] = [
  {
    added: "2026-11-04",
    title: "Bring a chart from any app onto Home",
    about: "Its filters are yours to change. The app stays as it is.",
    picture: {
      name: "bring-a-chart-from-any-app-onto-home",
      alt: "Home with a ringed chart of net revenue over time among its number tiles.",
    },
    button: {
      label: "Add a chart",
      ask: "I'd like a chart from one of my apps on my Home. Ask me which one.",
    },
  },
  {
    added: "2026-11-02",
    title: "Answer approval requests in your Inbox",
    about: "Reports, alerts and anything waiting on you, in one place.",
    picture: {
      name: "answer-approval-requests-in-your-inbox",
      alt: "A request in Inbox from Sam to load past Shopify orders, with its Allow button ringed.",
    },
    button: { label: "Open Inbox", page: "/inbox" },
  },
  {
    added: "2026-10-28",
    title: "Choose your AI models",
    about: "Use your own keys, and pick the models Dipper answers with.",
    picture: {
      name: "choose-your-ai-models",
      alt: "The AI settings, with a regular model and a fast model, what each costs, and the regular model ringed.",
    },
    button: { label: "Open AI and API keys", page: "/settings/api" },
  },
];

/** The steps, with the ones named done. */
const list = (title: string, steps: readonly HomeStep[], done: readonly string[]): HomeSteps => ({
  list: { title, steps: steps.map((step) => ({ ...step, done: done.includes(step.id) })) },
  news: SAMPLE_NEWS,
});

/** Setting the workspace up, as an admin who edits apps sees it. */
export const setupSteps = (...done: readonly string[]): HomeSteps =>
  list(
    "Set up Dipper",
    [
      {
        id: "chat",
        title: "Turn on AI chat",
        about:
          "Add a key from Anthropic, OpenAI or another provider, and cap what a month can cost.",
        done: false,
        button: { label: "Set up chat", page: "/settings/api" },
      },
      {
        id: "data",
        title: "Bring in your first data",
        about: "Connect a tool like Shopify, or point Dipper at tables you already have.",
        done: false,
        who: "Ask dev@acme.com",
      },
      {
        id: "numbers",
        title: "Agree on your first numbers",
        about:
          "Say once what counts as an order or net revenue. It then means the same everywhere.",
        done: false,
        who: "Ask dev@acme.com",
      },
      {
        id: "app",
        title: "Build the first app",
        about: "Give your team one page worth opening, such as weekly sales.",
        done: false,
        button: { label: "Build an app", page: "/docs/build-an-app.html" },
      },
      {
        id: "invite",
        title: "Invite your team",
        about: "Pick what each person can see, then send them a way in.",
        done: false,
        button: { label: "Invite people", page: "/settings/people" },
      },
      {
        id: "home",
        title: "Set the Home they start with",
        about: "Arrange your own, then hand a copy to everyone who joins.",
        done: false,
        button: { label: "Set team Home", page: "/" },
      },
    ],
    done,
  );

/** One person's own first steps. */
export const personalSteps = (...done: readonly string[]): HomeSteps =>
  list(
    "Get to know Dipper",
    [
      {
        id: "ask",
        title: "Ask a question",
        about: "Try “Anything unusual this week?” You get a number or a chart back.",
        done: false,
        button: { label: "Ask it", ask: "Anything unusual this week?" },
      },
      {
        id: "pin",
        title: "Keep an app on Home",
        about: "Put the pages you check most one click away.",
        done: false,
        button: { label: "Browse apps", page: "/apps" },
      },
      {
        id: "connect",
        title: "Use Dipper in Claude or ChatGPT",
        about: "Ask about the same numbers there, from your phone too.",
        done: false,
        button: { label: "Connect", page: "/settings/devices" },
      },
      {
        id: "alert",
        title: "Hear when a number moves",
        about: "Dipper checks on a schedule and tells you when it crosses a line.",
        done: false,
        button: {
          label: "Set an alert",
          ask: "I'd like to set an alert. Ask me which number to watch.",
        },
      },
      {
        id: "skill",
        title: "Teach Dipper a job you repeat",
        about: "Save it as a skill, then run it with one word.",
        done: false,
        button: {
          label: "Write a skill",
          ask: "I'd like to write a skill of my own. Ask me what job it should do.",
        },
      },
    ],
    done,
  );
