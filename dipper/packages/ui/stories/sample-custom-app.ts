// Acme's made-up custom app for the app page's test and stories, with a draft that adds a table.
import type { App, CustomPackageView, CustomReview } from "@dipper/core/browser";
import { draftView, THEME } from "../test/client/fake-api.ts";

export const CRM_APP: App = {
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

export const CRM_REVIEW: CustomReview = {
  files: [
    { path: "src/App.tsx", status: "modified", bytes: 420 },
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
      detail: "All imports are packages Dipper supplies.",
    },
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

export const CRM_PACKAGE: CustomPackageView = {
  id: "retention-crm",
  app: CRM_APP,
  draft: false,
  files: {
    "src/App.tsx": "export default function App() { return <main>CRM</main>; }",
    "tables/notes.yaml": "name: notes\ncolumns:\n  - name: customer_id\n    type: text\n",
  },
  tables: CRM_REVIEW.tables,
  review: CRM_REVIEW,
  problems: [],
};

export const CRM_BUNDLE = {
  id: "retention-crm",
  draft: false,
  runtime: "v1" as const,
  hash: "abc123",
  scriptHash: "sha256-test",
  html: "<!doctype html><html><body><div id='root'>Retention CRM Sandbox</div></body></html>",
};

export const SETTING = { theme: THEME, weekStart: "monday" as const, timezone: "America/New_York" };

export const CRM_DRAFT = draftView(CRM_APP, {
  version: 2,
  changes: [
    {
      id: "c1",
      by: "maya@acme.com",
      at: "2026-11-18T14:00:00.000Z",
      summary: "Add wholesale kanban board",
    },
  ],
  customReview: CRM_REVIEW,
});
