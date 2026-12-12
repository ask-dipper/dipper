// Home (concept/interface.md, "Home"), the daily view for each person: a greeting with the date
// over a thin line of water, their pinned apps, then the apps they opened lately. Someone with no
// pins sees a box saying how to pin, with a link to the Apps page. Without a database behind the server there are no
// pins or recent apps, and Home lists the apps the person can open. With the chat set up, a box to
// ask a question sits under the greeting, then the things to do in Dipper while any are left
// (home-offers.tsx), and the person's recent conversations come last
// (concept/chat.md#home-page); both open the chat panel. A pinned hub's card sits among the pinned
// apps and opens the hub.
import { Problem } from "../../states/problem.tsx";
import type { AppSummary, HubSummary, PinnedApp } from "@dipper/core/browser";
import {
  HistoryIcon,
  LayoutGridIcon,
  MessageCircleIcon,
  PinIcon,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { api as dipperApi, type Api } from "../../api.ts";
import { HomeSky } from "../../brand/home-sky.tsx";
import { AskBox } from "../../chat/ask-box-lazy.tsx";
import { ChatCatalogProvider, placesOf, useChatCatalog } from "../../chat/chat-catalog.ts";
import { usePageChat, type PageChat } from "../../page-chat.ts";
import { pendingActions } from "../../data/action.ts";
import { errorMessage, listOf, useLoad, type Load } from "../../data/load.ts";
import { sinceText } from "../../data/when.ts";
import { usePins, type Pins, type PinsApi } from "../../data/pins.ts";
import { TileError } from "../../states/tile-states.tsx";
import { Link } from "../../navigation/router.tsx";
import { usePageTitle } from "../../states/title.ts";
import {
  AppCard,
  CardGrid,
  Callout,
  CardsSkeleton,
  ConversationRow,
  GreetingSkeleton,
  Note,
  RecentRow,
  RowList,
  RowsSkeleton,
  Section,
} from "./home-parts.tsx";
import { HomeMetricsSection, type HomeMetricsApi } from "./home-metrics.tsx";
import { HomeOffersSection, type HomeOffersApi } from "./home-offers.tsx";
import { moonPath, moonPhase } from "./home-moon.ts";
import { dateLine, greeting } from "./home-words.ts";

type HomeApi = Pick<Api, "listApps" | "listHubs" | "unpinHub" | "calendar"> &
  PinsApi &
  HomeMetricsApi &
  HomeOffersApi;

/** Enough to get back to this week's work. The Apps page lists the rest. */
const RECENT_LIMIT = 8;

/** The chat panel lists the rest. */
const CONVERSATION_LIMIT = 5;

const HOW_TO_PIN =
  "No pinned apps yet. Open an app's ⋯ menu and choose Pin to Home to keep it here.";

/** The client's calendar (calendar.get): its time zone sets Home's days. */
type Calendar = Load<{ readonly timezone: string }>;

interface GreetingProps {
  readonly calendar: Calendar;
  readonly now: Date;
  readonly name: string | undefined;
}

/** Waits for the client's time zone, and greets in the browser's if it doesn't come. */
function Greeting({ calendar, now, name }: GreetingProps): ReactNode {
  if (calendar.state === "loading") {
    return <GreetingSkeleton />;
  }
  const timeZone = calendar.state === "loaded" ? calendar.value.timezone : undefined;
  return (
    <header className="relative flex flex-col gap-1 pr-14 min-[601px]:pr-[calc(10%+32px)]">
      <span aria-hidden="true" className="home-orb pointer-events-none absolute">
        <svg viewBox="-10 -10 20 20" className="home-moon">
          <circle r="10" />
          <path d={moonPath(moonPhase(now))} />
        </svg>
      </span>
      <h1 className="text-[40px] leading-tight font-extrabold tracking-[-0.035em] text-foreground">
        {greeting(now, timeZone, name)}
      </h1>
      <p className="text-[14px] text-fg-2">{dateLine(now, timeZone)}</p>
    </header>
  );
}

function Cards({ apps }: { readonly apps: readonly AppSummary[] }): ReactNode {
  return (
    <CardGrid>
      {apps.map((app) => (
        <AppCard key={app.id} app={app} />
      ))}
    </CardGrid>
  );
}

/** The apps when pins can't be kept: every app the person can open. */
function YourApps({ apps }: { readonly apps: readonly AppSummary[] }): ReactNode {
  return (
    <Section title="Your apps" icon={LayoutGridIcon}>
      {apps.length === 0 ? (
        <Note>No apps to open yet. Apps shared with you will show up here.</Note>
      ) : (
        <Cards apps={apps} />
      )}
    </Section>
  );
}

/** A new person's start: how to pin, and the way to every app they can open. */
function NoPins(): ReactNode {
  return (
    <Section title="Pinned apps" icon={PinIcon}>
      <Callout>
        <p>{HOW_TO_PIN}</p>
        <Link href="/apps" className="font-medium text-brand-strong hover:underline">
          Browse all apps
        </Link>
      </Callout>
    </Section>
  );
}

/** What Home's pins are drawn from: the apps and hubs the person can open, and how to unpin a hub. */
interface Pinnable {
  readonly apps: readonly AppSummary[];
  readonly hubs: readonly HubSummary[];
  readonly unpinHub: Api["unpinHub"];
}

interface PinnedCard {
  readonly item: AppSummary | HubSummary;
  readonly hub: boolean;
}

/** The pins' cards, in the order pinned. A pin of something the person can't open is left out. */
function cardsOf({ apps, hubs }: Pinnable, pins: readonly PinnedApp[]): PinnedCard[] {
  const app = new Map(apps.map((each) => [each.id, each]));
  const hub = new Map(hubs.map((each) => [each.id, each]));
  return pins.flatMap(({ id, kind }) => {
    const item = kind === "hub" ? hub.get(id) : app.get(id);
    return item === undefined ? [] : [{ item, hub: kind === "hub" }];
  });
}

interface PinnedProps {
  readonly from: Pinnable;
  readonly pins: Pins;
}

const pinKey = ({ item, hub }: PinnedCard): string => `${hub ? "hub" : "app"}:${item.id}`;

function Pinned({ from, pins }: PinnedProps): ReactNode {
  const [changes] = useState(pendingActions);
  const pending = changes.use();
  const [problem, setProblem] = useState<string>();
  const { pinned, unpin, setPinned } = pins;
  if (pinned.state === "loading") {
    return <CardsSkeleton />;
  }
  if (pinned.state === "failed") {
    return <YourApps apps={from.apps} />;
  }
  const shown = cardsOf(from, pinned.value);
  if (shown.length === 0) {
    return <NoPins />;
  }
  const unpinning = (card: PinnedCard) => (): void => {
    const { item, hub } = card;
    void changes.run(pinKey(card), async () => {
      setProblem(undefined);
      try {
        await (hub ? from.unpinHub(item.id).then(setPinned) : unpin(item.id));
      } catch (error) {
        setProblem(`Couldn’t unpin ${item.title}. ${errorMessage(error)}`);
      }
    });
  };
  return (
    <Section title="Pinned apps" icon={PinIcon}>
      <Problem text={problem} className="text-sm text-fg-2" />
      <CardGrid>
        {shown.map((card) => (
          <AppCard
            key={pinKey(card)}
            app={card.item}
            hub={card.hub}
            unpinning={pending.has(pinKey(card))}
            onUnpin={unpinning(card)}
          />
        ))}
      </CardGrid>
    </Section>
  );
}

interface CalendarErrorProps {
  readonly title: string;
  readonly icon: LucideIcon;
  readonly calendar: Extract<Calendar, { readonly state: "failed" }>;
}

/** A list's rows say when in the client's days, so without its calendar they don't show. */
function CalendarError({ title, icon, calendar }: CalendarErrorProps): ReactNode {
  return (
    <Section title={title} icon={icon}>
      <TileError
        heading="Couldn’t load the client’s calendar."
        message={calendar.message}
        onRetry={calendar.retry}
      />
    </Section>
  );
}

interface RecentProps {
  readonly apps: readonly AppSummary[];
  readonly recent: Pins["recent"];
  readonly calendar: Calendar;
  readonly now: Date;
}

/** The apps the person opened lately, pinned ones too. Hidden when they can't be kept. */
function Recent({ apps, recent, calendar, now }: RecentProps): ReactNode {
  if (recent.state === "failed") {
    return null;
  }
  if (recent.state === "loading" || calendar.state === "loading") {
    return <RowsSkeleton />;
  }
  if (calendar.state === "failed") {
    return <CalendarError title="Recently opened" icon={HistoryIcon} calendar={calendar} />;
  }
  const { timezone } = calendar.value;
  const byId = new Map(apps.map((app) => [app.id, app]));
  const rows = recent.value
    .toSorted((a, b) => b.openedAt.localeCompare(a.openedAt))
    .flatMap(({ id, openedAt }) => {
      const app = byId.get(id);
      return app === undefined ? [] : [{ app, openedAt }];
    })
    .slice(0, RECENT_LIMIT);
  return (
    <Section title="Recently opened" icon={HistoryIcon}>
      {rows.length === 0 ? (
        <Note>Apps you open show up here, so you can get back to them in one click.</Note>
      ) : (
        <RowList>
          {rows.map(({ app, openedAt }) => (
            <RecentRow
              key={app.id}
              app={app}
              openedAt={openedAt}
              ago={sinceText(openedAt, now, timezone)}
            />
          ))}
        </RowList>
      )}
    </Section>
  );
}

interface HomeAppsProps {
  readonly apps: Load<AppSummary[]>;
  /** The hubs a pin may name, and how to unpin one. */
  readonly hubs: Omit<Pinnable, "apps">;
  readonly pins: Pins;
  readonly calendar: Calendar;
  readonly now: Date;
}

function HomeApps({ apps, hubs, pins, calendar, now }: HomeAppsProps): ReactNode {
  switch (apps.state) {
    case "loading":
      return (
        <>
          <CardsSkeleton />
          <RowsSkeleton />
        </>
      );
    case "failed":
      return (
        <TileError heading="Couldn’t load your apps." message={apps.message} onRetry={apps.retry} />
      );
    case "loaded":
      return (
        <>
          <Pinned from={{ apps: apps.value, ...hubs }} pins={pins} />
          <Recent apps={apps.value} recent={pins.recent} calendar={calendar} now={now} />
        </>
      );
  }
}

interface ConversationsProps {
  readonly chat: PageChat;
  readonly calendar: Calendar;
  readonly now: Date;
}

/** The conversations the person last asked or heard back in. Each opens in the chat panel. */
function Conversations({ chat, calendar, now }: ConversationsProps): ReactNode {
  // Ones already loaded stay, even when loading them again failed.
  if (chat.conversations === undefined && chat.failed !== undefined) {
    return (
      <Section title="Recent conversations" icon={MessageCircleIcon}>
        <TileError
          heading="Couldn’t load your conversations."
          message={chat.failed.message}
          onRetry={chat.failed.retry}
        />
      </Section>
    );
  }
  if (chat.conversations === undefined || calendar.state === "loading") {
    return <RowsSkeleton />;
  }
  if (calendar.state === "failed") {
    return (
      <CalendarError title="Recent conversations" icon={MessageCircleIcon} calendar={calendar} />
    );
  }
  const { timezone } = calendar.value;
  // One with no message yet has no name to show.
  const rows = chat.conversations
    .filter(({ title }) => title !== "")
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, CONVERSATION_LIMIT);
  return (
    <Section title="Recent conversations" icon={MessageCircleIcon}>
      {rows.length === 0 ? (
        <Note>Questions you ask Dipper show up here, so you can pick one back up.</Note>
      ) : (
        <RowList>
          {rows.map(({ id, title, updatedAt, unread, waiting }) => (
            <ConversationRow
              key={id}
              title={title}
              updatedAt={updatedAt}
              ago={sinceText(updatedAt, now, timezone)}
              unread={unread}
              waiting={waiting}
              onOpen={() => {
                chat.open(id);
              }}
            />
          ))}
        </RowList>
      )}
    </Section>
  );
}

