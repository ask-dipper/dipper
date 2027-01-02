// The app's frame around a page: the top bar, with Home inside it, for someone who signed in, for a
// developer viewing as someone from access.yaml, with search open, with the avatar menu open, and
// with Profile, where a new name reaches the top bar, with the chat, whose panel slides in from
// the right, and with an app's page, whose heading names it and whose filter bar stays pinned under
// the top bar. Made-up Acme data.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import type { Session } from "../api.ts";
import { CHAT_TURNED_OFF, fakeChatApi, NO_CHAT } from "../../../test/client/chat/fake-chat-api.ts";
import { LiveSession } from "../data/session.tsx";
import { appSummary, liveApp, THEME } from "../../../test/client/fake-api.ts";
import { AppPage } from "../pages/app/app-page.tsx";
import { HomePage } from "../pages/home/home.tsx";
import { SettingsPage } from "../pages/settings/settings.tsx";
import { PICTURE, sampleApi, sampleSession, WEEKLY_SALES } from "../../../stories/sample.ts";
import { WIDE_CHAT } from "../../../stories/sample-wide-chat.ts";
import type { Route } from "../navigation/router.tsx";
import { Shell } from "./shell.tsx";

/** Friday afternoon in New York, so the stories never read the real clock. */
const NOW = new Date("2026-11-06T19:20:00.000Z");

const api = sampleApi({
  signOut: async () => Promise.resolve(),
  listApps: async () =>
    Promise.resolve([
      appSummary("weekly-sales", "Weekly sales", {
        description: "Net revenue and orders, week by week",
        components: ["Net revenue by week", "Orders by channel"],
      }),
      appSummary("daily-pulse", "Daily pulse", { description: "Yesterday at a glance" }),
      appSummary("returns", "Returns", { description: "What comes back, and why" }),
    ]),
  listMetrics: async () =>
    Promise.resolve({
      metrics: [],
      can: { editWording: false, openCalculation: false, addMetric: false, draftMetric: false },
    }),
  listPins: async () =>
    Promise.resolve([
      { id: "weekly-sales", pinnedAt: "2026-10-20T15:00:00.000Z" },
      { id: "daily-pulse", pinnedAt: "2026-10-21T15:00:00.000Z" },
    ]),
  session: async () => Promise.resolve(sampleSession({ image: PICTURE })),
  updateName: async () => Promise.resolve(),
  recentApps: async () =>
    Promise.resolve([
      { id: "returns", openedAt: "2026-11-06T19:18:00.000Z" },
      { id: "weekly-sales", openedAt: "2026-11-06T17:45:00.000Z" },
    ]),
});

/** Home at whatever address Storybook draws on, so the page always shows. */
const routes = (): Route[] => [
  {
    path: window.location.pathname,
    page: () => <HomePage api={api} now={NOW} />,
    current: "home",
  },
];

const SAM = sampleSession();

const meta = {
  title: "Shell/App shell",
  component: Shell,
  parameters: { layout: "fullscreen" },
  args: { session: SAM, api, routes: routes(), chat: NO_CHAT },
  render: (args) => <Shell {...args} routes={routes()} />,
} satisfies Meta<typeof Shell>;
export default meta;

type Story = StoryObj<typeof meta>;

/** Someone who signed in, on Home. */
export const SignedIn: Story = {};

/** On a developer's machine, a strip above the top bar picks who the page is viewed as. */
export const LocalDevelopment: Story = {
  args: {
    session: sampleSession(
      {
        signedIn: false,
        picked: true,
        admin: true,
        people: [
          { email: "sam@acme.com", role: "viewer", admin: false },
          { email: "lee@acme.com", role: "editor", admin: true },
          { email: "ops@acme.com", role: "developer", admin: false },
        ],
        methods: [],
      },
      null,
    ),
  },
};

/** Search open with nothing typed: pinned apps, recently opened, the other apps, then actions. */
export const SearchOpen: Story = {
  play: () => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", metaKey: true, ctrlKey: true, bubbles: true }),
    );
  },
};

/** Signed in with Google: the picture in the top bar, and the name above the email in the menu. */
export const AvatarMenuOpen: Story = {
  args: { session: sampleSession({ image: PICTURE }) },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: /^Account/ }));
  },
};

/** Profile in the shell. A name saved there shows in the top bar's avatar menu at once. */
export const RenameOnProfile: Story = {
  args: { session: sampleSession({ image: PICTURE }) },
  render: (args) => (
    <LiveSession initial={args.session} reload={api.session}>
      {(session: Session) => (
        <Shell
          {...args}
          session={session}
          routes={[
            {
              path: window.location.pathname,
              page: () => <SettingsPage session={session} api={api} />,
            },
          ]}
        />
      )}
    </LiveSession>
  ),
};

const openAsk: Story["play"] = async ({ canvasElement }) => {
  await userEvent.click(await within(canvasElement).findByRole("button", { name: "Ask" }));
};

/** While an admin has chat off, Ask says so, and names the admins who can turn it on. */
export const AskWhileOff: Story = { args: { chat: CHAT_TURNED_OFF }, play: openAsk };

/** Before chat is set up, Ask leads an admin to the settings. */
export const AskNotSetUpAsAdmin: Story = {
  args: { session: sampleSession({ admin: true }) },
  play: openAsk,
};

/**
 * With the chat set up, the Ask button and ⌘J toggle a movable popup without resizing
 * the page. With reduced motion on, it opens and closes without fading.
 */
export const ChatOpen: Story = {
  // Set up, and never answers.
  args: { chat: fakeChatApi() },
  play: openAsk,
};

/**
 * The chat as a full page over Home, on a conversation longer than the window whose draft cube has
 * a month table wider than the chat's column.
 */
export const ChatExpanded: Story = {
  args: {
    chat: fakeChatApi({
      list: async () => Promise.resolve([WIDE_CHAT]),
      get: async () => Promise.resolve(WIDE_CHAT),
      watch: (_id, { onOpen }) => {
        onOpen();
        return () => undefined;
      },
    }),
  },
};

/** Weekly sales as an editor sees it, wearing a globe in sky blue. */
const SALES = liveApp(
  { ...WEEKLY_SALES, icon: "globe", color: "sky" },
  { edit: true, comment: true, settings: true, setVisibility: true, archive: true },
);

/** Weekly sales at whatever address Storybook draws on. */
const appRoutes = (): Route[] => [
  {
    path: window.location.pathname,
    page: () => (
      <AppPage
        id={SALES.id}
        api={{
          ...api,
          getApp: async () => Promise.resolve(SALES),
          theme: async () => Promise.resolve(THEME),
        }}
      />
    ),
  },
];

/**
 * An app's page: its icon, name, and "⋯" menu head the page, and the filter bar stays under the
 * top bar while the page scrolls.
 */
export const OnAnApp: Story = {
  args: { session: sampleSession({ role: "editor" }) },
  render: (args) => <Shell {...args} routes={appRoutes()} />,
};

/** An app's page beside the chat. */
export const OnAnAppWithChat: Story = {
  args: { session: sampleSession({ role: "editor" }), chat: fakeChatApi() },
  render: (args) => <Shell {...args} routes={appRoutes()} />,
  play: openAsk,
};
