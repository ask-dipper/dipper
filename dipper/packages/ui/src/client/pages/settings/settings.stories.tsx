// Settings at laptop size, drawn from made-up Acme people through a fake API (stories/sample.ts).
import type { ConnectionInfo, NewToken, SessionInfo, TokenInfo } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import type { Api, Session } from "../../api.ts";
import { AI_SETTINGS, sampleAi, USAGE, USAGE_HOST_USED } from "../../../../stories/sample-ai.ts";
import { MAYA, PICTURE, sampleApi, sampleSession } from "../../../../stories/sample.ts";
import { SettingsPage } from "./settings.tsx";

const SCRIPT: TokenInfo = {
  id: "t1",
  name: "Nightly export",
  start: "dipper_abcd",
  owner: "sam@acme.com",
  createdAt: "2026-10-02T15:00:00.000Z",
  expiresAt: "2026-12-31T15:00:00.000Z",
  lastUsedAt: "2026-11-09T06:00:00.000Z",
};

const TOKENS: TokenInfo[] = [
  SCRIPT,
  {
    ...SCRIPT,
    id: "t2",
    name: "Claude Code on my laptop",
    start: "dipper_k3Zq",
    expiresAt: "2026-11-17T15:00:00.000Z",
    lastUsedAt: null,
  },
];

const MADE: NewToken = {
  ...SCRIPT,
  id: "t3",
  name: "Claude Desktop",
  start: "dipper_Wx9P",
  token: "dipper_Wx9PmadeUpTokenForStoriesOnly7d1f",
};

const CLAUDE: ConnectionInfo = {
  id: "c1",
  app: "Claude",
  site: "claude.ai",
  owner: "sam@acme.com",
  scopes: ["read", "write", "offline_access"],
  grantedAt: "2026-10-20T15:00:00.000Z",
  lastUsedAt: "2026-11-10T14:00:00.000Z",
};

const CONNECTIONS: ConnectionInfo[] = [
  CLAUDE,
  {
    ...CLAUDE,
    id: "c2",
    app: "ChatGPT",
    site: "chatgpt.com",
    scopes: ["read"],
    grantedAt: "2026-11-02T15:00:00.000Z",
    lastUsedAt: null,
  },
];

const BROWSER: SessionInfo = {
  id: "s1",
  kind: "browser",
  device: "Chrome on macOS",
  write: true,
  owner: "sam@acme.com",
  signedInAt: "2026-11-08T15:00:00.000Z",
  lastUsedAt: "2026-11-10T14:00:00.000Z",
  expiresAt: "2026-11-17T14:00:00.000Z",
  current: true,
};

const SESSIONS: SessionInfo[] = [
  BROWSER,
  {
    ...BROWSER,
    id: "s2",
    kind: "cli",
    device: "Dipper CLI on sams-laptop",
    write: false,
    current: false,
  },
];

const RESTART_ONLY = {
  version: "2.2.0",
  breaking: false,
  needsSteps: false,
  notes: "- Returns load four days per run. Upgrade step: none.",
};

const NEEDS_STEPS = {
  version: "2.3.0",
  breaking: false,
  needsSteps: true,
  notes:
    "- Refunds have a `reason` column. Upgrade step: load refunds again to fill it for older days.",
};

/** An Api whose session is this one, and whose tokens are these. */
const DEFAULT_STACK = {
  dipper: {
    running: "0.13.0",
    pinned: "0.13.0",
    latest: "0.14.0",
    newer: [
      {
        version: "0.14.0",
        breaking: true,
        needsSteps: true,
        notes:
          "- Breaking: `stack.get` now returns version details under `dipper`. Upgrade step: read `dipper.running` in scripts.\n- Dashboard drafts now preview open cube drafts. Upgrade step: none.\n- Cards and chat have clearer visual hierarchy. Upgrade step: none.",
      },
    ],
  },
  connectors: {
    pinned: "2.1.1",
    latest: "2.10.0",
    newer: [
      RESTART_ONLY,
      NEEDS_STEPS,
      {
        version: "2.10.0",
        breaking: true,
        needsSteps: true,
        notes:
          "- Breaking: `orders_load` is now `shop_orders_load`. Upgrade step: rename it in saved runs.\n- Shopify refunds now keep line-item tax adjustments. Upgrade step: none.",
      },
    ],
  },
  source: "github" as const,
  checkedAt: "2026-04-10T11:55:00.000Z",
};

