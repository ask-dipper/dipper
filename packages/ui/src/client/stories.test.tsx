// @vitest-environment happy-dom
// Renders every story in light and in dark mode, so `pnpm check` fails when a screen no longer
// draws. Stories follow the rules of tests: offline, in New York time (vitest.config.ts).
import {
  composeStory,
  setProjectAnnotations,
  type Meta,
  type StoryObj,
} from "@storybook/react-vite";
import { beforeAll, describe, expect, it } from "vitest";
import main from "../../.storybook/main.ts";
import preview from "../../.storybook/preview.tsx";

/** A story file: its default export describes the component, and every other export is a story. */
type StoryFile = Readonly<Record<string, StoryObj>> & { readonly default: Meta };

// The same files as the `stories` pattern in .storybook/main.ts.
const files = import.meta.glob<StoryFile>("./**/*.stories.tsx", { eager: true });

const annotations = setProjectAnnotations([preview]);
beforeAll(async () => {
  await annotations.beforeAll();
});

describe("Storybook", () => {
  it("shows the story files this test renders", () => {
    expect(main.stories).toEqual(["../src/client/**/*.stories.tsx"]);
    expect(Object.keys(files)).toContain("./brand/bird.stories.tsx");
  });
});

describe.each(Object.entries(files))("%s", (_file, file) => {
  const { default: meta, ...exports } = file;
  const stories = Object.entries(exports).map(
    ([name, story]) => [name, composeStory(story, meta, undefined, name)] as const,
  );

  it("has a story", () => {
    expect(stories.length).toBeGreaterThan(0);
  });

  describe.each(["light", "dark"])("in %s mode", (mode) => {
    it.each(stories)("draws %s", async (_name, Story) => {
      await Story.run({ globals: { mode } });
      expect(document.documentElement.classList.contains("dark")).toBe(mode === "dark");
      expect(document.body.textContent + document.body.innerHTML).not.toBe("");
      expect(
        document.body.querySelectorAll("select:not([hidden], [aria-hidden='true'])"),
      ).toHaveLength(0);
    });
  });
});
