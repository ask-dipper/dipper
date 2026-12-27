// Storybook for the web app (`pnpm storybook`): each component and page in its states, with
// made-up data and no server. It builds with packages/ui/vite.config.ts, as the app does.
// src/client/stories.test.tsx renders every story in `pnpm check`.
import type { StorybookConfig } from "@storybook/react-vite";

const config: StorybookConfig = {
  // scripts/checks/test-files.ts fails a story file this pattern leaves out.
  stories: ["../src/client/**/*.stories.tsx"],
  framework: { name: "@storybook/react-vite", options: {} },
  // Nothing leaves the laptop: no usage reports, and no news or version lookups.
  // It listens on 127.0.0.1 only. Tailscale Serve can pass it on to a person's other devices, whose
  // requests then name a ts.net host.
  core: {
    disableTelemetry: true,
    disableWhatsNewNotifications: true,
    allowedHosts: [".ts.net"],
  },
  typescript: { reactDocgen: false },
  // Storybook names its own port for live reload. Left out, a page uses the port it was opened on,
  // which differs behind Tailscale Serve.
  viteFinal: (vite) => {
    const hmr = vite.server?.hmr;
    if (typeof hmr === "object") {
      Reflect.deleteProperty(hmr, "port");
    }
    return vite;
  },
};

export default config;
