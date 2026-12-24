// Home's things to do (concept/interface.md#things-to-do): "Get to know Dipper" for a new person,
// with what they have done checked off, then "New things to do in Dipper", a few things they
// haven't done. Which things, and whether each is done, comes from home.offer.list; the words, the
// icons, and what each button does are here. Every word is fixed or names one of the person's own
// skills, as a starter does (concept/chat.md#starters).
import {
  homeOffersShown,
  isNewThing,
  type HomeThing,
  type HomeThingId,
  type HomeOffers,
  type HomeOffersShown,
  todayIn,
  type SkillSummary,
} from "@dipper/core/browser";
import {
  BellIcon,
  InboxIcon,
  CalendarClockIcon,
  ChevronRightIcon,
  LayoutGridIcon,
  MessageCircleIcon,
  MousePointerClickIcon,
  PenLineIcon,
  PinIcon,
  PlugIcon,
  PlugZapIcon,
  RepeatIcon,
  SheetIcon,
  MapIcon,
  TextQuoteIcon,
  SparklesIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";

import { runSkill, skillTitle } from "../../chat/skills.ts";
import { useLoad, errorMessage, listOf } from "../../data/load.ts";
import { navigate } from "../../navigation/router.tsx";

import { icons, useDesk, type Desk } from "./desk.ts";

/** What a thing's button does: sends words to the chat, or goes to a page. */
type Press = { readonly sends: string } | { readonly goes: string } | { readonly add: true };

interface Words {
  readonly title: string;
  readonly about: string;
  readonly icon: LucideIcon;
  readonly action: string;
  readonly press: Press;
  /** Set where Dipper keeps nothing that shows the thing is done, so pressing its button does. */
  readonly doneOnPress?: true;
}

/** The skill a thing names: one the client wrote if any, and one that asks nothing first. */
function skillToName(skills: readonly SkillSummary[]): string | undefined {
  const ready = skills.filter(
    ({ inputs = [], builds }) => builds !== true && inputs.every(({ required }) => !required),
  );
  return (ready.find(({ kind }) => kind === "client") ?? ready[0])?.name;
}

const ASK = "Anything unusual this week?";
const NEW_APP = "I'd like to make a new app. Ask me what it should show.";

type Named = "skill" | "repeat";

/** The words that never change. */
const FIXED: Readonly<Record<Exclude<HomeThingId, Named>, Words>> = {
  "home-layout": {
    title: "Bring an app onto Home",
    about: "Keep a chart or table here and give it its own filters.",
    icon: LayoutGridIcon,
    action: "Add a widget",
    press: { add: true },
    doneOnPress: true,
  },
  "test-custom-app": {
    title: "Test a custom app",
    about: "Try a button or filter and see what changes, without saving anything.",
    icon: MousePointerClickIcon,
    action: "Choose an app",
    press: {
      sends:
        "Ask me which custom app and control to test. Try it in a read-only browser with app.custom.interact and tell me what happened. Don't edit the app.",
    },
    doneOnPress: true,
  },
  inbox: {
    title: "Share a finding",
    about: "Send a coworker a message with a chart, a link or a request they can answer.",
    icon: InboxIcon,
    action: "Open Inbox",
    press: { goes: "/inbox" },
    doneOnPress: true,
  },
  "ai-settings": {
    title: "Choose your AI models",
    about: "Use your own keys, pick the models Dipper answers with, and set spending limits.",
    icon: PlugZapIcon,
    action: "Open AI and API keys",
    press: { goes: "/settings/api" },
    doneOnPress: true,
  },
  "mcp-servers": {
    title: "Use Gmail, Gorgias or Shopify in chat",
    about: "Add a service your team uses, and say which of its tools run or ask first.",
    icon: PlugIcon,
    action: "Open MCP servers",
    press: { goes: "/settings/mcp-servers" },
    doneOnPress: true,
  },
  "metro-map": {
    title: "Compare US markets",
    about: "See where orders outpace population on a metro map.",
    icon: MapIcon,
    action: "Check my markets",
    press: {
      sends:
        "Can we map orders by US metro area relative to population? Check for a metro code first. Otherwise preview matching by private ZIP and city/state, show coverage and exclusions, and ask before changing the model.",
    },
    doneOnPress: true,
  },
  "dynamic-summary": {
    title: "Add a dynamic summary to an app",
    about: "See what changed in your charts and numbers, in words that update with the data.",
    icon: TextQuoteIcon,
    action: "Add a summary",
    press: {
      sends:
        "Help me choose an app, then add a dynamic summary to its draft. Ask me what it should explain.",
    },
    doneOnPress: true,
  },
  schedules: {
    title: "Choose when data loads run",
    about: "Set weekday hours, pause a refresh or stagger several loads.",
    icon: CalendarClockIcon,
    action: "Open Data health",
    press: { goes: "/data-health" },
    doneOnPress: true,
  },
  ask: {
    title: "Ask a question about your data",
    about: "Plain words in, a number or a chart out.",
    icon: MessageCircleIcon,
    action: `Ask “${ASK}”`,
    press: { sends: ASK },
    doneOnPress: true,
  },
  pin: {
    title: "Pin an app to Home",
    about: "Keep the apps you open most one click away.",
    icon: PinIcon,
    action: "Browse apps",
    press: { goes: "/apps" },
  },
  alert: {
    title: "Set an alert",
    about: "Get an email when a number crosses a line.",
    icon: BellIcon,
    action: "Set an alert",
    press: { sends: "I'd like to set an alert. Ask me which number to watch." },
  },
  build: {
    title: "Build an app",
    about: "Describe a dashboard. Dipper drafts it, and you publish it.",
    icon: LayoutGridIcon,
    action: "Build an app",
    press: { sends: NEW_APP },
    doneOnPress: true,
  },
  spreadsheet: {
    title: "Create a spreadsheet",
    about: "Build a plan with formulas across sheets and share it with your team.",
    icon: SheetIcon,
    action: "Open Apps",
    press: { goes: "/apps" },
    doneOnPress: true,
  },
  "write-skill": {
    title: "Write a skill",
    about: "Teach Dipper a job your team repeats, so everyone gets it done the same way.",
    icon: PenLineIcon,
    action: "Write a skill",
    press: { sends: "I'd like to write a new skill. Ask me what job it should do." },
    doneOnPress: true,
  },
};

/** Each thing's words. `skill` is one of the person's skills to name, when they have one. */
function wordsOf(skill: string | undefined): Readonly<Record<HomeThingId, Words>> {
  const named = skill === undefined ? undefined : skillTitle(skill);
  return {
    ...FIXED,
    skill: {
      title: "Run a skill",
      about: "A skill is a job your team wrote down, done the same way every time.",
      icon: SparklesIcon,
      action: named === undefined ? "See your skills" : `Run ${named}`,
      press: { sends: skill === undefined ? "What skills can I run?" : runSkill(skill) },
      doneOnPress: true,
    },
    repeat: {
      title: "Have Dipper repeat a question",
      about: "A routine runs it on a schedule and leaves the answer in your chat.",
      icon: RepeatIcon,
      action: named === undefined ? "Repeat a question" : `Repeat ${named}`,
      press: {
        sends:
          named === undefined
            ? "I'd like Dipper to repeat a question on a schedule. Ask me which one and how often."
            : `I'd like to run the "${named}" skill on a schedule. Ask me how often.`,
      },
    },
  };
}

type Mark = (id: string, state: "done" | "hidden") => void;
function act(desk: Desk, words: Words): void {
  const { press } = words;
  if ("add" in press) {
    desk.show({ kind: "add", tab: "Charts" });
  } else if ("goes" in press) {
    navigate(press.goes);
  } else {
    desk.chat?.ask({ text: press.sends });
  }
}

function upcoming(
  offers: HomeOffers | undefined,
  desk: Desk,
  words: ReturnType<typeof wordsOf>,
): HomeOffersShown | undefined {
  if (!offers) {
    return undefined;
  }
  const seen = new Set<string>();
  if ((desk.chat?.conversations?.length ?? 0) > 0) {
    seen.add("ask");
  }
  const things = offers.things.filter(
    ({ id }) =>
      (desk.desktop.canSave || !(id === "pin" || id === "home-layout")) &&
      (desk.chat !== undefined || !("sends" in words[id].press)),
  );
  return homeOffersShown({ ...offers, things }, seen);
}

interface TipProps {
  readonly thing: HomeThing;
  readonly words: Words;
  readonly hide?: Mark | undefined;
}
function Tip({ thing, words, hide }: TipProps): ReactNode {
  const desk = useDesk();
  const { now, calendar } = desk;
  const today =
    calendar.state === "loaded"
      ? todayIn(calendar.value.timezone, now)
      : now.toISOString().slice(0, 10);
  const Icon = words.icon;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 items-center gap-2">
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-control text-left text-[13px] outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring"
        title={words.action}
        onClick={() => {
          if (words.doneOnPress) {
            hide?.(thing.id, "done");
          }
          act(desk, words);
        }}
      >
        <span className="desk-tip-icon flex size-9 shrink-0 items-center justify-center rounded-control bg-warning-bg text-warning">
          <Icon aria-hidden="true" className="size-[18px]" />
        </span>
        <span className="min-w-0">
          <span className="flex min-w-0 items-center gap-2 font-semibold">
            <span className="truncate">{words.title}</span>
            {isNewThing(thing, today) ? (
              <span className="rounded-full bg-brand-tint px-1.5 text-[11px] text-brand-strong">
                New
              </span>
            ) : null}
          </span>
          <span className="desk-tip-about line-clamp-2 leading-4 text-fg-2">{words.about}</span>
        </span>
      </button>
      {hide ? (
        <button
          type="button"
          aria-label="Hide this tip"
          title="Hide this tip"
          onClick={() => {
            hide(thing.id, "hidden");
          }}
          className="rounded-control p-1.5 text-fg-3 hover:bg-hover"
        >
          <XIcon className="size-4" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

function Heading({
  shown,
  mark,
}: {
  readonly shown: HomeOffersShown | undefined;
  readonly mark: Mark | undefined;
}): ReactNode {
  const { show } = useDesk();
  return (
    <div className="flex shrink-0 items-center gap-2 pr-5 text-[13px] font-medium text-fg-2">
      {shown?.phase === "start" ? (
        <>
          <span className="desk-tip-intro truncate">
            Get to know Dipper, {shown.done} of {shown.things.length} done
          </span>
          <span className="desk-tip-progress hidden truncate">
            {shown.done} of {shown.things.length} done
          </span>
          {mark ? (
            <button
              className="text-xs whitespace-nowrap hover:underline"
              type="button"
              onClick={() => {
                mark("start", "hidden");
              }}
            >
              Hide list
            </button>
          ) : null}
        </>
      ) : (
        <span className="truncate">Did you know?</span>
      )}
      <button
        type="button"
        className="ml-auto flex shrink-0 items-center gap-1 text-[12px] hover:underline"
        onClick={() => {
          show({ kind: "news" });
        }}
      >
        What’s new
        <ChevronRightIcon aria-hidden="true" className="size-3.5" />
      </button>
    </div>
  );
}

export function Tips(): ReactNode {
  const desk = useDesk();
  const { api, toast, skills } = desk;
  const pins = icons(desk.desktop.layout.items).filter(
    (item) => item.kind === "app" || item.kind === "hub",
  ).length;
  const load = useLoad(api.listHomeOffers, { again: pins });
  const offers = load.state === "loaded" ? load.value : undefined;
  const words = useMemo(() => wordsOf(skillToName(listOf(skills))), [skills]);
  const shown = upcoming(offers, desk, words);
  const [index, set] = useState(0);
  const list = shown?.things.filter((each) => !each.done) ?? [];
  const next = list.length > 0 ? list[index % list.length] : undefined;
  const mark: Mark = (id, state) => {
    void api.markHomeThing(id, state).then(
      (saved) => {
        load.change(() => saved);
        set(0);
      },
      (error: unknown) => {
        toast(errorMessage(error));
      },
    );
  };
  const can = offers?.canMark === true;
  return (
    <>
      <Heading shown={shown} mark={can ? mark : undefined} />
      <div className="flex min-h-0 flex-1 items-center gap-1.5">
        {next ? (
          <Tip thing={next} words={words[next.id]} hide={can ? mark : undefined} />
        ) : (
          <TipStatus load={load} />
        )}
        {list.length > 1 ? (
          <button
            type="button"
            aria-label="Next tip"
            title="Next tip"
            className="rounded-control p-1.5 text-fg-3 hover:bg-hover"
            onClick={() => {
              set((i) => i + 1);
            }}
          >
            <ChevronRightIcon aria-hidden="true" className="size-4" />
          </button>
        ) : null}
      </div>
    </>
  );
}

function TipStatus({ load }: { readonly load: ReturnType<typeof useLoad<HomeOffers>> }): ReactNode {
  if (load.state === "failed") {
    return (
      <button type="button" className="text-sm text-fg-2 hover:underline" onClick={load.retry}>
        Retry tips
      </button>
    );
  }
  return (
    <p className="text-[13px] text-fg-2">
      {load.state === "loading" ? "Loading tips…" : "You’ve caught up on tips."}
    </p>
  );
}
