import type { Meta, StoryObj } from "@storybook/react-vite";
import type { NoteDetail, References } from "@dipper/core/browser";
import { blankNote } from "../../context/editor.tsx";
import { PageChatProvider } from "../../page-chat.ts";
import { Reader } from "./reader.tsx";

const noop = (): void => undefined;

const UNVERIFIED_ID = "note:7e0e9f76-0a3c-4f29-8a6b-6e8b5f5c2d10";
const VERIFIED_ID = "note:23e25e5e-8007-42e6-9016-aa086aacb81f";

const unverifiedNote: NoteDetail = {
  ...blankNote(),
  id: UNVERIFIED_ID,
  title: "Ship date vs. original order date",
  type: "Reference",
  inclusion: "Reference",
  home: "app:warehouse-performance",
  homeTitle: "Warehouse Performance",
  audience: "Owner and admins",
  canEdit: true,
  status: "Unverified",
  at: "2026-12-13T18:00:00.000Z",
  createdAt: "2026-12-13T18:00:00.000Z",
  createdBy: "isaaclyon@gmail.com",
  approvedBy: "isaaclyon@gmail.com",
  version: 1,
  revision: 1,
  body: [
    "**What left the warehouse on Wednesday?** Outbound shipping counts [packages shipped](https://example.com) by Pacific ship date, not orders.",
    "**What happened to orders placed on Monday?** The fulfillment sections group orders and units by original order date. An order placed Monday and shipped Wednesday belongs to Monday for fulfillment, but its package counts toward Wednesday’s outbound activity.",
    "The separate “Order shipping and completion” section is marked “not connected yet.” Don’t read a blank there as zero.",
  ].join("\n\n"),
  checks: [],
  history: [],
};

const emptyReferences: References = {
  object: {
    id: UNVERIFIED_ID,
    title: unverifiedNote.title,
    kind: "Note",
    canEdit: true,
    audience: "Owner and admins",
  },
  owned: [],
  children: [],
  links: [],
  mentionedIn: [],
  usedBy: [],
  dependsOn: [],
};

const verifiedNote: NoteDetail = {
  ...blankNote(),
  id: VERIFIED_ID,
  title: "Net revenue excludes gift card purchases",
  type: "Convention",
  inclusion: "Always include",
  home: "metric:sales.net_revenue",
  homeTitle: "Net revenue",
  audience: "Everyone",
  canEdit: true,
  status: "Verified",
  at: "2026-11-18T15:00:00.000Z",
  createdAt: "2026-10-02T15:00:00.000Z",
  createdBy: "sam@acme.com",
  approvedBy: "sam@acme.com",
  version: 3,
  revision: 2,
  body: [
    "Gift card purchases are recorded as deferred liability until redeemed. **Net revenue** only recognizes the sale when the card is spent on merchandise.",
    "When comparing Shopify’s payout report with the Sales dashboard, filter out `product_type = 'Gift Card'` first.",
  ].join("\n\n"),
  checks: [
    {
      kind: "Verified",
      by: "sam@acme.com",
      at: "2026-11-18T15:00:00.000Z",
      evidence: "Reconciled October Shopify payouts against net_revenue in Cube.",
      expiresAt: "2027-02-16T15:00:00.000Z",
    },
  ],
  history: [
    {
      ...blankNote(),
      type: "Convention",
      inclusion: "Always include",
      home: "metric:sales.net_revenue",
      revision: 1,
      title: "Net revenue excludes gift cards",
      body: "Gift card purchases are excluded from net revenue.",
      at: "2026-10-02T15:00:00.000Z",
      approvedBy: "sam@acme.com",
      checks: [],
    },
  ],
};

const populatedReferences: References = {
  object: {
    id: VERIFIED_ID,
    title: verifiedNote.title,
    kind: "Note",
    canEdit: true,
    audience: "Everyone",
  },
  owned: [],
  children: [],
  links: [
    {
      id: "app:sales-overview",
      title: "Sales overview",
      kind: "App",
      canEdit: true,
      audience: "Everyone",
    },
  ],
  mentionedIn: [],
  usedBy: [
    {
      id: "metric:sales.net_revenue",
      title: "Net revenue",
      kind: "Metric",
      canEdit: true,
      audience: "Everyone",
    },
  ],
  dependsOn: [],
};

const meta = {
  title: "Pages/Context Reader",
  component: Reader,
  parameters: { layout: "fullscreen" },
  args: {
    note: unverifiedNote,
    timezone: "America/New_York",
    edit: noop,
    removed: noop,
    references: emptyReferences,
  },
  render: (args) => (
    <PageChatProvider value={{ ask: noop, open: noop, conversations: [] }}>
      <div className="min-h-screen bg-background p-6">
        <div className="mx-auto max-w-[960px] rounded-card bg-card p-6 shadow-card">
          <Reader {...args} />
        </div>
      </div>
    </PageChatProvider>
  ),
} satisfies Meta<typeof Reader>;

export default meta;
type Story = StoryObj<typeof meta>;

export const UnverifiedReference: Story = {};

export const VerifiedWithReferences: Story = {
  args: {
    note: verifiedNote,
    references: populatedReferences,
  },
};
