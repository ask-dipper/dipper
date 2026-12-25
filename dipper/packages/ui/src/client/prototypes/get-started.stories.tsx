// Prototype: one "Get started" list in place of Home's tips, the bird's welcome, "Start me off",
// and "What's new". The same list shows on Home and at the top of Help. Which steps it holds comes
// from the person's role and from what the workspace already has.
import { initialLayout, type HomeLayout, type HomeTile } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  BellIcon,
  BookOpenIcon,
  CableIcon,
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  HouseIcon,
  LayoutGridIcon,
  MessageCircleIcon,
  PenLineIcon,
  PinIcon,
  PlugZapIcon,
  RulerIcon,
  UsersIcon,
  UnplugIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { DESK_CHAT, DESK_NOW, desktopApi, sampleLayout } from "../../../stories/sample-desktop.ts";
import { MAYA, sampleApi, sampleSession } from "../../../stories/sample.ts";
import { fakeChatApi, NO_CHAT } from "../../../test/client/chat/fake-chat-api.ts";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { Session } from "../api.ts";
import { HomePage } from "../pages/home/home.tsx";
import { Row, Rows, Section, SettingsPanel } from "../pages/settings/parts.tsx";
import { Shell } from "../shell/shell.tsx";

interface Step {
  readonly id: string;
  readonly title: string;
  readonly about: string;
  readonly action: string;
  readonly icon: LucideIcon;
  /** Who does it, when that isn't the person looking. */
  readonly by?: string;
}

const CHAT: Step = {
  id: "chat",
  title: "Turn on AI chat",
  about: "Add a key from Anthropic, OpenAI or another provider, and cap what a month can cost.",
  action: "Set up chat",
  icon: PlugZapIcon,
};
const DATA: Step = {
  id: "data",
  title: "Bring in your first data",
  about: "Connect a tool like Shopify, or point Dipper at tables you already have.",
  action: "Connect a tool",
  icon: CableIcon,
};
const NUMBERS: Step = {
  id: "numbers",
  title: "Agree on your first numbers",
  about: "Say once what counts as an order or net revenue. It then means the same everywhere.",
  action: "Define a number",
  icon: RulerIcon,
};
const FIRST_APP: Step = {
  id: "app",
  title: "Build the first app",
  about: "Give your team one page worth opening, such as weekly sales.",
  action: "Build an app",
  icon: LayoutGridIcon,
};
const INVITE: Step = {
  id: "invite",
  title: "Invite your team",
  about: "Pick what each person can see. Dipper emails them a way in.",
  action: "Invite people",
  icon: UsersIcon,
};
const TEAM_HOME: Step = {
  id: "home",
  title: "Set the Home they start with",
  about: "Arrange your own, then hand a copy to everyone who joins.",
  action: "Set team Home",
  icon: HouseIcon,
};
const DEV = "dev@acme.com";
const ADMIN_SETUP: readonly Step[] = [
  CHAT,
  { ...DATA, by: DEV },
  { ...NUMBERS, by: DEV },
  FIRST_APP,
  INVITE,
  TEAM_HOME,
];
const DEVELOPER_SETUP: readonly Step[] = [
  { ...CHAT, by: "maya@acme.com" },
  DATA,
  NUMBERS,
  FIRST_APP,
  { ...INVITE, by: "maya@acme.com" },
  { ...TEAM_HOME, by: "maya@acme.com" },
];

const LEARN: readonly Step[] = [
  {
    id: "ask",
    title: "Ask a question",
    about: "Try “Anything unusual this week?” You get a number or a chart back.",
    action: "Ask it",
    icon: MessageCircleIcon,
  },
  {
    id: "pin",
    title: "Keep an app on Home",
    about: "Put the pages you check most one click away.",
    action: "Browse apps",
    icon: PinIcon,
  },
  {
    id: "connect",
    title: "Use Dipper in Claude or ChatGPT",
    about: "Ask about the same numbers there, from your phone too.",
    action: "Connect",
    icon: UnplugIcon,
  },
  {
    id: "alert",
    title: "Hear when a number moves",
    about: "Dipper checks on a schedule and tells you when it crosses a line.",
    action: "Set an alert",
    icon: BellIcon,
  },
  {
    id: "skill",
    title: "Teach Dipper a job you repeat",
    about: "Save it as a skill, then run it with one word.",
    action: "Write a skill",
    icon: PenLineIcon,
  },
];

