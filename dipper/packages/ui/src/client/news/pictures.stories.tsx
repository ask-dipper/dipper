// The picture of each piece of news in "New in Dipper", one story each, named after its id in NEWS
// (packages/core/src/home/steps.ts). Help and Inbox show them as saved files: after a change here,
// run `pnpm news:pictures <id>` (docs/release-policy.md).
import type {
  AccessList,
  CustomPackageView,
  InboxItem,
  RoutineView,
  Workbook,
} from "@dipper/core/browser";
import { composeStory, type Meta, type StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { within } from "storybook/test";
import trackerDark from "../../../stories/news/template-account-tracker-dark.webp";
import trackerLight from "../../../stories/news/template-account-tracker-light.webp";
import retentionDark from "../../../stories/news/template-retention-dark.webp";
import retentionLight from "../../../stories/news/template-retention-light.webp";
import reviewDark from "../../../stories/news/template-weekly-review-dark.webp";
import reviewLight from "../../../stories/news/template-weekly-review-light.webp";
import { Crop, NewsStage, wordsIn } from "../../../stories/news-picture.tsx";
import { CRM_APP, CRM_BUNDLE, CRM_PACKAGE, SETTING } from "../../../stories/sample-custom-app.ts";
import { MAYA, sampleApi } from "../../../stories/sample.ts";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { KEEPER } from "../../../test/client/chat/sample-keeper.ts";
import { fakeApi, liveApp } from "../../../test/client/fake-api.ts";
import { ACCESS } from "../../../test/client/settings/people-sample.ts";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { RoutineController } from "../chat/chat-controller.ts";
import { ActiveRoutineHeader } from "../chat/routine-header.tsx";
import summaryMeta, { Briefing } from "../components/kinds/dynamic-summary.stories.tsx";
import metroMeta, { Ranking } from "../components/map.stories.tsx";
import appMeta, { EditingADraft } from "../pages/app/app-page.stories.tsx";
import healthMeta, { CustomSchedule } from "../pages/data-health/data-health.stories.tsx";
import { SqlSource } from "../pages/data/sql-source.tsx";
import homeMeta, { HillsDesktop } from "../pages/home/home.stories.tsx";
import { OpenedApp } from "../pages/app/opened-app.tsx";
import { InboxPage } from "../pages/inbox/inbox.tsx";
import knowledgeMeta, {
  AboutTheCompany,
  AsAnAdmin,
} from "../pages/knowledge/knowledge.stories.tsx";
import aiMeta, { Everything } from "../pages/settings/api/page.stories.tsx";
import mcpMeta, { ServerTools } from "../pages/settings/mcp.stories.tsx";
import settingsMeta, { ProfileMoreTechnical } from "../pages/settings/settings.stories.tsx";
import { SettingsPage } from "../pages/settings/settings.tsx";
import { useDark } from "../theme/mode.ts";
import { WorkbookPage } from "../workbook/page.tsx";

const nothing = (): void => undefined;
const never = async (): Promise<void> => Promise.resolve();
const ME = "maya@acme.com";
const NOW = "2026-12-04T15:00:00.000Z";

function Sheet({ src, className }: { readonly src: string; readonly className: string }) {
  return (
    <img
      src={src}
      alt=""
      className={cn("absolute rounded-card border border-border shadow-pop", className)}
    />
  );
}

/** Three real templates, with the one the words name in front. Copies of templates/. */
function Templates(): ReactNode {
  const dark = useDark();
  return (
    <NewsStage>
      <Sheet
        src={dark ? trackerDark : trackerLight}
        className="top-14 -left-10 w-[340px] -rotate-6"
      />
      <Sheet
        src={dark ? retentionDark : retentionLight}
        className="top-14 -right-10 w-[340px] rotate-6"
      />
      <Sheet src={dark ? reviewDark : reviewLight} className="top-[58px] left-[130px] w-[460px]" />
    </NewsStage>
  );
}

const ROUTINE: RoutineView = {
  id: "r-briefing",
  owner: "routine:r-briefing",
  name: "Monday sales briefing",
  kind: "recurring",
  schedule: "0 8 * * 1",
  runAt: null,
  delivery: "always",
  state: "active",
  pausedReason: null,
  createdAt: "2026-11-15T14:00:00.000Z",
  updatedAt: "2026-12-05T14:00:00.000Z",
  lastRun: null,
  spendUsd: 0.42,
  scheduleInWords: "Mondays at 8:00 AM",
  nextRunAt: "2026-12-07T13:00:00.000Z",
  prompt: "Sum up last week's sales.",
  skill: null,
  skillInputs: {},
  conversation: "conv-briefing",
  grants: [],
  workspace: { role: "viewer", groups: ["finance"], scopes: [], by: KEEPER.email, lent: [] },
};
const CONTROLLER: RoutineController = {
  byConversation: new Map([["conv-briefing", ROUTINE]]),
  current: ROUTINE,
  pendingFollowUps: [],
  busy: undefined,
  error: undefined,
  ...{ pause: nothing, resume: nothing, runNow: nothing, remove: nothing, revokeGrant: nothing },
  ...{ transfer: never, take: never, lend: never },
};
const CHAT_API = fakeChatApi({
  whoami: async () => Promise.resolve(KEEPER),
  listMcpServers: async () => Promise.resolve({ servers: [], known: [] }),
});

const ANALYST: AccessList = {
  ...ACCESS,
  people: ACCESS.people.map((person) =>
    person.email === "sam@acme.com"
      ? { ...person, role: "editor", scopes: ["warehouse"], signedIn: true }
      : person,
  ),
};
const PEOPLE_API = sampleApi({ listAccess: async () => Promise.resolve(ANALYST) });

const REQUEST: InboxItem = {
  ...{ id: "history", source: "approval", subject: "Load past Shopify orders" },
  ...{ starter: "sam@acme.com", updatedAt: NOW, version: 1 },
  ...{ unread: false, done: false, needsAnswer: true },
  messages: [
    {
      ...{ id: "ask", at: NOW, author: "sam@acme.com", text: "Approval requested" },
      request: {
        to: ME,
        commands: [{ command: "load.history.start", input: { load: "shopify_orders" } }],
        description: "Load past days of Shopify orders, from January 1 to June 30, 2026.",
        target: "shopify_orders",
        state: "pending",
      },
    },
  ],
};
const INBOX_API = sampleApi({
  inboxList: async () => Promise.resolve({ items: [{ ...REQUEST, preview: "" }], unread: 0 }),
  inboxGet: async () => Promise.resolve(REQUEST),
  inboxMark: async () => Promise.resolve(REQUEST),
});

/**
 * What a custom app might draw, in the colors the page has now. Its own page is sealed off, so it
 * rings its own filter.
 */
function crmPage(): string {
  const page = getComputedStyle(document.documentElement);
  const token = (name: string): string => page.getPropertyValue(`--theme-${name}`);
  return `<!doctype html><style>
  body { margin: 0; padding: 20px 24px; font: 14px "Plus Jakarta Sans Variable", system-ui;
    color: ${token("text")}; background: ${token("page")}; }
  h2 { font-size: 17px; margin: 0 0 14px; }
  span { display: inline-block; padding: 6px 12px; margin-right: 10px; border-radius: 99px;
    background: ${token("sunken")}; }
  .on { background: ${token("text")}; color: ${token("page")};
    outline: 2px solid ${token("accent")}; outline-offset: 3px; }
  table { width: 100%; margin-top: 16px; border-collapse: collapse; }
  td, th { text-align: left; padding: 10px 0; border-bottom: 1px solid ${token("border")}; }
</style><h2>Customers to win back</h2>
<span>Everyone</span><span class="on">High risk</span><span>Wholesale</span>
<table><tr><th>Customer<th>Last order<th>Spent<th>Risk
<tr><td>Juniper Goods<td>94 days ago<td>$4,820<td>91%
<tr><td>Harbor &amp; Pine<td>81 days ago<td>$3,115<td>87%
<tr><td>Northside Studio<td>77 days ago<td>$2,640<td>82%</table>`;
}
const PACKAGE_API = async (): Promise<CustomPackageView> => Promise.resolve(CRM_PACKAGE);

function CustomApp(): ReactNode {
  const dark = useDark();
  const api = fakeApi({
    listPins: async () => Promise.resolve([]),
    getCustomApp: PACKAGE_API,
    bundleCustomApp: async () => Promise.resolve({ ...CRM_BUNDLE, html: crmPage() }),
  });
  return (
    <NewsStage>
      <Crop screen={620}>
        <OpenedApp
          key={String(dark)}
          id="retention-crm"
          opened={{ app: liveApp(CRM_APP, { edit: true }), draft: undefined }}
          api={api}
          reopen={nothing}
          setting={SETTING}
        />
      </Crop>
    </NewsStage>
  );
}

const MONEY = "$#,##0";
const MONTHS = ["September", "October", "November", "December"];
const figures = (values: readonly number[], format = MONEY): Cells[string][] =>
  values.map((value) => ({ value, format, align: "right" }));
const COLUMNS = ["B", "C", "D", "E"] as const;
type Cells = Workbook["sheets"][number]["cells"];
const row = (at: number, name: string, cells: readonly Cells[string][]): Cells => ({
  [`A${String(at)}`]: { text: name, ...(at === 1 || at === 6 ? { bold: true } : {}) },
  ...Object.fromEntries(COLUMNS.map((column, i) => [`${column}${String(at)}`, cells[i] ?? {}])),
});
const WORKBOOK: Workbook = {
  version: 1,
  revision: 1,
  sheets: [
    {
      ...{ id: "plan", name: "Plan", kind: "sheet" },
      sizes: { columns: { A: 130 }, rows: {} },
      cells: {
        ...row(
          1,
          "Holiday plan",
          MONTHS.map((text) => ({ text, bold: true, align: "right" })),
        ),
        ...row(2, "Orders", figures([4210, 4480, 4720, 6150], "#,##0")),
        ...row(3, "Net sales", figures([328400, 349500, 368200, 479700])),
        ...row(4, "Cost of goods", figures([131360, 139800, 147280, 191880])),
        ...row(5, "Ad spend", figures([52000, 54000, 58000, 82000])),
        ...row(
          6,
          "Profit",
          COLUMNS.map((column) => ({
            ...{ formula: `=${column}3-${column}4-${column}5`, format: MONEY },
            ...{ bold: true, align: "right" },
          })),
        ),
      },
    },
    { id: "costs", name: "Costs", kind: "sheet", cells: {} },
    { id: "ads", name: "Ad budget", kind: "sheet", cells: {} },
  ],
};

const DraftApp = composeStory(EditingADraft, appMeta);
const Profile = composeStory(ProfileMoreTechnical, settingsMeta);
const Home = composeStory(HillsDesktop, homeMeta);
const Ai = composeStory(Everything, aiMeta);
const Mcp = composeStory(ServerTools, mcpMeta);
const Metros = composeStory(Ranking, metroMeta);
const Summary = composeStory(Briefing, summaryMeta);
const Loads = composeStory(CustomSchedule, healthMeta);
const Knows = composeStory(AboutTheCompany, knowledgeMeta);
const Always = composeStory(AsAnAdmin, knowledgeMeta);

/** Runs a story's own steps, such as opening a menu, inside the picture. */
const playOf =
  (story: { readonly play?: (context: { canvasElement: HTMLElement }) => Promise<void> }) =>
  async (canvasElement: HTMLElement): Promise<void> => {
    await story.play?.({ canvasElement });
  };

const meta = {
  title: "New in Dipper/Pictures",
  component: NewsStage,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof NewsStage>;
export default meta;
type Story = StoryObj;

export const StartAnAppFromATemplate: Story = { render: () => <Templates /> };

export const HandARoutineToTheWorkspace: Story = {
  render: () => (
    <NewsStage
      ring={(root) => root.querySelector('[aria-label="Owned by the workspace"]')}
      play={(root) => {
        root.querySelector<HTMLElement>('[aria-label="Owned by the workspace"]')?.click();
      }}
    >
      <div className="absolute top-10 left-[120px] w-[480px] overflow-hidden rounded-card bg-card shadow-pop">
        <ActiveRoutineHeader
          api={CHAT_API}
          routines={CONTROLLER}
          running={false}
          now={new Date(NOW)}
        />
      </div>
    </NewsStage>
  ),
};

export const TryACubeChangeInADashboard: Story = {
  render: () => (
    <NewsStage
      ring={(root) =>
        [...root.querySelectorAll("p, div, span")].findLast((each) =>
          each.textContent.startsWith("This preview uses changes to"),
        )
      }
    >
      <Crop screen={640}>
        <DraftApp />
      </Crop>
    </NewsStage>
  ),
};

export const LetAnAnalystQueryTheWarehouse: Story = {
  render: () => (
    <NewsStage ring={(root) => root.querySelector('[aria-label="Scopes of sam@acme.com"]')}>
      <Crop screen={1160} x={286} y={322} zoom={0.78}>
        <SettingsPage section="people" session={MAYA} api={PEOPLE_API} />
      </Crop>
    </NewsStage>
  ),
};

export const PickHowTechnicalDipperTalks: Story = {
  render: () => (
    <NewsStage play={playOf(Profile)}>
      <Crop screen={1000} x={280} y={405} zoom={0.9}>
        <Profile />
      </Crop>
    </NewsStage>
  ),
};

export const BringAChartFromAnyAppOntoHome: Story = {
  render: () => (
    <NewsStage ring={(root) => root.querySelector("[data-tile=trend]")}>
      <Crop screen={1280} x={245} y={480}>
        <Home />
      </Crop>
    </NewsStage>
  ),
};

export const AnswerApprovalRequestsInYourInbox: Story = {
  render: () => (
    <NewsStage ring={(root) => wordsIn(root, "Allow")?.closest("button")}>
      <Crop screen={985} x={362}>
        <InboxPage me={ME} api={INBOX_API} open="history" onOpen={nothing} />
      </Crop>
    </NewsStage>
  ),
};

export const ChooseYourAiModels: Story = {
  render: () => (
    <NewsStage ring={(root) => wordsIn(root, "Claude Large")?.closest("button")}>
      <Crop screen={1090} x={292} y={215} zoom={0.81}>
        <Ai />
      </Crop>
    </NewsStage>
  ),
};

export const UseYourOtherServicesInChat: Story = {
  render: () => (
    <NewsStage
      ring={(root) =>
        root.querySelector(
          "section[aria-label^=Changes] [role=radiogroup], section[aria-label^=Changes] [aria-label^=Changes]",
        )
      }
      play={playOf(Mcp)}
    >
      <Crop screen={1090} x={290} y={640} zoom={0.81}>
        <Mcp />
      </Crop>
    </NewsStage>
  ),
};

export const TestACustomApp: Story = { render: () => <CustomApp /> };

export const CompareUsMarkets: Story = {
  render: () => (
    <NewsStage>
      <Crop screen={780} zoom={0.79}>
        <Metros />
      </Crop>
    </NewsStage>
  ),
};

export const AddADynamicSummaryToAnApp: Story = {
  render: () => (
    <NewsStage ring={(root) => wordsIn(root, "Sales highlights")?.closest(".rounded-card")}>
      <Crop screen={700} x={4} y={92} zoom={0.9}>
        <Summary />
      </Crop>
    </NewsStage>
  ),
};

export const ChooseWhenDataLoadsRun: Story = {
  render: () => (
    <NewsStage play={playOf(Loads)}>
      <Crop screen={1200} x={20} y={935} className="top-4 h-[373px]">
        <Loads />
      </Crop>
    </NewsStage>
  ),
};

export const CreateASpreadsheet: Story = {
  render: () => (
    <NewsStage>
      <Crop screen={690} className="top-5 left-[15px] h-[365px] w-[690px]">
        <div className="flex h-[365px] flex-col">
          <WorkbookPage
            app="holiday-plan"
            title="Holiday plan"
            heading={<h1 className="text-title font-semibold">Holiday plan</h1>}
            api={fakeApi({})}
            editable
            workbook={WORKBOOK}
            latest={1}
            version={undefined}
            outputs={[]}
            reopen={nothing}
            timezone="America/New_York"
          />
        </div>
      </Crop>
    </NewsStage>
  ),
};

export const EditDbtTemplates: Story = {
  render: () => (
    <NewsStage ring={(root) => root.querySelector("code span.text-look-plum")}>
      <div className="absolute inset-x-12 top-10">
        <SqlSource
          fromConnectors={false}
          source={{
            state: "loaded",
            value: {
              file: "models/marts/fct_daily_orders.sql",
              sql: `{% set fields = ['sales', 'tax', 'shipping'] %}

select
    order_date
    {% for field in fields %}
    , sum({{ field }}) as total_{{ field }}
    {% endfor %}
from {{ ref('orders') }}
group by order_date`,
            },
          }}
        />
      </div>
    </NewsStage>
  ),
};

export const SeeWhatDipperKnows: Story = {
  render: () => (
    <NewsStage
      ring={(root) => wordsIn(root, "When Dipper reads it")?.parentElement}
      play={async (root) => {
        const note = await within(root).findByRole("button", {
          name: /Why the spring launch moved/,
        });
        note.click();
        // Its topic lists what else was written about the launch, beside the open note.
        const topic = await within(root).findByRole("button", { name: "Spring collection" });
        topic.click();
      }}
    >
      <Crop screen={966} x={13} y={275} zoom={0.66} className="top-4 h-[373px]">
        <Knows />
      </Crop>
    </NewsStage>
  ),
};

export const ChooseWhatDipperAlwaysReads: Story = {
  render: () => (
    <NewsStage
      ring={(root) => root.querySelector('section[aria-label="In every answer"]')}
      play={async (root) => {
        const summary = await within(root).findByRole("button", { name: /^In every answer: 2/ });
        summary.click();
        await within(root).findByRole("button", { name: "How we talk about margin" });
      }}
    >
      <Crop screen={800} x={0} y={108} zoom={0.775}>
        <Always />
      </Crop>
    </NewsStage>
  ),
};
