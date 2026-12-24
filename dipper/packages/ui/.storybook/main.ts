// Storybook for the web app (`pnpm storybook`): each component and page in its states, with
// made-up data and no server. It builds with packages/ui/vite.config.ts, as the app does.
// src/client/stories.test.tsx renders every story in `pnpm check`.
import type { StorybookConfig } from "@storybook/react-vite";

const config: StorybookConfig = {
  // scripts/checks/test-files.ts fails a story file this pattern leaves out.
  stories: ["../src/client/**/*.stories.tsx"],
  framework: { name: "@storybook/react-vite", options: {} },
  // Nothing leaves the laptop: no usage reports, and no news or version lookups.
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
  typescript: { reactDocgen: false },
};

export default config;
