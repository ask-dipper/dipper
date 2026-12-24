// PROTOTYPE, throw away. Question: how does Dipper show what it can do, where it is useful, without
// generated text? Four places, one story each or more (Prototypes/In-place prompts):
//
// - Under an answer: fixed next steps, chosen by rule from the person's role. Each sends a fixed
//   message to the chat, as a starter does. Repeating names no cadence: Dipper asks how often.
// - The / menu: a row that writes a skill, and one that lists them all.
// - A Home tile: a question about a number that moved, shown only on hover or focus.
// - Empty places: what the thing is, and one press that starts it.
//
// Every word here is fixed or names one of the person's own things, as starters do
// (concept/chat.md#starters). Nothing is written by an AI model. Made-up Acme data.
import type { ShownAnswer } from "@dipper/agent/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  ArrowRightIcon,
  BellIcon,
  PenLineIcon,
  PlusIcon,
  RepeatIcon,
  SparklesIcon,
  TrendingUpIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { AnswerCard } from "../chat/answer-card.tsx";
import { AgentAnswer } from "../chat/messages.tsx";

const REVENUE = "sales.net_revenue";
const WEEK = "sales.happened_at.week";
const WEEKS = ["2026-09-14", "2026-09-21", "2026-09-28", "2026-10-05", "2026-10-12", "2026-10-19"];
const AMOUNTS = [36_400, 38_100, 35_900, 39_800, 36_800, 41_200];

const ANSWER: ShownAnswer = {
  line: "Net revenue by week, last 6 weeks, all channels.",
  app: {
    id: "answer",
    title: "Net revenue by week, last 6 weeks, all channels.",
    inputs: {
      period: {
        type: "date_range",
        default: { operator: "in_last", count: 6, unit: "week", completed: true },
      },
    },
    datasets: {
      answer: {
        limit: 500,
        measures: [REVENUE],
        timeDimension: {
          dimension: "sales.happened_at",
          granularity: "week",
          dateRange: "$period",
        },
      },
    },
    layout: { fill: { type: "line", id: "answer", dataset: "answer", x: WEEK, y: [REVENUE] } },
  },
  result: {
    columns: [
      { name: WEEK, title: "Week", type: "time" },
      { name: REVENUE, title: "Net revenue", type: "number", aggType: "sum" },
    ],
    current: {
      dates: null,
      rows: WEEKS.map((week, index) => ({ [WEEK]: week, [REVENUE]: AMOUNTS[index] ?? 0 })),
      truncated: false,
    },
    comparison: null,
    note: null,
  },
  asOf: "2026-11-06T11:00:00.000Z",
};

// ---------- Under an answer -------------------------------------------------------------------

type Role = "viewer" | "editor" | "admin";

interface NextStep {
  readonly label: string;
  readonly icon: LucideIcon;
  /** The message the press sends, in fixed words. */
  readonly sends: string;
  /** Who is offered it. Left out, everyone. */
  readonly roles?: readonly Role[];
}

/**
 * The rule: everyone can be alerted and can schedule; people who may edit apps can add the answer
 * to one; people who may write skills can save the steps as one.
 */
const NEXT_STEPS: readonly NextStep[] = [
  {
    label: "Add to app",
    icon: PlusIcon,
    sends: "Add this to an app",
    roles: ["editor", "admin"],
  },
  { label: "Alert me", icon: BellIcon, sends: "Alert me when this changes" },
  // No cadence in the button: Dipper asks how often, as it does for any routine.
  { label: "Repeat this…", icon: RepeatIcon, sends: "Run this again on a schedule" },
  {
    label: "Save as a skill",
    icon: SparklesIcon,
    sends: "Save this as a skill",
    roles: ["admin"],
  },
];

function NextSteps({ role }: { readonly role: Role }): ReactNode {
  const steps = NEXT_STEPS.filter(({ roles }) => roles === undefined || roles.includes(role));
  return (
    <div role="group" aria-label="Next steps" className="flex flex-wrap items-center gap-1.5">
      {steps.map(({ label, icon: Icon, sends }) => (
        <button
          key={label}
          type="button"
          title={`Sends “${sends}”`}
          className="flex h-7 items-center gap-1.5 rounded-full border bg-card px-2.5 text-[12.5px] font-medium text-fg-2 hover:bg-hover hover:text-foreground focus-visible:text-foreground"
        >
          <Icon aria-hidden="true" className="size-3.5" />
          {label}
        </button>
      ))}
    </div>
  );
}

function Answered({ role }: { readonly role: Role }): ReactNode {
  return (
    <div className="flex w-[420px] flex-col gap-3">
      <AnswerCard answer={ANSWER} callId="a1" />
      <AgentAnswer text="Net revenue was **$41,200** last week, up 12% from the week before and the best of the last six." />
      <NextSteps role={role} />
    </div>
  );
}

// ---------- The / menu ------------------------------------------------------------------------

const SKILLS = [
  {
    title: "Returns check",
    hint: "/returns-check",
    about: "Check return rates by product and reason against the trailing weeks.",
  },
  {
    title: "Weekly review",
    hint: "/weekly-review",
    about: "Review last week's business against the week before and the same week last year.",
  },
  {
    title: "Change brief",
    hint: "/change-brief",
    about: "Look into why a metric moved.",
  },
];

const ROW = "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-hover";

