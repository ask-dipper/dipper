// Settings' AI and API keys page at laptop size, drawn from made-up Acme settings that change as the
// page changes them (stories/sample-ai.ts).
import type { AiSettings } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import type { Api } from "../../../api.ts";
import {
  AI_NEW,
  AI_ON_HOST,
  AI_SETTINGS,
  ANTHROPIC,
  FIREWORKS,
  GATEWAY,
  sampleAi,
  SOURCE_KEYS,
  USAGE,
  USAGE_HOST_USED,
  USAGE_LOCKED,
  WHOLE_LIBRARY,
} from "../../../../../stories/sample-ai.ts";
import { MAYA, sampleApi, sampleSession } from "../../../../../stories/sample.ts";
import { failing, never } from "../../../../../test/client/fake-api.ts";
import { PageChatProvider } from "../../../page-chat.ts";
import { SettingsPage } from "../settings.tsx";

const apiWith = (settings: AiSettings, more: Partial<Api> = {}): Api =>
  sampleApi({ ...sampleAi(settings), ...more });

const meta = {
  title: "Pages/Settings/AI and API keys",
  component: SettingsPage,
  parameters: { layout: "fullscreen" },
  args: { section: "api", session: MAYA, api: apiWith(AI_SETTINGS) },
} satisfies Meta<typeof SettingsPage>;
export default meta;

type Story = StoryObj<typeof meta>;

const noop = (): void => undefined;

const press =
  (name: string | RegExp): NonNullable<Story["play"]> =>
  async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button", { name }));
  };

/** Chat is on, with keys from a person, from the server, and none for Jev. */
export const Everything: Story = {};

/** A developer who isn't an admin sees only the keys to other tools. */
export const ForDeveloper: Story = {
  args: { session: sampleSession({ role: "developer" }) },
};

/** A developer who is an admin can also name a source's connection, from its row's menu. */
export const RenamingConnection: Story = {
  args: { session: { ...MAYA, role: "developer" } },
  play: press("More for BigQuery Vendor"),
};

/** A developer chooses what else to load from a tool whose key is saved. */
export const TurningOnData: Story = {
  args: { session: { ...MAYA, role: "developer" } },
  play: async (context) => {
    await press("More for Shopify")(context);
    await userEvent.click(
      await within(document.body).findByRole("menuitem", { name: "Turn on more data…" }),
    );
  },
};

/** Nobody has asked anything yet, so nothing is spent. */
const NOTHING_SPENT = {
  ...USAGE,
  spentUsd: 0,
  percentOfCeiling: 0,
  overageUsd: 0,
  host: null,
  people: [],
};

/** A new workspace: no key anywhere, and one thing to do. */
export const NewWorkspace: Story = {
  args: { api: apiWith(AI_NEW, sampleAi(AI_NEW, NOTHING_SPENT)) },
};

/** An admin turned chat off. Its models, keys, and limits are kept. */
export const TurnedOff: Story = {
  args: { api: apiWith({ ...AI_SETTINGS, chat: "off", enabled: false }) },
};

/** Turning chat off asks first, and names what stops. */
export const TurningOff: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("switch", { name: "AI chat" }));
  },
};

/** The key is in, so one button turns chat on. */
export const ReadyToTurnOn: Story = {
  args: {
    api: apiWith({
      ...AI_NEW,
      regular: { ...AI_NEW.regular, ready: true },
      providers: [ANTHROPIC, FIREWORKS, ...AI_NEW.providers.slice(2)],
    }),
  },
};

/** Another provider than the default model's can answer, so the next thing is to choose a model. */
export const AnotherProviderReady: Story = {
  args: { api: apiWith({ ...AI_NEW, providers: [...AI_NEW.providers, GATEWAY] }) },
};

/** Models that take no thinking level. */
export const NoThinkingLevel: Story = {
  args: {
    api: apiWith({
      ...AI_SETTINGS,
      regular: { ...AI_SETTINGS.regular, reasoning: false },
      fast: { ...AI_SETTINGS.fast, reasoning: false },
    }),
  },
};

/** The provider's address changed, so its key must be entered again. */
export const NeedsKeyAgain: Story = {
  args: {
    api: apiWith({
      ...AI_SETTINGS,
      chat: "needs_key",
      regular: { ...AI_SETTINGS.regular, ready: false },
      providers: [{ ...ANTHROPIC, key: { source: "unreadable" } }, FIREWORKS],
    }),
  },
};

/** This Dipper can't keep a key, so it says who can. */
export const CannotSaveKeys: Story = {
  args: {
    session: { ...MAYA, signedIn: false },
    api: apiWith({ ...AI_NEW, canSaveKeys: false }),
  },
};

