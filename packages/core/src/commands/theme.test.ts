import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findPerson } from "../access/access.ts";
import { runCommand } from "../registry.ts";
import { testContext } from "../test/context.ts";
import { loadTheme } from "../theme/load.ts";
import { clientRepo, clientRepoWith, contextIn, logOf } from "./client-repo.ts";

const repoDir = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));
const context = testContext({
  person: findPerson("people:\n  - { email: sam@acme.com, role: viewer }\n", "sam@acme.com"),
  cube: { apiUrl: "http://localhost:1", secret: "test" },
  repoDir,
  now: () => new Date("2026-11-18T12:00:00Z"),
});

describe("theme.get", () => {
  it("gives a viewer the chart variables for both modes and the mapped series colors", async () => {
    const envelope = await runCommand("theme.get", {}, context);
    // The fixture client names the dipper palette: the look-and-feel prototype's series colors,
    // with their own values in each mode.
    expect(envelope).toEqual({
      ok: true,
      result: {
        chart: {
          light: {
            "--chart-1": "#1f5fae",
            "--chart-2": "#b8801f",
            "--chart-3": "#548264",
            "--chart-4": "#7277b5",
            "--chart-5": "#3c8d90",
            "--chart-6": "#995b9d",
            "--chart-7": "#5c6a7d",
            "--chart-8": "#8a7a3a",
            "--chart-other": "#8e949d",
          },
          dark: {
            "--chart-1": "#4f9ef0",
            "--chart-2": "#daa442",
            "--chart-3": "#54946f",
            "--chart-4": "#b2b7fa",
            "--chart-5": "#5fc2c8",
            "--chart-6": "#c07fc4",
            "--chart-7": "#8c9bb2",
            "--chart-8": "#b0a25e",
            "--chart-other": "#606773",
          },
        },
        colors: {
          "loop_returns.return_outcome": { exchange: 3, gift_card: 4, refund: 6 },
          "paid_ads.platform": { Google: 2, Meta: 1, TikTok: 3 },
          "sales.sales_channel": { web: 1, pos: 2 },
        },
      },
    });
  });
});

describe("theme.series.set", () => {
  const dimension = "sales.sales_channel";
  const email = { dimension, value: "Email", slot: 3 };
  const paint =  async (
    where: typeof context,
    input: { dimension: string; value: string; slot: number | null },
  ) => runCommand("theme.series.set", input, where);

  it("creates colors.yaml, commits the mapping once, and ignores a repeat", async () => {
    const repo = await clientRepo(true);
    const admin = contextIn(repo, "maya@acme.com", context.cube);
    await expect(paint(admin, email)).resolves.toEqual({ ok: true, result: { changed: true } });
    await expect(paint(admin, email)).resolves.toEqual({ ok: true, result: { changed: false } });
    await expect(readFile(join(repo, "colors.yaml"), "utf8")).resolves.toBe(
      "sales.sales_channel:\n  Email: 3\n",
    );
    expect((await loadTheme(repo, undefined)).slotMap).toEqual({ [dimension]: { Email: 3 } });
    expect(await logOf(repo)).toEqual([
      "maya@acme.com: Set shared series color for sales.sales_channel",
      "setup@acme.com: Start",
    ]);
  });

  it("preserves other mappings and rejects reusing a slot within one dimension", async () => {
    const before =
      "# Channels\nsales.sales_channel:\n  Web: 3\n  Store: 2\npaid_ads.platform:\n  Google: 3\n";
    const repo = await clientRepoWith("colors.yaml", before, false);
    const admin = contextIn(repo, "maya@acme.com", context.cube);
    const file = join(repo, "colors.yaml");
    await expect(paint(admin, email)).resolves.toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    await expect(readFile(file, "utf8")).resolves.toBe(before);
    await expect(paint(admin, { dimension, value: "Web", slot: null })).resolves.toMatchObject({
      ok: true,
      result: { changed: true },
    });
    await expect(paint(admin, email)).resolves.toMatchObject({ ok: true });
    await expect(readFile(file, "utf8")).resolves.toBe(
      "# Channels\nsales.sales_channel:\n  Store: 2\n  Email: 3\npaid_ads.platform:\n  Google: 3\n",
    );
  });

  it("refuses a non-admin and keeps malformed existing mappings untouched", async () => {
    const before = "sales.sales_channel:\n  Web: 9\n";
    const repo = await clientRepoWith("colors.yaml", before, false);
    const editor = contextIn(repo, "li@acme.com", context.cube);
    const admin = contextIn(repo, "maya@acme.com", context.cube);
    await expect(paint(editor, email)).resolves.toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    await expect(paint(admin, email)).resolves.toMatchObject({
      ok: false,
      error: { code: "invalid_file" },
    });
    await expect(readFile(join(repo, "colors.yaml"), "utf8")).resolves.toBe(before);
  });
});