function apiFor(session: Session, tokens: TokenInfo[] = TOKENS, more: Partial<Api> = {}): Api {
  return sampleApi({
    session: async () => Promise.resolve(session),
    updateName: async () => Promise.resolve(),
    fluency: async () => Promise.resolve(session.role === "developer" ? "engineer" : "plain"),
    setFluency: async () => Promise.resolve(),
    listTokens: async (everyone) =>
      Promise.resolve(
        everyone ? [...tokens, { ...SCRIPT, id: "t9", owner: "maya@acme.com" }] : tokens,
      ),
    createToken: async () => Promise.resolve(MADE),
    revokeToken: async () => Promise.resolve(),
    listConnectedApps: async (everyone) =>
      Promise.resolve(
        everyone ? [...CONNECTIONS, { ...CLAUDE, id: "c9", owner: "maya@acme.com" }] : CONNECTIONS,
      ),
    revokeConnectedApp: async () => Promise.resolve(),
    listSessions: async (everyone) =>
      Promise.resolve(
        everyone
          ? [...SESSIONS, { ...BROWSER, id: "s9", owner: "maya@acme.com", current: false }]
          : SESSIONS,
      ),
    revokeSession: async () => Promise.resolve(),
    ...sampleAi(),
    getStack: async () => Promise.resolve(DEFAULT_STACK),
    ...more,
  });
}

const EDITOR = sampleSession({
  role: "editor",
  groups: ["everyone", "marketing", "finance"],
  image: PICTURE,
});

const meta = {
  title: "Pages/Settings",
  component: SettingsPage,
  parameters: { layout: "fullscreen" },
  args: { section: "profile", session: EDITOR, api: apiFor(EDITOR) },
} satisfies Meta<typeof SettingsPage>;
export default meta;

type Story = StoryObj<typeof meta>;

/** An editor who signed in with Google, in two groups, with the admin who can change them. */
export const Profile: Story = {};

/** An admin, who also gets Workspace's All tokens, and has no picture, so shows initials. */
export const ProfileAdmin: Story = {
  args: { session: MAYA, api: apiFor({ ...MAYA, admins: ["maya@acme.com", "li@acme.com"] }) },
};

/** Viewing as Sam with the local picker: no sign-in, so no name to change and no Tokens. */
export const ProfilePicked: Story = {
  args: (() => {
    const session = sampleSession(
      {
        signedIn: false,
        picked: true,
        people: [
          { email: "maya@acme.com", role: "editor", admin: true },
          { email: "sam@acme.com", role: "viewer", admin: false },
        ],
      },
      null,
    );
    return { session, api: apiFor(session) };
  })(),
};

/** A long name and email, and many admins. */
export const ProfileLong: Story = {
  args: (() => {
    const session = sampleSession({
      current: "alexandra.konstantinopoulou-whitfield@acme-international-holdings.com",
      name: "Alexandra Konstantinopoulou-Whitfield de la Fuente y Montenegro",
      groups: ["everyone", "marketing", "finance", "pii", "warehouse", "wholesale", "retail-ops"],
      admins: ["maya@acme.com", "li@acme.com", "jordan@acme.com", "priya@acme.com"],
    });
    return { session, api: apiFor(session) };
  })(),
};

/** Editing the name. */
export const ProfileEditingName: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Edit name" }));
  },
};

/** One step more technical than an editor starts at, picked with the keyboard. */
export const ProfileMoreTechnical: Story = {
  play: async ({ canvasElement }) => {
    (await within(canvasElement).findByRole("slider")).focus();
    await userEvent.keyboard("{ArrowRight}");
  },
};

export const Appearance: Story = { args: { section: "appearance" } };

export const TokensNone: Story = {
  args: { section: "tokens", api: apiFor(EDITOR, []) },
};

export const Tokens: Story = { args: { section: "tokens" } };

/** Right after making a token, which shows once. */
export const TokensJustMade: Story = {
  args: { section: "tokens" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(await canvas.findByLabelText("Name"), "Claude Desktop");
    await userEvent.click(canvas.getByRole("button", { name: "Make token" }));
    await canvas.findByRole("region", { name: "Your new token" });
  },
};

/** Every person's tokens, for an admin. */
export const AllTokens: Story = {
  args: { section: "all-tokens", session: MAYA, api: apiFor(MAYA) },
};

/** The apps that act as Sam, and where Sam is signed in. */
export const Devices: Story = { args: { section: "devices" } };

export const DevicesNoApps: Story = {
  args: {
    section: "devices",
    api: apiFor(EDITOR, TOKENS, { listConnectedApps: async () => Promise.resolve([]) }),
  },
};

