import { expect, it } from "bun:test";
import { chatWords, hostWords } from "./agents.ts";
import { JARGON } from "./jargon.ts";
import { LEVELS } from "./levels.ts";
import { PLAIN_WORDS } from "./plain-words.ts";

it("keeps warnings at every level, in chat and in a connected host", () => {
  for (const { id } of LEVELS) {
    expect(chatWords(id)).toContain("said at every level");
    expect(hostWords(id)).toContain("still give every warning");
  }
});

it("lists the plain words for the levels that need them", () => {
  expect(chatWords("plain")).toContain('- pipe: say "connector".');
  expect(chatWords("plain")).toContain("- dimension:");
  expect(chatWords("data")).toContain('- pipe: say "connector".');
  expect(chatWords("data")).not.toContain("- dimension:");
  expect(chatWords("technical")).not.toContain("- pipe:");
});

it("keeps the words chat avoids out of plain page texts, with the same replacement", () => {
  const avoided = PLAIN_WORDS.flatMap(({ avoid = [], say }) => avoid.map((word) => [word, say]));
  expect(avoided).not.toEqual([]);
  for (const [word = "", say] of avoided) {
    expect(JARGON[word]?.instead).toBe(say);
  }
});