/** A stand-in for the ask box's / menu (chat/did-you-mean.tsx), with two rows under the skills. */
function SlashMenu({ role }: { readonly role: Role }): ReactNode {
  return (
    <div className="flex w-[384px] flex-col gap-2">
      <div
        role="listbox"
        aria-label="Skills"
        className="flex flex-col rounded-xl border bg-popover p-1 shadow-pop"
      >
        <p className="px-2.5 pt-1.5 pb-1 text-[12.5px] font-medium text-fg-3">Run a skill</p>
        {SKILLS.map(({ title, hint, about }, index) => (
          <button
            key={hint}
            type="button"
            role="option"
            aria-selected={index === 0}
            className={`${ROW} ${index === 0 ? "bg-hover" : ""}`}
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex items-baseline justify-between gap-x-3">
                <span className="text-[13px] font-medium text-foreground">{title}</span>
                <span className="font-mono text-[12.5px] text-fg-3">{hint}</span>
              </span>
              <span className="line-clamp-1 text-[12.5px] text-fg-2">{about}</span>
            </span>
          </button>
        ))}
        <div aria-hidden="true" className="mx-1 my-1 border-t" />
        {role === "admin" ? (
          <button type="button" role="option" aria-selected={false} className={ROW}>
            <PenLineIcon aria-hidden="true" className="size-4 text-brand-strong" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-[13px] font-medium text-brand-strong">Write a new skill</span>
              <span className="text-[12.5px] text-fg-2">Teach Dipper a job your team repeats.</span>
            </span>
          </button>
        ) : (
          <p className="px-2.5 py-1.5 text-[12.5px] text-fg-2">
            Skills are written by Acme’s admins: Maya and Dev.
          </p>
        )}
        <button type="button" role="option" aria-selected={false} className={ROW}>
          <span className="text-[13px] font-medium text-foreground">See all skills</span>
        </button>
      </div>
      <div className="flex h-12 items-center rounded-3xl border bg-card px-4 text-[14px] shadow-card">
        /
      </div>
    </div>
  );
}

// ---------- A Home tile -----------------------------------------------------------------------

/**
 * A stand-in for a Home metric tile (pages/home/home-metrics.tsx). The question takes no room and
 * shows only while the pointer or the keyboard is on the tile, so eight tiles don't repeat it.
 */
function HomeTile({ shown = false }: { readonly shown?: boolean }): ReactNode {
  return (
    <ul className="w-[230px]">
      <li className="group/tile relative flex min-w-0 flex-col gap-2 overflow-hidden rounded-card bg-card p-4 pb-10 shadow-card">
        <span className="flex items-center gap-2 text-[13.5px] text-fg-2">
          <TrendingUpIcon aria-hidden="true" className="size-4" />
          Refund rate
        </span>
        <span className="text-[28px] leading-none font-bold tracking-tight tabular-nums">7.5%</span>
        <span className="text-[12.5px] text-fg-2">Up 5.1 pts vs. previous period</span>
        <button
          type="button"
          title="Asks “Why did the refund rate change?”"
          className={`absolute inset-x-3 bottom-2 flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-[12.5px] text-fg-2 hover:bg-hover hover:text-foreground focus-visible:opacity-100 group-hover/tile:opacity-100 ${shown ? "opacity-100" : "opacity-0"}`}
        >
          Why did this change?
          <ArrowRightIcon aria-hidden="true" className="size-3.5 text-brand-strong" />
        </button>
      </li>
    </ul>
  );
}

// ---------- Empty places ----------------------------------------------------------------------

function Callout({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <div
      role="note"
      className="flex flex-col items-center gap-2 rounded-card border border-dashed bg-card px-5 py-6 text-center text-sm text-fg-2"
    >
      {children}
    </div>
  );
}

function EmptyPlaces(): ReactNode {
  return (
    <div className="flex w-[560px] flex-col gap-4">
      <Callout>
        <p>No pinned apps yet. Open an app’s ⋯ menu and choose Pin to Home to keep it here.</p>
        <div className="flex gap-2">
          <Button variant="outline" size="sm">
            Browse all apps
          </Button>
          <Button size="sm">Build one with Dipper</Button>
        </div>
      </Callout>
      <Callout>
        <p>No alerts yet. An alert emails you when a check on your data turns true.</p>
        <Button variant="outline" size="sm">
          Alert me when Refund rate passes a number
        </Button>
      </Callout>
      <Callout>
        <p>
          Acme hasn’t written a skill yet. A skill makes Dipper do a job your team repeats the same
          way every time.
        </p>
        <Button size="sm">Write the first one</Button>
      </Callout>
    </div>
  );
}

const meta = {
  title: "Prototypes/In-place prompts",
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** A viewer is offered an alert and a schedule. */
export const UnderAnAnswerViewer: Story = { render: () => <Answered role="viewer" /> };

/** An editor can also add the answer to an app. */
export const UnderAnAnswerEditor: Story = { render: () => <Answered role="editor" /> };

/** An admin can also save the steps as a skill. */
export const UnderAnAnswerAdmin: Story = { render: () => <Answered role="admin" /> };

export const SlashMenuAdmin: Story = { render: () => <SlashMenu role="admin" /> };

/** Someone who can't write skills reads who can. */
export const SlashMenuViewer: Story = { render: () => <SlashMenu role="viewer" /> };

/** At rest a tile shows no question. */
export const OnAHomeTile: Story = { render: () => <HomeTile /> };

/** With the pointer or the keyboard on it, the tile offers the question. */
export const OnAHomeTileHovered: Story = { render: () => <HomeTile shown /> };

export const InEmptyPlaces: Story = { render: () => <EmptyPlaces /> };
