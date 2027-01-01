// Renders every story, so `pnpm check` fails when a screen no longer draws. Dark mode only swaps
// colors in CSS, which this window does not paint, so one story shows that the mode reaches the
// page. Like the other tests, stories run offline in New York time.
import { globSync } from "node:fs";
import { relative, resolve } from "node:path";
import {
  composeStory,
  setProjectAnnotations,
  type Meta,
  type StoryObj,
} from "@storybook/react-vite";
import { beforeAll, describe, expect, it } from "bun:test";
import type { Wording } from "@dipper/wording";
import main from "../../.storybook/main.ts";
import preview from "../../.storybook/preview.tsx";

/** A story file: its default export describes the component, and every other export is a story. */
type StoryFile = Readonly<Record<string, StoryObj>> & { readonly default: Meta };

function isStoryFile(file: unknown): file is StoryFile {
  return (
    typeof file === "object" &&
    file !== null &&
    "default" in file &&
    Object.keys(file).length > 1 &&
    Object.values(file).every(
      (value: unknown) =>
        value !== null && (typeof value === "object" || typeof value === "function"),
    )
  );
}

function isWording(value: unknown): value is Wording<Readonly<Record<string, unknown>>> {
  return typeof value === "object" && value !== null && "definition" in value && "at" in value;
}

// The same files as the `stories` pattern in .storybook/main.ts.
const files: Record<string, StoryFile> = {};
for (const path of globSync("**/*.stories.tsx", { cwd: import.meta.dirname }).sort()) {
  const name = `./${path}`;
  const story: unknown = await import(name);
  if (!isStoryFile(story)) {
    throw new TypeError(`Expected story metadata and named stories in ${name}.`);
  }
  files[name] = story;
}

const annotations = setProjectAnnotations([preview]);
beforeAll(async () => {
  await annotations.beforeAll();
});

it("renders the same files Storybook discovers", () => {
  const cwd = resolve(import.meta.dirname, "../../.storybook");
  const patterns = main.stories;
  if (!Array.isArray(patterns) || !patterns.every((pattern) => typeof pattern === "string")) {
    throw new TypeError("Expected story globs in .storybook/main.ts.");
  }
  const shown = globSync(patterns, { cwd }).map(
    (path) => `./${relative(import.meta.dirname, resolve(cwd, path))}`,
  );
  expect(shown.length).toBeGreaterThan(0);
  expect(Object.keys(files).toSorted()).toEqual(shown.toSorted());
});

/** The names the wording files give their texts, such as loadsAbout, which nobody should read. */
const textNames = new Set<string>();
for (const path of globSync("wording/*.ts", { cwd: import.meta.dirname })) {
  const texts: unknown = path.endsWith(".test.ts") ? {} : await import(`./${path}`);
  for (const text of Object.values(texts ?? {})) {
    if (isWording(text)) {
      Object.keys(text.definition.messages).forEach((name) => textNames.add(name));
    }
  }
}

it("knows the names of the texts", () => {
  expect(textNames).toContain("loadsAbout");
});

/** Text names shown in place of their texts. One plain word, such as source, can be data. */
function shownNames(): string[] {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const shown: string[] = [];
  while (walker.nextNode() !== null) {
    const text = walker.currentNode.textContent?.trim() ?? "";
    if (/^[a-z]+[A-Z]/u.test(text) && textNames.has(text)) {
      shown.push(text);
    }
  }
  return shown;
}

describe.each(Object.entries(files))("%s", (_file, file) => {
  const { default: meta, ...exports } = file;
  const stories = Object.entries(exports).map(
    ([name, story]) => [name, composeStory(story, meta, undefined, name)] as const,
  );

  it.each(stories)("draws %s", async (_name, Story) => {
    await Story.run({ globals: { mode: "light" } });
    expect(
      document.body.querySelectorAll("select:not([hidden], [aria-hidden='true'])"),
    ).toHaveLength(0);
    expect(shownNames()).toEqual([]);
  });
});

it("draws a story in dark mode", async () => {
  const [file] = Object.values(files);
  if (file === undefined) {
    throw new Error("Expected a story file.");
  }
  const { default: meta, ...exports } = file;
  const [story] = Object.values(exports);
  if (story === undefined) {
    throw new Error("Expected a story.");
  }
  await composeStory(story, meta, undefined, "dark").run({ globals: { mode: "dark" } });
  expect(document.documentElement.classList.contains("dark")).toBe(true);
});