/** The server was started with a model of its own. */
export const Pinned: Story = {
  args: { api: apiWith({ ...AI_SETTINGS, pinnedModel: "anthropic/claude-medium" }) },
};

/** The list of models, by provider, with the ones that need a key last. */
export const PickingModel: Story = { play: press(/^Regular model:/u) };

/** Models still loading from one provider. */
export const ModelsLoading: Story = {
  args: { api: apiWith(AI_SETTINGS, { listAiModels: never }) },
  play: press(/^Regular model:/u),
};

/** A model with no price, asked for in the list. */
export const ModelPrice: Story = {
  play: async (context) => {
    await press(/^Regular model:/u)(context);
    const page = within(document.body);
    await userEvent.click(await page.findByRole("option", { name: /acme-large/u }));
    await userEvent.click(await page.findByRole("button", { name: /Sizes and abilities/u }));
  },
};

/** A price someone entered here, shown again to correct. */
export const EnteredPrice: Story = {
  play: async (context) => {
    await press(/^Regular model:/u)(context);
    await userEvent.click(
      await within(document.body).findByRole("option", { name: /^Acme Small/u }),
    );
  },
};

/** A search before any provider has a key. */
export const SearchWithoutKeys: Story = {
  args: { api: apiWith(AI_NEW) },
  play: async (context) => {
    await press(/^Regular model:/u)(context);
    await userEvent.type(
      await within(document.body).findByPlaceholderText(/^Search models/u),
      "gpt-5",
    );
  },
};

/** What a model said when it was tried. */
export const Tried: Story = { play: press("Try Claude Large") };

/** Turned on while the fast model has no key. */
export const RoutingWaitsForFast: Story = {
  args: {
    api: apiWith({
      ...AI_SETTINGS,
      fast: { ...AI_SETTINGS.fast, ready: false },
      routing: { on: false, chosen: true },
      typesafe: { source: "server" },
      providers: [ANTHROPIC, { ...FIREWORKS, key: { source: "none" } }, GATEWAY],
    }),
  },
};

/** Turned on with no key for Jev yet. */
export const RoutingWaits: Story = {
  args: { api: apiWith({ ...AI_SETTINGS, routing: { on: false, chosen: true } }) },
};

/** A key's form under its row. */
export const EnteringKey: Story = { play: press("Replace key for Anthropic") };

/** The provider refused the key. */
export const KeyRefused: Story = {
  play: async (context) => {
    await press("Replace key for Anthropic")(context);
    const canvas = within(context.canvasElement);
    await userEvent.type(await canvas.findByLabelText("Anthropic key"), "wrong");
    await userEvent.click(canvas.getByRole("button", { name: "Save key" }));
  },
};

/** The main providers to add, and any other. */
export const AddingProvider: Story = { play: press("Add provider") };

/** A provider Dipper doesn't come with. */
export const AddingCustomProvider: Story = {
  play: async (context) => {
    await press("Add provider")(context);
    await userEvent.click(
      await within(document.body).findByRole("menuitem", { name: /^Another provider/u }),
    );
  },
};

/** A provider that needs no key, one a role uses, and one on another address. */
export const Providers: Story = {
  args: {
    api: apiWith({
      ...AI_SETTINGS,
      chat: "needs_key",
      regular: { ...AI_SETTINGS.regular, ready: false },
      providers: [
        {
          ...ANTHROPIC,
          baseUrl: "https://eu.anthropic.example.com",
          key: { source: "unreadable" },
        },
        FIREWORKS,
        {
          ...GATEWAY,
          id: "local",
          name: "Office computer",
          baseUrl: "http://models.acme.internal:8000/v1",
          keyless: true,
          key: { source: "none" },
        },
      ],
    }),
  },
};

/** Near the workspace's limit. */
export const NearLimit: Story = {
  args: { api: apiWith(AI_SETTINGS, sampleAi(AI_SETTINGS, { ...USAGE, spentUsd: 131.4 })) },
};

/** Past the workspace's limit, so nothing answers. */
export const LimitReached: Story = {
  args: { api: apiWith(AI_SETTINGS, sampleAi(AI_SETTINGS, { ...USAGE, spentUsd: 150.35 })) },
};

/** No limits at all. */
export const NoLimits: Story = {
  args: {
    api: apiWith(
      AI_SETTINGS,
      sampleAi(AI_SETTINGS, {
        ...USAGE,
        ceilingUsd: null,
        perPersonUsd: null,
        people: [],
      }),
    ),
  },
};

