// Help (concept/interface.md#help): what to do next and what's new, as Home lists them, beside
// ways to ask, the docs, and what the person's own access and AI limit let them do.
import type { UsageStatus } from "@dipper/core/browser";
import { BookOpenIcon } from "lucide-react";
import { useCallback, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { api as dipperApi, type Api, type Session } from "../../api.ts";
import { CARD } from "../../components/card-style.ts";
import { NewsList, StepList } from "../../components/first-steps.tsx";
import { along, SpendBar } from "../../components/spend-bar.tsx";
import { usd } from "../../data/format.ts";
import { orNone, useLoad } from "../../data/load.ts";
import { adminsCan, ROLE_NAMES } from "../../data/person.ts";
import { usePageChat } from "../../page-chat.ts";
import { Loaded } from "../../states/loaded.tsx";
import { usePageTitle } from "../../states/title.ts";

type HelpApi = Pick<Api, "getHomeSteps" | "usageStatus">;

interface HelpPageProps {
  readonly api?: HelpApi;
  readonly session: Session;
}

export function HelpPage({ api = dipperApi, session }: HelpPageProps): ReactNode {
  usePageTitle("Help");
  const steps = useLoad(api.getHomeSteps);
  return (
    <main className="mx-auto flex w-full max-w-[1080px] flex-col gap-5 px-6 pt-8 pb-16">
      <h1 className="text-display font-bold tracking-tight text-foreground">Help</h1>
      <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex flex-col gap-5">
          <Loaded load={steps}>
            {({ list, news }) => (
              <>
                {list === undefined ? null : (
                  <div className={cn(CARD, "p-5")}>
                    <StepList list={list} />
                  </div>
                )}
                {news.length === 0 ? null : (
                  <div className={cn(CARD, "px-5 pt-5 pb-2")}>
                    <NewsList news={news} />
                  </div>
                )}
              </>
            )}
          </Loaded>
        </div>
        <div className="flex flex-col gap-5">
          <Ask />
          <Docs />
          <AiUse api={api} person={session.current} />
          <Access session={session} />
        </div>
      </div>
    </main>
  );
}

function Card({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <section
      aria-label={title}
      className={cn(CARD, "flex flex-col gap-2.5 p-4 text-label text-fg-2")}
    >
      <h2 className="text-body font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  );
}

const QUESTIONS = [
  "What can you do for me?",
  "What data can I ask about?",
  "How do I share a chart?",
] as const;

function Ask(): ReactNode {
  const chat = usePageChat();
  return chat === undefined ? null : (
    <Card title="Ask Dipper how">
      <p>It reads the docs and knows what you have access to.</p>
      <div className="flex flex-col items-start gap-1.5">
        {QUESTIONS.map((text) => (
          <Button
            key={text}
            size="sm"
            variant="outline"
            onClick={() => {
              chat.ask({ text });
            }}
          >
            {text}
          </Button>
        ))}
      </div>
    </Card>
  );
}

const DOCS = [
  ["Ask your first question", "ask-a-question.html"],
  ["Check what a metric counts", "metrics.html"],
  ["Create and publish a dashboard", "build-an-app.html"],
  ["Connect a tool", "connect-a-tool.html"],
  ["All docs", ""],
] as const;

function Docs(): ReactNode {
  return (
    <Card title="Read the docs">
      <ul className="flex flex-col gap-1.5">
        {DOCS.map(([title, page]) => (
          <li key={title}>
            <a
              href={`/docs/${page}`}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-2 rounded-chip hover:underline"
            >
              <BookOpenIcon aria-hidden="true" className="size-3.5 text-fg-3" />
              {title}
            </a>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** What the person spent. An admin's status counts everyone, and lists each person beside it. */
function spentBy({ yours, spentUsd, people = [] }: UsageStatus, person: string | null): number {
  const own = people.find(({ person: each }) => each === person?.toLowerCase());
  return yours === true ? spentUsd : (own?.costUsd ?? 0);
}

const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });

/** The month after one such as 2026-11, by name. */
function monthAfter(month: string): string {
  const [year = 0, number = 1] = month.split("-").map(Number);
  return MONTH.format(Date.UTC(year, number, 1));
}

/** Left out where nobody can ask, or where no database counts what they spend. */
function AiUse({
  api,
  person,
}: {
  readonly api: HelpApi;
  readonly person: string | null;
}): ReactNode {
  const load = useLoad(useCallback(async () => orNone(api.usageStatus()), [api]));
  const chat = usePageChat();
  const status = load.state === "loaded" ? load.value : undefined;
  if (status === undefined || chat === undefined) {
    return null;
  }
  const { yourLimitUsd: limit, month } = status;
  const spent = spentBy(status, person);
  const now = along(spent, limit);
  return (
    <Card title="Your AI use this month">
      <p className="tabular-nums">
        <strong className="text-title font-semibold text-foreground">{usd(spent)}</strong>
        {limit === null ? "" : ` of your ${usd(limit)} limit`}
      </p>
      {now === undefined ? (
        <p>You have no limit of your own.</p>
      ) : (
        <>
          <SpendBar label="Your AI use this month" {...now} />
          <p>
            At the limit, chat and your routines stop until {monthAfter(month)} 1. Apps, alerts, and
            Dipper in Claude or ChatGPT keep working.
          </p>
        </>
      )}
    </Card>
  );
}

const CAN = {
  viewer: "ask questions, open apps and set alerts",
  editor: "ask questions, set alerts and build apps",
  developer: "build apps, bring in data and define numbers",
} as const;

function Access({ session }: { readonly session: Session }): ReactNode {
  const { role, admin, admins } = session;
  if (role === null) {
    return null;
  }
  return (
    <Card title="Your access">
      <p>
        Your role is <strong className="text-foreground">{ROLE_NAMES[role]}</strong>, so you can{" "}
        {CAN[role]}.{" "}
        {admin
          ? "As an admin, you also manage people, limits and settings."
          : adminsCan("change your role or your AI limit", admins)}
      </p>
    </Card>
  );
}
