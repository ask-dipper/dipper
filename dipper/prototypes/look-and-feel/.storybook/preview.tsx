import type { Decorator, Preview } from "@storybook/react-vite";
import { useEffect } from "react";
import "../src/styles/app.css";

/** Mode and accent from the toolbar. Sets `.dark` and `data-accent` on <html>, like the real app will. */
const withTheme: Decorator = (Story, context) => {
  const dark = context.globals.mode === "dark";
  const accent = String(context.globals.accent ?? "coral");
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", dark);
    if (accent === "coral") root.removeAttribute("data-accent");
    else root.setAttribute("data-accent", accent);
  }, [dark, accent]);
  return <Story />;
};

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
    accent: {
      description: "Accent preset an admin picks for the whole company",
      toolbar: {
        title: "Accent",
        icon: "paintbrush",
        items: ["coral", "tangerine", "forest", "ocean", "grape", "graphite"].map((value) => ({
          value,
          title: value[0].toUpperCase() + value.slice(1),
        })),
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { mode: "light", accent: "coral" },
  parameters: {
    layout: "fullscreen",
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