interface HomeQuestionProps {
  readonly chat: PageChat;
  readonly apps: Load<readonly AppSummary[]>;
  readonly hubs: Load<readonly HubSummary[]>;
}

/** The ask box can offer @ mentions from the same reads as the cards, even with the panel closed. */
function HomeQuestion({ chat, apps, hubs }: HomeQuestionProps): ReactNode {
  const catalog = useChatCatalog();
  const value = useMemo(
    () => ({ ...catalog, places: placesOf(listOf(apps), listOf(hubs)) }),
    [catalog, apps, hubs],
  );
  return (
    <ChatCatalogProvider value={value}>
      <AskBox placeholder="Ask about sales, returns, or anything in your apps…" onSend={chat.ask} />
    </ChatCatalogProvider>
  );
}

interface HomePageProps {
  readonly api?: HomeApi;
  /** The person's name, when the sign-in gave one. Without it, Home greets without a name. */
  readonly name?: string | undefined;
  /** The time to greet for. Stories and tests pin it; the page takes the time it opened. */
  readonly now?: Date | undefined;
}

export function HomePage({ api = dipperApi, name, now }: HomePageProps): ReactNode {
  usePageTitle("Home");
  const [opened] = useState(() => new Date());
  const clock = now ?? opened;
  const calendar = useLoad(useCallback(async () => api.calendar(), [api]));
  const apps = useLoad(useCallback(async () => api.listApps(), [api]));
  // Hubs that don't load leave their pins out, and the apps still show.
  const hubs = useLoad(useCallback(async () => api.listHubs(), [api]));
  const pinnable = useMemo(
    () => ({ hubs: hubs.state === "loaded" ? hubs.value : [], unpinHub: api.unpinHub }),
    [hubs, api],
  );
  // Coming back to Home shows what was pinned or opened since.
  const pins = usePins(api, { refreshOnMount: true });
  const chat = usePageChat();
  return (
    <HomeSky now={now}>
      <main className="mx-auto flex w-full max-w-[960px] flex-col gap-10 px-6 pt-12 pb-16">
        <Greeting calendar={calendar} now={clock} name={name} />
        {chat === undefined ? null : <HomeQuestion chat={chat} apps={apps} hubs={hubs} />}
        {chat === undefined ? null : <HomeOffersSection api={api} chat={chat} now={clock} />}
        <HomeMetricsSection api={api} calendar={calendar} now={clock} />
        <HomeApps apps={apps} hubs={pinnable} pins={pins} calendar={calendar} now={clock} />
        {chat === undefined ? null : <Conversations chat={chat} calendar={calendar} now={clock} />}
      </main>
    </HomeSky>
  );
}
