import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { NEWS } from "@dipper/core/browser";
import { expect, it } from "bun:test";
import { storyNameFromExport, toId } from "storybook/internal/csf";
import * as pictures from "./pictures.stories.tsx";

const ids = NEWS.map(({ id }) => id);

it("has a light and a dark picture of each piece of news, and none left over", () => {
  const files = readdirSync(resolve(import.meta.dirname, "../../../public/news"));
  expect(files.toSorted()).toEqual(
    ids.flatMap((id) => [`${id}-dark.webp`, `${id}-light.webp`]).toSorted(),
  );
});

it("draws each picture in a story named after the news, and says what it shows", () => {
  const { default: meta, ...stories } = pictures;
  const drawn = Object.keys(stories).map((name) => toId(meta.title, storyNameFromExport(name)));
  expect(drawn.toSorted()).toEqual(ids.map((id) => toId(meta.title, id)).toSorted());
  expect(NEWS.filter(({ picture }) => picture.trim() === "")).toEqual([]);
});
