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
  type SkillSummary,
} from "@dipper/core/browser";
import {
  BellIcon,
  InboxIcon,
  CalendarClockIcon,
  CheckIcon,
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
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import type { Api } from "../../api.ts";
import { runSkill, skillTitle } from "../../chat/skills.ts";
import { useLoad } from "../../data/load.ts";
import { navigate } from "../../navigation/router.tsx";
import type { PageChat } from "../../page-chat.ts";
import { Section } from "./home-parts.tsx";

export type HomeOffersApi = Pick<Api, "listHomeOffers" | "markHomeThing" | "listSkills">;

/** What a thing's button does: sends words to the chat, or goes to a page. */
type Press = { readonly sends: string } | { readonly goes: string };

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

interface RowProps {
  readonly thing: HomeThing;
  readonly words: Words;
  readonly isNew: boolean;
  readonly onPress: () => void;
  /** Hides the thing. Left out where a thing can't be hidden on its own. */
  readonly onHide?: (() => void) | undefined;
}

function StepIcon({
  done,
  icon: Icon,
}: {
  readonly done: boolean;
  readonly icon: LucideIcon;
}): ReactNode {
  return (
    <span
      className={`flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 ${done ? "bg-good-bg text-good" : "bg-hover text-fg-2"}`}
    >
      <Icon
        aria-hidden="true"
        className={`size-4 motion-safe:transition-[opacity,scale] motion-safe:duration-150 ${done ? "scale-75 opacity-0" : ""}`}
      />
      <CheckIcon
        aria-hidden={!done}
        aria-label={done ? "Done" : undefined}
        className={`absolute size-4 motion-safe:transition-[opacity,scale] motion-safe:duration-150 ${done ? "" : "scale-75 opacity-0"}`}
      />
    </span>
  );
}

function Row({ thing, words, isNew, onPress, onHide }: RowProps): ReactNode {
  const { title, about, icon: Icon, action } = words;
  const { done } = thing;
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <StepIcon done={done} icon={Icon} />
      <span className="flex min-w-0 flex-1 basis-56 flex-col">
        <span className="flex flex-wrap items-center gap-x-2 text-[14px] font-medium text-foreground">
          <span className={`transition-colors duration-150 ${done ? "text-fg-2" : ""}`}>
            {title}
          </span>
          {isNew ? (
            <span className="rounded-full bg-brand-tint px-2 py-px text-[12.5px] font-semibold text-brand-strong">
              New
            </span>
          ) : null}
        </span>
        {done ? null : <span className="text-[13px] text-fg-2">{about}</span>}
      </span>
      {done ? null : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          data-dipper-next={"sends" in words.press ? words.press.sends : undefined}
          onClick={onPress}
        >
          {action}
        </Button>
      )}
      {done || onHide === undefined ? null : (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Hide “${title}”`}
          className="shrink-0"
          onClick={onHide}
        >
          <XIcon />
        </Button>
      )}
    </li>
  );
}

interface HomeOffersProps {
  readonly api: HomeOffersApi;
  /** The chat most things are done in. Without it, Home offers none. */
  readonly chat: PageChat;
  readonly now: Date;
}

/** The list's state: what the server last said, which a mark replaces. */
function useOffers(api: HomeOffersApi): {
  readonly offers: HomeOffers | undefined;
  readonly mark: (thing: string, state: "done" | "hidden") => void;
} {
  const load = useLoad(useCallback(async () => api.listHomeOffers(), [api]));
  const loaded = load.state === "loaded" ? load.value : undefined;
  // What a mark answered, and the read it followed. A newer read wins over it.
  const [marked, setMarked] = useState<{ after: HomeOffers | undefined; offers: HomeOffers }>();
  const mark = useCallback(
    (thing: string, state: "done" | "hidden") => {
      // A mark that fails leaves the list as it was, and the next visit offers the thing again.
      api.markHomeThing(thing, state).then(
        (offers) => {
          setMarked({ after: loaded, offers });
        },
        () => undefined,
      );
    },
    [api, loaded],
  );
  return { offers: marked !== undefined && marked.after === loaded ? marked.offers : loaded, mark };
}

/** Does what a thing's button does: goes to a page, or sends its words to the chat. */
function go(does: Press, chat: PageChat): void {
  if ("goes" in does) {
    navigate(does.goes);
    return;
  }
  chat.ask({ text: does.sends });
}

interface ProgressProps {
  readonly done: number;
  readonly of: number;
  /** Hides the first things. Left out where nothing can be kept. */
  readonly onHide: (() => void) | undefined;
}

/** How far through the first things the person is, and the way to put them away. */
function Progress({ done, of, onHide }: ProgressProps): ReactNode {
  const pct = of > 0 ? Math.min(100, (done / of) * 100) : 0;
  return (
    <span className="flex shrink-0 items-center gap-2.5 text-[13px] whitespace-nowrap text-fg-2 tabular-nums">
      <span>
        {done} of {of} done
      </span>
      <span aria-hidden="true" className="h-1.5 w-16 overflow-hidden rounded-full bg-sunken">
        <span
          className="block h-full rounded-full bg-good motion-safe:transition-[width] motion-safe:duration-[240ms]"
          style={{ width: `${String(pct)}%` }}
        />
      </span>
      {onHide === undefined ? null : (
        <Button type="button" variant="ghost" size="sm" onClick={onHide}>
          Hide
        </Button>
      )}
    </span>
  );
}

interface ListProps extends HomeOffersProps {
  readonly offers: HomeOffers;
  readonly shown: HomeOffersShown;
  readonly mark: (thing: string, state: "done" | "hidden") => void;
}

/** The list once there is something to show. Only then are the person's skills read, to name one. */
function OfferList({ api, chat, now, offers, shown, mark }: ListProps): ReactNode {
  const skills = useLoad(useCallback(async () => api.listSkills(), [api]));
  const words = useMemo(
    () => wordsOf(skills.state === "loaded" ? skillToName(skills.value) : undefined),
    [skills],
  );
  const today = now.toISOString().slice(0, 10);
  const press = (thing: HomeThing) => (): void => {
    const { press: does, doneOnPress } = words[thing.id];
    if (doneOnPress === true && offers.canMark) {
      mark(thing.id, "done");
    }
    go(does, chat);
  };
  const starting = shown.phase === "start";
  return (
    <Section
      title={starting ? "Get to know Dipper" : "New things to do in Dipper"}
      icon={SparklesIcon}
      action={
        starting ? (
          <Progress
            done={shown.done}
            of={shown.things.length}
            onHide={
              offers.canMark
                ? () => {
                    mark("start", "hidden");
                  }
                : undefined
            }
          />
        ) : undefined
      }
    >
      <ul className="flex flex-col divide-y rounded-card bg-card shadow-card">
        {shown.things.map((thing) => (
          <Row
            key={thing.id}
            thing={thing}
            words={words[thing.id]}
            isNew={isNewThing(thing, today)}
            onPress={press(thing)}
            onHide={
              starting || !offers.canMark
                ? undefined
                : () => {
                    mark(thing.id, "hidden");
                  }
            }
          />
        ))}
      </ul>
    </Section>
  );
}

/**
 * The things to do. Nothing while it loads, where it can't be read, and once nothing is left: the
 * list is an offer, so Home never holds a place for it.
 */
export function HomeOffersSection(props: HomeOffersProps): ReactNode {
  const { api, chat } = props;
  const { offers, mark } = useOffers(api);
  // A conversation shows the person has asked a question, whatever started it.
  const seen = useMemo(
    () => new Set((chat.conversations ?? []).length > 0 ? ["ask"] : []),
    [chat.conversations],
  );
  const shown = offers === undefined ? undefined : homeOffersShown(offers, seen);
  return offers === undefined || shown === undefined ? null : (
    <OfferList {...props} offers={offers} shown={shown} mark={mark} />
  );
}