interface ListProps {
  readonly title: string;
  readonly steps: readonly Step[];
  readonly done: readonly string[];
}

/** The step to do next is the only one with a filled button. */
function StepList({ title, steps, done: first}: ListProps): ReactNode {
  const [done, setDone] = useState(first);
  const next = steps.find(({ id, by }) => !done.includes(id) && by === undefined)?.id;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex shrink-0 items-center justify-between gap-3 px-4 pt-3.5 pb-2">
        <h2 className="text-[15px] font-semibold text-foreground">{title}</h2>
        <span className="flex items-center gap-2 text-[12.5px] text-fg-2 tabular-nums">
          <span aria-hidden="true" className="flex gap-1">
            {steps.map(({ id }) => (
              <span
                key={id}
                className={cn(
                  "h-1.5 w-4 rounded-full",
                  done.includes(id) ? "bg-good" : "bg-neutral-bg",
                )}
              />
            ))}
          </span>
          {done.length} of {steps.length}
        </span>
      </header>
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-1">
        {steps.map(({ id, title: name, about, action, icon: Icon, by }) => {
          const finished = done.includes(id);
          const now = id === next;
          return (
            <li
              key={id}
              className={cn(
                "flex items-center gap-3 rounded-control px-2",
                "py-2.5",
                now && "bg-page",
              )}
            >
              <span
                className={cn(
                  "flex size-8 shrink-0 items-center justify-center rounded-control",
                  finished ? "bg-good-bg text-good" : "bg-neutral-bg text-fg-2",
                )}
              >
                {finished ? <CheckIcon className="size-4" /> : <Icon className="size-4" />}
              </span>
              <span className="min-w-0 flex-1">
                <span
                  className={cn(
                    "block text-[13.5px] font-medium",
                    finished ? "text-fg-3" : "text-foreground",
                  )}
                >
                  {name}
                </span>
                {finished ? null : (
                  <span className="block text-[12.5px] leading-[17px] text-fg-2">{about}</span>
                )}
              </span>
              {finished ? null : by === undefined ? (
                <Button
                  size="sm"
                  variant={now ? "default" : "outline"}
                  onClick={() => {
                    setDone((before) => [...before, id]);
                  }}
                >
                  {action}
                </Button>
              ) : (
                <span className="shrink-0 text-right text-[12.5px] text-fg-3">{by}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function HelpLink(): ReactNode {
  return (
    <a
      href="#help"
      className="flex shrink-0 items-center justify-between border-t px-4 py-2.5 text-[12.5px] font-medium text-fg-2 hover:bg-hover"
    >
      Help, docs and your AI limit
      <ChevronRightIcon aria-hidden="true" className="size-3.5" />
    </a>
  );
}

const NEWS = [
  {
    day: "Nov 4",
    title: "Bring a chart from any app onto Home",
    line: "Its filters are yours to change. The app stays as it is.",
    action: "Add a chart",
  },
  {
    day: "Nov 2",
    title: "Answer approval requests in your Inbox",
    line: "Reports, alerts and anything waiting on you, in one place.",
    action: "Open Inbox",
  },
  {
    day: "Oct 30",
    title: "Have a question asked again every week",
    line: "A routine runs it and leaves the answer in your Inbox.",
    action: "Repeat a question",
  },
];

function NewsList(): ReactNode {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center justify-between px-4 pt-3.5 pb-2">
        <h2 className="text-[15px] font-semibold">New in Dipper</h2>
      </header>
      <ul className="min-h-0 flex-1 divide-y overflow-y-auto px-4">
        {NEWS.map(({ day, title, line, action }) => (
          <li key={title} className="flex flex-col items-start gap-1 py-3">
            <span className="flex w-full items-baseline justify-between gap-3">
              <span className="text-[13.5px] font-medium">{title}</span>
              <span className="shrink-0 text-[12px] text-fg-3">{day}</span>
            </span>
            <span className="text-[12.5px] text-fg-2">{line}</span>
            <button
              type="button"
              className="text-[12.5px] font-medium text-brand-strong hover:underline"
            >
              {action}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Draws over the tips tile of the shipped Home, so the rest of the page is the real one. */
function OnTheTile({ children }: { readonly children: ReactNode }): ReactNode {
  const [tile, setTile] = useState<Element | null>(null);
  useEffect(() => {
    const look = () => {
      setTile(document.querySelector('[data-tile="tips"]'));
    };
    const watch = new MutationObserver(look);
    watch.observe(document.body, { childList: true, subtree: true });
    look();
    return () => {
      watch.disconnect();
    };
  }, []);
  return tile === null
    ? null
    : createPortal(
        <div className="absolute inset-1.5 z-10 flex flex-col overflow-hidden rounded-card bg-card shadow-card">
          {children}
          <HelpLink />
        </div>,
        tile,
      );
}

type Place = Pick<HomeTile, "x" | "y" | "w" | "h">;
function placed(layout: HomeLayout, places: Readonly<Record<string, Place>>): HomeLayout {
  return {
    ...layout,
    items: layout.items.map((item) => ({ ...item, ...places[item.id] })),
  };
}
const EMPTY = placed(initialLayout([], []), { tips: { x: 3, y: 0, w: 6, h: 4 } });
const TEAM = placed(sampleLayout(), {
  ask: { x: 4, y: 2, w: 4, h: 1 },
  chats: { x: 4, y: 3, w: 4, h: 3 },
  tips: { x: 8, y: 2, w: 4, h: 4 },
});

const DEVON: Session = sampleSession(
  { current: DEV, role: "developer", groups: ["everyone"] },
  "Devon Park",
);
const SAM = sampleSession();

interface HomeProps {
  readonly session: Session;
  readonly layout: HomeLayout;
  readonly chat?: boolean;
  /** Whether the person has asked things before. */
  readonly regular?: boolean;
  readonly list: ReactNode;
}

const REGULAR = fakeChatApi({
  list: async () => Promise.resolve([...(DESK_CHAT.conversations ?? [])]),
});

function OnHome({ session, layout, chat = true, regular = false, list }: HomeProps): ReactNode {
  const [api] = useState(() =>
    desktopApi(
      { layout, source: "team" },
      { homeAttention: async () => Promise.resolve({ items: [], unavailable: [], total: 0 }) },
    ),
  );
  return (
    <>
      <Shell
        session={session}
        api={api}
        chat={chat ? (regular ? REGULAR : fakeChatApi()) : NO_CHAT}
        routes={[
          {
            path: window.location.pathname,
            page: () => <HomePage api={api} now={DESK_NOW} name={session.name} />,
            current: "home",
          },
        ]}
      />
      <OnTheTile>{list}</OnTheTile>
    </>
  );
}

const CARD = "flex flex-col rounded-card bg-card shadow-card";

function Aside({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className={cn(CARD, "gap-2.5 p-4 text-[13px] text-fg-2")}>
      <h2 className="text-[14px] font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  );
}

const HOW = ["What can you do for me?", "What data can I ask about?", "How do I share a chart?"];
const DOCS = ["Ask your first question", "Check a number", "Set an alert", "All docs"];

function HelpPage(): ReactNode {
  return (
    <main className="mx-auto flex w-full max-w-[1080px] flex-col gap-5 px-6 pt-8 pb-16">
      <h1 className="text-[28px] font-bold tracking-tight">Help</h1>
      <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex flex-col gap-5">
          <div className={CARD}>
            <StepList title="Get to know Dipper" steps={LEARN} done={["ask", "pin"]} />
          </div>
          <div className={cn(CARD, "pb-1")}>
            <NewsList />
          </div>
        </div>
        <div className="flex flex-col gap-5">
          <Aside title="Ask Dipper how">
            <p>It reads the docs and knows what you have access to.</p>
            <div className="flex flex-col items-start gap-1.5">
              {HOW.map((text) => (
                <Button key={text} variant="outline" size="sm">
                  {text}
                </Button>
              ))}
            </div>
          </Aside>
          <Aside title="Read the docs">
            <ul className="flex flex-col gap-1.5">
              {DOCS.map((text) => (
                <li key={text}>
                  <a href="#docs" className="flex items-center gap-2 hover:underline">
                    <BookOpenIcon aria-hidden="true" className="size-3.5 text-fg-3" />
                    {text}
                  </a>
                </li>
              ))}
            </ul>
          </Aside>
          <Aside title="Your AI use this month">
            <p className="text-foreground tabular-nums">
              <strong className="text-[18px]">$3.20</strong> of your $20 limit
            </p>
            <div
              role="meter"
              aria-label="Your AI use this month"
              aria-valuenow={16}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-1.5 overflow-hidden rounded-full bg-neutral-bg"
            >
              <div className="h-full w-[16%] rounded-full bg-water" />
            </div>
            <p>
              At the limit, chat and your routines stop until December 1. Apps, alerts, and Dipper in
              Claude or ChatGPT keep working.
            </p>
          </Aside>
          <Aside title="Your access">
            <p>
              You’re a <strong className="text-foreground">Viewer</strong>: you can ask questions,
              open apps and set alerts. To build apps or raise your limit, ask maya@acme.com.
            </p>
          </Aside>
        </div>
      </div>
    </main>
  );
}

const ADDRESS = "https://acme.dipper.app/mcp";
function ConnectPage(): ReactNode {
  return (
    <main className="mx-auto w-full max-w-[820px] px-6 pt-8 pb-16">
      <SettingsPanel
        title="Apps and devices"
        intro="The apps you let act as you, such as Claude, and where you’re signed in. Ending one works at once."
      >
        <Section title="Use Dipper in Claude or ChatGPT">
          <Rows>
            <Row label="Your Dipper address" hint="The same for everyone here.">
              <code className="rounded-control bg-sunken px-2.5 py-1.5 text-[13px]">{ADDRESS}</code>
              <Button size="sm">
                <CopyIcon /> Copy
              </Button>
            </Row>
            <Row label="Where to paste it" hint="Your plan must allow custom connectors.">
              In Claude or ChatGPT’s settings, add a custom connector.
              <a href="#docs" className="font-medium text-brand-strong hover:underline">
                Step by step
              </a>
            </Row>
            <Row label="Then" hint="You can do this on a phone.">
              Sign in and choose whether it may only read, or make changes too.
            </Row>
          </Rows>
        </Section>
        <Section title="Connected apps">
          <p className="px-5 py-6 text-[13.5px] text-fg-3">No apps are connected yet.</p>
        </Section>
      </SettingsPanel>
    </main>
  );
}

function OnPage({ page }: { readonly page: () => ReactNode }): ReactNode {
  return (
    <Shell
      session={SAM}
      api={sampleApi({ signOut: async () => Promise.resolve() })}
      chat={fakeChatApi()}
      routes={[{ path: window.location.pathname, page }]}
    />
  );
}

const meta = {
  title: "Prototypes/Get started",
  parameters: { layout: "fullscreen" },
} satisfies Meta;
export default meta;
type Story = StoryObj;

/** Day one: an admin opens an empty workspace, before chat is on. */
export const AdminDayOne: Story = {
  render: () => (
    <OnHome
      session={MAYA}
      layout={EMPTY}
      chat={false}
      list={<StepList title="Set up Acme" steps={ADMIN_SETUP} done={[]} />}
    />
  ),
};

/** The same list, once chat is on, for the developer. The admin's steps carry their email. */
export const DeveloperDayOne: Story = {
  render: () => (
    <OnHome
      session={DEVON}
      layout={{
        ...EMPTY,
        items: EMPTY.items.filter(({ id }) => id !== "ask" && id !== "chats"),
      }}
      list={<StepList title="Set up Acme" steps={DEVELOPER_SETUP} done={["chat"]} />}
    />
  ),
};

/** Someone invited to a workspace that already works. */
export const NewPerson: Story = {
  render: () => (
    <OnHome
      session={SAM}
      layout={TEAM}
      list={<StepList title="Get to know Dipper" steps={LEARN} done={[]} />}
    />
  ),
};

/** Months later: the steps are done, and the same place says what is new. */
export const Later: Story = {
  render: () => <OnHome regular session={SAM} layout={TEAM} list={<NewsList />} />,
};

/** Help, in place of Docs in the account menu. */
export const Help: Story = { render: () => <OnPage page={() => <HelpPage />} /> };

/** Where "Connect" leads: a card on a settings page that exists. */
export const ConnectClaude: Story = { render: () => <OnPage page={() => <ConnectPage />} /> };
