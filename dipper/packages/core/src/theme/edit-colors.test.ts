import { expect, it } from "bun:test";
import { repoText } from "../repo/files.ts";
import { clientRepoWith, contextIn } from "../commands/client-repo.ts";
import { COLORS_FILE } from "./colors-file.ts";
import { setSeriesColor } from "./edit-colors.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
// Written by hand, with keys YAML reads as a number and a boolean.
const COLORS = `# Ours.
orders.year:
  2024: 1
  "2025": 2
  true: 4
`;

async function after(value: string, slot: number | null): Promise<string | undefined> {
  const repoDir = await clientRepoWith(COLORS_FILE, COLORS, false);
  const context = contextIn(repoDir, "maya@acme.com", CUBE);
  expect(await setSeriesColor(context, { dimension: "orders.year", value, slot })).toBe(true);
  return repoText(repoDir, COLORS_FILE);
}

it("changes or clears a label written without quotes, and adds no second one", async () => {
  expect(await after("2024", 3)).toBe(COLORS.replace("2024: 1", "2024: 3"));
  expect(await after("2024", null)).toBe(COLORS.replace("  2024: 1\n", ""));
  expect(await after("true", null)).toBe(COLORS.replace("  true: 4\n", ""));
  expect(await after("2025", 5)).toBe(COLORS.replace('"2025": 2', '"2025": 5'));
  expect(await after("2026", 5)).toBe(`${COLORS}  "2026": 5\n`);
});
