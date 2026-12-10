// PROTOTYPE, throw away. Question: can one list on Home teach a new person Dipper, then keep
// introducing deeper and new features after onboarding? Stories under Prototypes/Home to-do.
//
// The rules this mock assumes, none of which need an AI model:
//
// - The list is a fixed catalog that ships with Dipper. Each thing says who it is for (a role),
//   how Dipper knows it is done (real state: a pin, an alert, a routine, a skill run), and the
//   release that added it.
// - In a person's first weeks the heading is "Get to know Dipper" and the list shows progress.
// - Once those are done or hidden, the heading becomes "New things to do in Dipper". It shows at
//   most three things the person hasn't done: what a release added since they last looked, marked
//   New, then deeper features they haven't tried.
// - A thing leaves when it is done or the person hides it, and never comes back.
// - With nothing left, the section is gone from Home.
//
// Each button sends fixed words that name one of the person's own things, as starters do
// (concept/chat.md#starters). Made-up Acme data.
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  BellIcon,
  CheckIcon,
  LayoutGridIcon,
  type LucideIcon,
  MessageCircleIcon,
  PenLineIcon,
  PinIcon,
  PlugIcon,
  RepeatIcon,
  SparklesIcon,
  WavesIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Section } from "../pages/home/home-parts.tsx";

interface Thing {
  readonly title: string;
  /** One line on what it is, in fixed words. */
  readonly about: string;
  readonly icon: LucideIcon;
  /** The button's words, which name one of the person's own things. */
  readonly action: string;
  readonly done?: boolean;
  /** Set for a thing a release added since the person last looked, such as "Added Dec 8". */
  readonly added?: string;
}

const ASK: Thing = {
  title: "Ask a question about your data",
  about: "Plain words in, a number or a chart out.",
  icon: MessageCircleIcon,
  action: "Ask about Net revenue",
  done: true,
};
const PIN: Thing = {
  title: "Pin an app to Home",
  about: "Keep the apps you open most one click away.",
  icon: PinIcon,
  action: "Browse apps",
  done: true,
};
const SKILL: Thing = {
  title: "Run a skill",
  about: "A skill is a job your team wrote down. Acme has 5.",
  icon: SparklesIcon,
  action: "Run Weekly review",
};
const ALERT: Thing = {
  title: "Set an alert",
  about: "Get an email when a number crosses a line.",
  icon: BellIcon,
  action: "Alert me on Refund rate",
};
const REPEAT: Thing = {
  title: "Have Dipper repeat a question",
  about: "A routine runs it on a schedule and leaves the answer in your chat.",
  icon: RepeatIcon,
  action: "Repeat Weekly review",
};
const WRITE: Thing = {
  title: "Write a skill",
  about: "Teach Dipper a job your team repeats, so everyone gets it done the same way.",
  icon: PenLineIcon,
  action: "Write a skill",
};
const CONNECT: Thing = {
  title: "Use Dipper in Claude or ChatGPT",
  about: "The same numbers and skills, from the chat app you already use.",
  icon: PlugIcon,
  action: "Connect",
};
const BUILD: Thing = {
  title: "Build an app",
  about: "Describe a dashboard. Dipper drafts it, and you publish it.",
  icon: LayoutGridIcon,
  action: "Build an app",
};
const WATERFALL: Thing = {
  title: "See what drove a change, as a waterfall",
  about: "A driver tree now draws each driver's share of the change across its top.",
  icon: WavesIcon,
  action: "Open Revenue drivers",
  added: "Added Dec 8",
};

interface RowProps {
  readonly thing: Thing;
  /** Whether the person can hide the thing. The first weeks' list hides as a whole. */
  readonly hides: boolean;
}

function Row({ thing, hides }: RowProps): ReactNode {
  const { title, about, icon: Icon, action, done = false, added } = thing;
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <span
        className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${done ? "bg-good-bg text-good" : "bg-hover text-fg-2"}`}
      >
        {done ? (
          <CheckIcon aria-label="Done" className="size-4" />
        ) : (
          <Icon aria-hidden="true" className="size-4" />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex flex-wrap items-center gap-x-2 text-[14px] font-medium text-foreground">
          <span className={done ? "text-fg-2" : undefined}>{title}</span>
          {added === undefined ? null : (
            <span className="rounded-full bg-brand-tint px-2 py-px text-[11.5px] font-semibold text-brand-strong">
              New · {added}
            </span>
          )}
        </span>
        {done ? null : <span className="text-[13px] text-fg-2">{about}</span>}
      </span>
      {done ? null : (
        <Button variant="outline" size="sm" className="shrink-0">
          {action}
        </Button>
      )}
      {done || !hides ? null : (
        <Button variant="ghost" size="icon-sm" aria-label={`Hide ${title}`} className="shrink-0">
          <XIcon />
        </Button>
      )}
    </li>
  );
}

interface ListProps {
  readonly title: string;
  readonly things: readonly Thing[];
  /** The first weeks' list counts what is done and hides as a whole. */
  readonly onboarding?: boolean;
}

function ToDo({ title, things, onboarding = false }: ListProps): ReactNode {
  const done = things.filter((thing) => thing.done === true).length;
  return (
    <div className="mx-auto w-[912px] max-w-full p-8">
      <Section
        title={title}
        icon={SparklesIcon}
        action={
          onboarding ? (
            <span className="flex items-center gap-3 text-[13px] text-fg-2">
              {done} of {things.length} done
              <Button variant="ghost" size="sm">
                Hide
              </Button>
            </span>
          ) : (
            <Button variant="ghost" size="sm">
              See everything Dipper can do
            </Button>
          )
        }
      >
        <ul className="flex flex-col divide-y rounded-card bg-card shadow-card">
          {things.map((thing) => (
            <Row key={thing.title} thing={thing} hides={!onboarding} />
          ))}
        </ul>
      </Section>
    </div>
  );
}

const meta = {
  title: "Prototypes/Home to-do",
  component: ToDo,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ToDo>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A viewer's first weeks: what anyone can do, with what they have done checked off. */
export const FirstWeeksViewer: Story = {
  args: { title: "Get to know Dipper", onboarding: true, things: [ASK, PIN, SKILL, ALERT, REPEAT] },
};

/** An admin's first weeks also hold what only they can do. */
export const FirstWeeksAdmin: Story = {
  args: {
    title: "Get to know Dipper",
    onboarding: true,
    things: [ASK, PIN, SKILL, BUILD, WRITE, CONNECT],
  },
};

/** Later: what a release added, then deeper features the person hasn't tried. Three at most. */
export const NewThingsLater: Story = {
  args: { title: "New things to do in Dipper", things: [WATERFALL, REPEAT, CONNECT] },
};

/** One thing left. With none, Home has no such section. */
export const OneThingLeft: Story = {
  args: { title: "New things to do in Dipper", things: [WATERFALL] },
};