/** Everything runs on the host's keys, up to the limit the host set. */
export const HostKeyWithLimit: Story = { args: { api: apiWith(AI_ON_HOST) } };

/** The host's limit is reached, so the admin's own key is the way on. */
export const HostLimitUsedUp: Story = {
  args: { api: apiWith(AI_ON_HOST, sampleAi(AI_ON_HOST, USAGE_HOST_USED)) },
};

/** The host set no limit on its keys, so an admin can only lower the workspace's. */
export const WorkspaceLimitLocked: Story = {
  args: { api: apiWith(AI_ON_HOST, sampleAi(AI_ON_HOST, USAGE_LOCKED)) },
};

/** More than a limit only the host can raise, which can't be saved. */
export const RaisingLockedLimit: Story = {
  ...WorkspaceLimitLocked,
  play: async ({ canvasElement }) => {
    const field = await within(canvasElement).findByLabelText("Workspace limit, dollars a month");
    await userEvent.clear(field);
    await userEvent.type(field, "200");
  },
};

/** A limit below what is spent, before it is saved. */
export const LoweringLimit: Story = {
  play: async ({ canvasElement }) => {
    const field = await within(canvasElement).findByLabelText("Workspace limit, dollars a month");
    await userEvent.clear(field);
    await userEvent.type(field, "60");
  },
};

/** A connection's own fields under its row. */
export const EnteringConnectionKey: Story = { play: press("Add key for Klaviyo") };

/** Adding a key asks what it is for first. */
export const AddingKey: Story = { play: press("Add key") };

/** Picks what a new key is for. */
const addKey =
  (use: RegExp): NonNullable<Story["play"]> =>
  async (context) => {
    await press("Add key")(context);
    await userEvent.click(await within(document.body).findByRole("button", { name: use }));
  };

/** The sources a key can be added for. */
export const AddingConnection: Story = { play: addKey(/^Loading data/u) };

/** Every connector the library has, and a developer's way to have another built in chat. */
export const AddingAnyConnector: Story = {
  args: {
    session: { ...MAYA, role: "developer" },
    api: apiWith(AI_SETTINGS, sampleAi(AI_SETTINGS, USAGE, WHOLE_LIBRARY)),
  },
  decorators: [
    (Drawn) => (
      <PageChatProvider value={{ conversations: undefined, ask: noop, open: noop }}>
        <Drawn />
      </PageChatProvider>
    ),
  ],
  play: addKey(/^Loading data/u),
};

/** A search for a tool the library lacks. */
export const SearchingMissingConnector: Story = {
  ...AddingAnyConnector,
  play: async (context) => {
    await addKey(/^Loading data/u)(context);
    await userEvent.type(
      await within(document.body).findByPlaceholderText("Search connectors"),
      "Recharge",
    );
  },
};

/** A source with named connections asks for a name first. */
export const NamingConnection: Story = {
  play: async (context) => {
    await addKey(/^Loading data/u)(context);
    await userEvent.click(
      await within(document.body).findByRole("option", { name: "Google Sheets" }),
    );
  },
};

/** Many connections, with a field to find one. */
export const ManyConnections: Story = {
  args: {
    api: apiWith(
      AI_SETTINGS,
      sampleAi(AI_SETTINGS, USAGE, {
        ...SOURCE_KEYS,
        connections: [1, 2].flatMap((round) =>
          SOURCE_KEYS.connections.map((each) => ({
            ...each,
            label: `${each.label} ${String(round)}`,
            file: `${String(round)}_${each.file}`,
          })),
        ),
      }),
    ),
  },
};

export const NoConnections: Story = {
  args: {
    api: apiWith(AI_SETTINGS, sampleAi(AI_SETTINGS, USAGE, { ...SOURCE_KEYS, connections: [] })),
  },
};

/** Sources aren't set up in this workspace. */
export const SourcesNotSetUp: Story = {
  args: {
    api: apiWith(
      AI_SETTINGS,
      sampleAi(AI_SETTINGS, USAGE, { set_up: false, connections: [], others: [] }),
    ),
  },
};

export const Loading: Story = {
  args: {
    api: apiWith(AI_SETTINGS, { getAiSettings: never, usageStatus: never, listSourceKeys: never }),
  },
};

export const Failed: Story = {
  args: {
    api: apiWith(AI_SETTINGS, {
      getAiSettings: failing("dipper.config.yaml can’t be read."),
    }),
  },
};

/** A key for functions to read with. */
export const AddingReadingKey: Story = { play: addKey(/^Reading/u) };

/** A key for functions to make changes with. */
export const AddingChangesKey: Story = { play: addKey(/^Making changes/u) };
