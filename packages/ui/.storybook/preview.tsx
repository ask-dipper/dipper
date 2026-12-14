// What every story gets: the app's styles and font, and the toolbar's two switches. Mode is light
// or dark, shown the way the app shows it (src/client/theme/mode.ts). Theme is the client's theme
// (concept/themes.md), whose series colors wrap the story as theme.get's CSS variables.
import "@fontsource-variable/plus-jakarta-sans";
import type { ThemeResult } from "@dipper/core/browser";
import type { Decorator, Preview } from "@storybook/react-vite";
import { useEffect, type ReactNode } from "react";
import { DEFAULT_THEME, storyTheme, THEMES } from "../stories/theme.ts";
import "../src/client/styles.css";
import { showHostMode } from "../src/client/theme/mode.ts";

interface ThemedProps {
  readonly dark: boolean;
  /** The series colors, as theme.get sends them. */
  readonly chart: ThemeResult["chart"];
  readonly children: ReactNode;
}

function Themed({ dark, chart, children }: ThemedProps): ReactNode {
  useEffect(() => {
    showHostMode(dark ? "dark" : "light");
  }, [dark]);
  // `contents` keeps the wrapper out of the layout, so a page still fills the screen.
  return (
    <div className="contents" style={dark ? chart.dark : chart.light}>
      {children}
    </div>
  );
}

const withTheme: Decorator = (Story, { globals }) => (
  <Themed dark={globals["mode"] === "dark"} chart={storyTheme(globals).chart}>
    <Story />
  </Themed>
);

const preview: Preview = {
  decorators: [withTheme],
  globalTypes: {
    mode: {
      description: "Light or dark mode",
      toolbar: {
        title: "Mode",
        icon: "mirror",
        items: [
          { value: "light", title: "Light" },
          { value: "dark", title: "Dark" },
        ],
        dynamicTitle: true,
      },
    },
    theme: {
      description: "The client's theme, which sets the series colors",
      toolbar: {
        title: "Theme",
        icon: "paintbrush",
        items: THEMES.map((value) => ({ value, title: `Theme: ${value}` })),
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { mode: "light", theme: DEFAULT_THEME },
  parameters: {
    backgrounds: { disable: true },
    viewport: {
      options: {
        laptop: { name: "Laptop", type: "desktop", styles: { width: "1280px", height: "800px" } },
        desktop: { name: "Desktop", type: "desktop", styles: { width: "1440px", height: "900px" } },
      },
    },
    controls: { expanded: true },
  },
};

export default preview;