/** Every person's apps and sign-ins, for an admin. */
export const AllDevices: Story = {
  args: { section: "all-devices", session: MAYA, api: apiFor(MAYA) },
};

/** The month's AI spend for an admin, past fair use, with each person's share. */
export const Usage: Story = {
  args: { section: "usage", session: MAYA, api: apiFor(MAYA) },
};

/** The host's limit is reached. */
export const UsageHostLimitUsedUp: Story = {
  args: {
    section: "usage",
    session: MAYA,
    api: apiFor(MAYA, TOKENS, sampleAi(AI_SETTINGS, USAGE_HOST_USED)),
  },
};

/** Changing one person's limit in their row. */
export const UsageEditingLimit: Story = {
  args: { section: "usage", session: MAYA, api: apiFor(MAYA) },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole("button", { name: /^Limit for sam@acme.com/u }),
    );
  },
};

/** A client whose config sets no limits, early in a month nobody has asked the agent anything. */
export const UsageNoCaps: Story = {
  args: {
    section: "usage",
    session: MAYA,
    api: apiFor(
      MAYA,
      TOKENS,
      sampleAi(AI_SETTINGS, {
        ...USAGE,
        month: "2026-12",
        spentUsd: 0,
        fairUseUsd: null,
        ceilingUsd: null,
        percentOfCeiling: null,
        overageUsd: 0,
        perPersonUsd: null,
        yourLimitUsd: null,
        host: null,
        people: [],
      }),
    ),
  },
};

/** App and connector library versions with newer breaking and non-breaking releases available. */
export const Stack: Story = {
  args: { section: "stack", session: MAYA, api: apiFor(MAYA) },
};

/** Every newer release only adds, but one of them asks for a step. */
export const StackNeedsSteps: Story = {
  args: {
    section: "stack",
    session: MAYA,
    api: apiFor(MAYA, TOKENS, {
      getStack: async () =>
        Promise.resolve({
          dipper: { running: "0.14.0", pinned: "0.14.0", latest: "0.14.0", newer: [] },
          connectors: { pinned: "2.1.1", latest: "2.3.0", newer: [RESTART_ONLY, NEEDS_STEPS] },
          source: "github" as const,
          checkedAt: "2026-04-10T11:55:00.000Z",
        }),
    }),
  },
};

/** Both Dipper and Dipper Connectors are on the latest release. */
export const StackUpToDate: Story = {
  args: {
    section: "stack",
    session: MAYA,
    api: apiFor(MAYA, TOKENS, {
      getStack: async () =>
        Promise.resolve({
          dipper: { running: "0.14.0", pinned: "0.14.0", latest: "0.14.0", newer: [] },
          connectors: { pinned: "2.10.0", latest: "2.10.0", newer: [] },
          source: "github" as const,
          checkedAt: "2026-04-10T11:55:00.000Z",
        }),
    }),
  },
};

/** Dipper Connectors is pinned to nightly, showing unreleased changes beyond the latest release. */
export const StackNightly: Story = {
  args: {
    section: "stack",
    session: MAYA,
    api: apiFor(MAYA, TOKENS, {
      getStack: async () =>
        Promise.resolve({
          dipper: {
            running: "nightly-a1b2c3d4e5f6",
            pinned: "nightly",
            latest: "0.14.0",
            newer: [],
            unreleased: "- Improves Stack update visibility. Upgrade step: none.",
          },
          connectors: {
            pinned: "nightly",
            latest: "2.10.0",
            newer: [],
            unreleased:
              "- Adds incremental backoff for Shopify rate limits. Upgrade step: none.\n- Fixes timezone rounding in daily refund totals. Upgrade step: none.",
          },
          source: "github" as const,
          checkedAt: "2026-04-10T11:55:00.000Z",
        }),
    }),
  },
};

/** A workspace without Dipper Connectors: only the Dipper version shows. */
export const StackNoConnectors: Story = {
  args: {
    section: "stack",
    session: MAYA,
    api: apiFor(MAYA, TOKENS, {
      getStack: async () =>
        Promise.resolve({
          dipper: { running: "0.14.0", latest: "0.14.0", newer: [] },
          source: "local" as const,
        }),
    }),
  },
};

/** A non-admin developer sees only Stack under Workspace. */
export const StackDeveloper: Story = {
  args: (() => {
    const dev = sampleSession({
      current: "dev@acme.com",
      name: "Omar Diaz",
      role: "developer",
      admin: false,
    });
    return { section: "stack", session: dev, api: apiFor(dev) };
  })(),
};

/** An address under /settings that isn't a page. */
export const NotHere: Story = { args: { section: "billing" } };
