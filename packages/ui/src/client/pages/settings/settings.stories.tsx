// Settings at laptop size, drawn from made-up Acme people through a fake API (stories/sample.ts).
import type { AiSetupView, NewToken, TokenInfo } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import type { Api, Session } from "../../api.ts";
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

const AI_MODEL = {
  id: "anthropic/claude-sonnet-5-5",
  name: "Claude Sonnet 5.5",
  inputUsd: 2,
  outputUsd: 10,
  testUsd: 0.00084,
};

/** A workspace nobody has set chat up in, as ai.get shows it. */
const AI_NEW: AiSetupView = {
  on: false,
  reason: "not_set_up",
  managedBy: "workspace",
  model: null,
  providers: [
    { id: "openai", name: "OpenAI", key: { source: "none" }, models: [] },
    {
      id: "anthropic",
      name: "Anthropic",
      key: { source: "none" },
      models: [
        AI_MODEL,
        { ...AI_MODEL, id: "anthropic/claude-haiku-5-5", name: "Claude Haiku 5.5", inputUsd: 1 },
      ],
      suggested: AI_MODEL.id,
    },
    { id: "openrouter", name: "OpenRouter", key: { source: "none" }, models: [] },
    { id: "fireworks", name: "Fireworks", key: { source: "none" }, models: [] },
  ],
  ceilingUsd: null,
};

/** The same workspace once Maya saved a key. */
const AI_KEYED: AiSetupView = {
  ...AI_NEW,
  providers: AI_NEW.providers.map((provider) =>
    provider.id === "anthropic"
      ? {
          ...provider,
          key: { source: "workspace", setBy: "maya@acme.com", setAt: "2026-11-05T15:00:00.000Z" },
        }
      : provider,
  ),
};

const { reason: _notYet, ...AI_SET_UP } = AI_KEYED;
const AI_ON: AiSetupView = { ...AI_SET_UP, on: true, model: AI_MODEL.id, ceilingUsd: 150 };

/** An Api whose session is this one, and whose tokens are these. */
function apiFor(session: Session, tokens: TokenInfo[] = TOKENS, more: Partial<Api> = {}): Api {
  return sampleApi({
    session: async () => Promise.resolve(session),
    updateName: async () => Promise.resolve(),
    listTokens: async (everyone) =>
      Promise.resolve(
        everyone ? [...tokens, { ...SCRIPT, id: "t9", owner: "maya@acme.com" }] : tokens,
      ),
    createToken: async () => Promise.resolve(MADE),
    revokeToken: async () => Promise.resolve(),
    usageStatus: async () =>
      Promise.resolve({
        month: "2026-11",
        spentUsd: 62.5,
        fairUseUsd: 50,
        ceilingUsd: 150,
        percentOfCeiling: 41.7,
        overageUsd: 12.5,
        people: [
          { person: "sam@acme.com", costUsd: 40.25, runs: 31 },
          { person: "maya@acme.com", costUsd: 22.25, runs: 12 },
        ],
      }),
    getStack: async () =>
      Promise.resolve({
        dipper: "0.0.7",
        pipelines: {
          pinned: "2.1.1",
          latest: "2.10.0",
          newer: [
            {
              version: "2.2.0",
              breaking: false,
              notes: "- Returns load four days per run. Upgrade step: none.",
            },
            {
              version: "2.10.0",
              breaking: true,
              notes:
                "- Breaking: `orders_load` is now `shop_orders_load`. Upgrade step: rename it in saved runs.\n- Shopify refunds now keep line-item tax adjustments. Upgrade step: none.",
            },
          ],
        },
      }),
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
      groups: ["everyone", "marketing", "finance", "pii", "lake", "wholesale", "retail-ops"],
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

/** The month's AI spend for an admin, past fair use, with each person's share. */
export const Usage: Story = {
  args: { section: "usage", session: MAYA, api: apiFor(MAYA) },
};

/** A client whose config sets no caps, early in a month nobody has asked the agent anything. */
export const UsageNoCaps: Story = {
  args: {
    section: "usage",
    session: MAYA,
    api: apiFor(MAYA, TOKENS, {
      usageStatus: async () =>
        Promise.resolve({
          month: "2026-12",
          spentUsd: 0,
          fairUseUsd: null,
          ceilingUsd: null,
          percentOfCeiling: null,
          overageUsd: 0,
          people: [],
        }),
    }),
  },
};

/** Dipper and Pipelines versions with newer breaking and non-breaking releases available. */
export const Stack: Story = {
  args: { section: "stack", session: MAYA, api: apiFor(MAYA) },
};

/** Pipelines is on the latest release. */
export const StackUpToDate: Story = {
  args: {
    section: "stack",
    session: MAYA,
    api: apiFor(MAYA, TOKENS, {
      getStack: async () =>
        Promise.resolve({
          dipper: "0.0.7",
          pipelines: { pinned: "2.10.0", latest: "2.10.0", newer: [] },
        }),
    }),
  },
};

/** Pipelines is pinned to nightly, showing unreleased changes beyond the latest release. */
export const StackNightly: Story = {
  args: {
    section: "stack",
    session: MAYA,
    api: apiFor(MAYA, TOKENS, {
      getStack: async () =>
        Promise.resolve({
          dipper: "0.0.7",
          pipelines: {
            pinned: "nightly",
            latest: "2.10.0",
            newer: [],
            unreleased:
              "- Adds incremental backoff for Shopify rate limits. Upgrade step: none.\n- Fixes timezone rounding in daily refund totals. Upgrade step: none.",
          },
        }),
    }),
  },
};

/** A workspace without Pipelines: only the Dipper version shows. */
export const StackNoPipelines: Story = {
  args: {
    section: "stack",
    session: MAYA,
    api: apiFor(MAYA, TOKENS, {
      getStack: async () => Promise.resolve({ dipper: "0.0.7" }),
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

const aiArgs = (view: AiSetupView, more: Partial<Api> = {}) => ({
  section: "ai-chat",
  session: MAYA,
  api: apiFor(MAYA, TOKENS, { getAiSetup: async () => Promise.resolve(view), ...more }),
});

/** No provider key yet: an admin adds one first. */
export const AiChatNew: Story = { args: aiArgs(AI_NEW) };

/** A key is saved and the test was refused, so the page says what to check. */
export const AiChatRefused: Story = {
  args: aiArgs(AI_KEYED, {
    testAi: async () => Promise.resolve({ ok: false, problem: "key_refused", costUsd: 0 }),
  }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Test connection" }));
    await canvas.findByText(/refused the key/);
  },
};

export const AiChatOn: Story = { args: aiArgs(AI_ON) };

/** Choosing another model while chat is on. */
export const AiChatModels: Story = {
  args: aiArgs(AI_ON),
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "AI model" }));
  },
};

/** A developer's own server, on their own AI plan. */
export const AiChatPersonal: Story = {
  args: aiArgs({ ...AI_ON, managedBy: "personal", model: "openai-codex/gpt-6.2-sol" }),
};
