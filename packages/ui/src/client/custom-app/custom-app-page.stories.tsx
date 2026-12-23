import type { App, CustomPackageView, CustomReview } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { draftView, fakeApi, liveApp, THEME } from "../../../test/client/fake-api.ts";
import { OpenedApp, type PageApi } from "../pages/app/opened-app.tsx";

const CRM_APP: App = {
  id: "retention-crm",
  title: "Retention CRM",
  icon: "sparkles",
  color: "teal",
  owner: "maya@acme.com",
  datasets: { directory: { measures: ["orders.count"] } },
  custom: {
    version: 1,
    runtime: "v1",
    entry: "src/App.tsx",
    capabilities: {
      datasets: ["directory"],
      preferences: true,
      tables: ["notes"],
      functions: ["churn_score"],
      actions: ["app.create"],
    },
  },
  layout: [],
};

const REVIEW: CustomReview = {
  files: [
    { path: "src/App.tsx", status: "modified", bytes: 420 },
    { path: "tables/notes.yaml", status: "unchanged", bytes: 160 },
    { path: "tables/wholesale.yaml", status: "added", bytes: 180 },
  ],
  capabilities: {
    datasets: { added: [], removed: [], unchanged: ["directory"] },
    queries: { added: [], removed: [], unchanged: [] },
    preferences: "unchanged",
    tables: { added: ["wholesale"], removed: [], unchanged: ["notes"] },
    functions: { added: [], removed: [], unchanged: ["churn_score"] },
    actions: { added: [], removed: [], unchanged: ["app.create"] },
    hasAdditions: true,
    hasChanges: true,
  },
  migrations: {
    ok: true,
    changes: [{ kind: "add_table", table: "wholesale", detail: "create table (2 columns)" }],
    problems: [],
  },
  checks: [
    {
      name: "Entry & files",
      status: "pass",
      detail: "Entry src/App.tsx present within size limits.",
    },
    {
      name: "Packages & sandbox safety",
      status: "pass",
      detail:
        "All imports are packages Dipper supplies, and no blocked browser patterns were found.",
    },
    {
      name: "Declared capabilities",
      status: "pass",
      detail: "Declared datasets, tables, functions, and actions match package files.",
    },
    { name: "Table migrations", status: "pass", detail: "1 safe additive schema change(s)." },
  ],
  tables: [
    {
      name: "notes",
      description: "Customer notes",
      write: "editors",
      columns: [{ name: "customer_id", type: "text", required: true }],
    },
  ],
};

const PACKAGE: CustomPackageView = {
  id: "retention-crm",
  app: CRM_APP,
  draft: false,
  files: {
    "src/App.tsx": "export default function App() { return <main>CRM</main>; }",
    "functions/churn_score.py": "def run(payload):\n    return {'score': 0.42}\n",
    "tables/notes.yaml": "name: notes\ncolumns:\n  - name: customer_id\n    type: text\n",
  },
  tables: REVIEW.tables,
  review: REVIEW,
  problems: [],
};

const BUNDLE = {
  id: "retention-crm",
  draft: false,
  runtime: "v1" as const,
  hash: "story-hash",
  scriptHash: "sha256-test",
  html: `<!doctype html><html><head><meta name="color-scheme" content="dark"></head><body style="margin:0;padding:24px;font-family:system-ui,sans-serif;"><h2 style="margin:0 0 8px;">Sandboxed Custom App</h2><p style="margin:0;opacity:.8;">Running inside &lt;iframe sandbox="allow-scripts"&gt; with connect-src 'none'.</p></body></html>`,
};

const api: PageApi = fakeApi({
  listPins: async () => Promise.resolve([]),
  getCustomApp: async () => Promise.resolve(PACKAGE),
  bundleCustomApp: async () => Promise.resolve(BUNDLE),
});

const setting = { theme: THEME, weekStart: "monday" as const, timezone: "America/New_York" };

const meta = {
  title: "Apps/Custom app shell",
  component: OpenedApp,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof OpenedApp>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Published: Story = {
  args: {
    id: "retention-crm",
    opened: { app: liveApp(CRM_APP, { edit: true }), draft: undefined },
    api,
    reopen: () => undefined,
    setting,
  },
};

export const WithDraft: Story = {
  args: {
    id: "retention-crm",
    opened: {
      app: liveApp(CRM_APP, { edit: true }),
      draft: draftView(CRM_APP, {
        version: 2,
        changes: [
          {
            id: "c1",
            by: "maya@acme.com",
            at: "2026-11-18T14:00:00.000Z",
            summary: "Add wholesale kanban board",
          },
        ],
        customReview: REVIEW,
      }),
    },
    api,
    reopen: () => undefined,
    setting,
  },
};
