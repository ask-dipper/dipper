// The first steps, as Home and Help show them, and what's new, as Help does
// (concept/interface.md#first-steps-and-news). Every word, whether a step is done, and what its button does come from home.steps.get.
import type { HomeNews, HomeStep, HomeStepButton, HomeSteps } from "@dipper/core/browser";
import {
  BellIcon,
  CableIcon,
  CheckIcon,
  HouseIcon,
  LayoutGridIcon,
  MessageCircleIcon,
  PenLineIcon,
  PinIcon,
  PlugZapIcon,
  RulerIcon,
  UnplugIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { formatDay } from "../data/format.ts";
import { Link } from "../navigation/router.tsx";
import { usePageChat } from "../page-chat.ts";
import { NewsPicture } from "./news-picture.tsx";

const ICONS: Readonly<Record<HomeStep["id"], LucideIcon>> = {
  chat: PlugZapIcon,
  data: CableIcon,
  numbers: RulerIcon,
  app: LayoutGridIcon,
  invite: UsersIcon,
  home: HouseIcon,
  ask: MessageCircleIcon,
  pin: PinIcon,
  connect: UnplugIcon,
  alert: BellIcon,
  skill: PenLineIcon,
};

/** The page of the step that sets everyone's first Home. */
const HOME = "/";

interface StartProps {
  readonly button: HomeStepButton;
  /** The one to press next, which is filled. */
  readonly next?: boolean;
  /** Sets the Home everyone starts with, where Home itself shows the step. */
  readonly onHome?: (() => void) | undefined;
}

/** Sends its words to the chat, or opens its page. The docs open beside Dipper, in a new tab. */
export function Start({ button, next = false, onHome }: StartProps): ReactNode {
  const chat = usePageChat();
  const look = { size: "sm", variant: next ? "default" : "outline" } as const;
  if ("ask" in button) {
    return chat === undefined ? null : (
      <Button
        {...look}
        onClick={() => {
          chat.ask({ text: button.ask });
        }}
      >
        {button.label}
      </Button>
    );
  }
  if (button.page === HOME && onHome !== undefined) {
    return (
      <Button {...look} onClick={onHome}>
        {button.label}
      </Button>
    );
  }
  return (
    <Button {...look} asChild>
      {button.page.startsWith("/docs/") ? (
        <a href={button.page} target="_blank" rel="noreferrer">
          {button.label}
        </a>
      ) : (
        <Link href={button.page}>{button.label}</Link>
      )}
    </Button>
  );
}

type List = NonNullable<HomeSteps["list"]>;

/** The first step left that the person can do. */
const nextOf = ({ steps }: List): HomeStep | undefined =>
  steps.find(({ done, button }) => !done && button !== undefined);

interface StepListProps extends Pick<StartProps, "onHome"> {
  readonly list: List;
  /** Shows only the next step, where there is room for one. */
  readonly short?: boolean;
}

export function StepList({ list, short = false, onHome }: StepListProps): ReactNode {
  const { title, steps } = list;
  const next = nextOf(list);
  const shown = short ? steps.filter((step) => step === (next ?? steps.find(isLeft))) : steps;
  return (
    <section aria-label={title} className="flex flex-col gap-1.5">
      <header className="flex items-center justify-between gap-3">
        <h2 className={cn("font-semibold text-foreground", short ? "text-label" : "text-lead")}>
          {title}
        </h2>
        <Progress steps={steps} />
      </header>
      <ul className="-mx-2">
        {shown.map((step) =>
          step.done ? (
            <DoneStep key={step.id} title={step.title} />
          ) : (
            <Step key={step.id} step={step} next={!short && step === next} onHome={onHome} />
          ),
        )}
      </ul>
    </section>
  );
}

const isLeft = ({ done }: HomeStep): boolean => !done;

function Progress({ steps }: Pick<List, "steps">): ReactNode {
  return (
    <span className="flex shrink-0 items-center gap-2 text-caption text-fg-2 tabular-nums">
      <span aria-hidden="true" className="flex gap-1">
        {steps.map(({ id, done }) => (
          <span
            key={id}
            className={cn("h-1.5 w-4 rounded-full", done ? "bg-good" : "bg-neutral-bg")}
          />
        ))}
      </span>
      {`${String(steps.filter(({ done }) => done).length)} of ${String(steps.length)}`}
    </span>
  );
}

interface StepProps extends Pick<StartProps, "onHome"> {
  readonly step: HomeStep;
  readonly next: boolean;
}

/** One step left: what to press, or whom to ask. */
function Step({ step, next, onHome }: StepProps): ReactNode {
  const { id, title, about, button, who } = step;
  const Icon = ICONS[id];
  return (
    <li className={cn("flex items-center gap-3 rounded-control px-2 py-2", next && "bg-page")}>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-control bg-neutral-bg text-fg-2">
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-body font-medium text-foreground">{title}</p>
        <p className="text-caption text-pretty text-fg-2">{about}</p>
        {who === undefined ? null : <p className="text-caption wrap-anywhere text-fg-3">{who}</p>}
      </div>
      {button === undefined ? null : <Start button={button} next={next} onHome={onHome} />}
    </li>
  );
}

function DoneStep({ title }: { readonly title: string }): ReactNode {
  return (
    <li className="flex items-center gap-3 px-2 py-2">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-control bg-good-bg text-good">
        <CheckIcon aria-hidden="true" className="size-4" />
      </span>
      <p className="text-body font-medium text-fg-3">
        {title}
        <span className="sr-only">, done</span>
      </p>
    </li>
  );
}

export function NewsList({ news }: { readonly news: readonly HomeNews[] }): ReactNode {
  return (
    <section aria-label="New in Dipper" className="flex flex-col">
      <h2 className="text-lead font-semibold text-foreground">New in Dipper</h2>
      <ul className="divide-y">
        {news.map(({ added, title, about, picture, button }) => (
          <li key={title} className="flex flex-wrap items-center gap-3 py-3 sm:flex-nowrap">
            <NewsPicture picture={picture} className="w-full sm:w-40" />
            <div className="min-w-0 flex-1">
              <p className="text-body font-medium text-foreground">{title}</p>
              <p className="text-caption text-pretty text-fg-2">
                {about} <time className="whitespace-nowrap text-fg-3">{formatDay(added)}</time>
              </p>
            </div>
            <Start button={button} />
          </li>
        ))}
      </ul>
    </section>
  );
}
