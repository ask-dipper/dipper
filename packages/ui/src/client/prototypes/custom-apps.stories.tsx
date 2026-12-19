// PROTOTYPE: End-to-end Storybook mockup of Custom Apps (docs/custom-apps.md) using the
// Retention CRM reference application.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { CustomAppsPrototype } from "./custom-apps-host.tsx";

const meta: Meta<typeof CustomAppsPrototype> = {
  title: "Prototypes/Custom apps",
  component: CustomAppsPrototype,
  parameters: {
    layout: "fullscreen",
  },
};

export default meta;
type Story = StoryObj<typeof CustomAppsPrototype>;

/**
 * Interactive walkthrough starting at the published Retention CRM (v1) inside Dipper's app shell.
 * Use the top-right persona switcher, Ask chat dock, "Simulate v2 edit", Versions, Data & safety,
 * and the bottom stage bar to walk the entire lifecycle.
 */
export const RetentionCrmWalkthrough: Story = {
  args: {
    initialStage: "app",
    initialPersona: "maya",
    initialVersion: 1,
    initialDraftV2: false,
    initialChatOpen: false,
  },
};

/**
 * Step 1 -> 2 -> 3 of the product bet: start with an analytical question in Dipper chat, open an
 * interactive isolated preview beside chat, add shared app tables, then save as a full-page app.
 */
export const ChatToInteractivePreview: Story = {
  args: {
    initialStage: "chat-preview",
    initialPersona: "maya",
    initialChatStep: 3,
  },
};

/**
 * Draft v2 adding the Wholesale Kanban board and 'Awaiting samples' stage, with Dipper's host-owned
 * Review & Publish dialog showing automated checks, additive schema migration, and capability diff.
 */
export const DraftV2AndPublishReview: Story = {
  args: {
    initialStage: "app",
    initialPersona: "sarah",
    initialVersion: 1,
    initialDraftV2: true,
    initialCrmTab: "wholesale",
    initialOpenReview: true,
  },
};

/**
 * Sam Rivera (Viewer · UK only, PII masked) opening Maya's saved "VIP customers at risk" segment.
 * Proves the rule definition is shared while results, counts, emails, and edit/approve controls
 * strictly obey the current viewer's permissions.
 */
export const RestrictedViewerBoundary: Story = {
  args: {
    initialStage: "app",
    initialPersona: "sam",
    initialVersion: 2,
    initialCrmTab: "segments",
  },
};

/**
 * Immersive full-screen mode where the custom app owns 100% of the viewport, with a minimal
 * floating pill to return to Dipper's normal app shell.
 */
export const ImmersiveFullscreen: Story = {
  args: {
    initialStage: "app",
    initialPersona: "maya",
    initialVersion: 2,
    initialFullscreen: true,
    initialCrmTab: "wholesale",
  },
};

/**
 * Bespoke Custom App ("BFCM Margin Lab") rendered with ZERO Dipper design tokens or UI components
 * inside the isolated app canvas — showing that Dipper can generate completely custom aesthetics
 * (Obsidian hardware console / Swiss broadsheet paper) and bespoke interactive tools while keeping
 * Dipper's host shell, permissions, Python sandbox, and approval dialogs consistent outside.
 */
export const BespokeScenarioLab: Story = {
  args: {
    initialStage: "app",
    initialApp: "bfcm",
    initialPersona: "maya",
  },
};

/**
 * BFCM Margin Lab in immersive full-screen War Room / TV mode — 100% bespoke UI with only Dipper's
 * tiny floating exit pill in the bottom-right corner.
 */
export const BespokeWarRoomFullscreen: Story = {
  args: {
    initialStage: "app",
    initialApp: "bfcm",
    initialPersona: "maya",
    initialFullscreen: true,
  },
};
