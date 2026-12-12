import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { loadTheme, validateTheme } from "./load.ts";
import { PALETTES } from "./palette.ts";

const fixtureRepo = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));

/** A client repo holding the given files, by path. */
async function repoWith(files: Readonly<Record<string, string>>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "dipper-theme-"));
  await mkdir(join(dir, "themes"));
  await Promise.all(
    Object.entries(files).map(async ([path, text]) => {
      await writeFile(join(dir, path), text);
    }),
  );
  return dir;
}

const THEME = "./themes/acme.yaml";

describe("validateTheme", () => {
  it("finds nothing wrong with the fixture client", async () => {
    expect(await validateTheme(fixtureRepo, THEME)).toEqual([
      { file: "themes/acme.yaml", problems: [] },
      { file: "colors.yaml", problems: [] },
    ]);
  });

  it("checks nothing in a repo with no theme and no colors.yaml", async () => {
    const repoDir = await repoWith({});
    expect(await validateTheme(repoDir, undefined)).toEqual([]);
  });

  it("reports a missing theme file", async () => {
    const repoDir = await repoWith({});
    expect(await validateTheme(repoDir, THEME)).toEqual([
      {
        file: "themes/acme.yaml",
        problems: ["dipper.config.yaml names this theme file, but it doesn't exist."],
      },
    ]);
  });

  it("refuses theme settings other than palette", async () => {
    const repoDir = await repoWith({
      "themes/acme.yaml": "palette: dipper\nfonts: { body: Inter }\n",
    });
    const [report, ...rest] = await validateTheme(repoDir, THEME);
    expect(rest).toEqual([]);
    expect(report?.file).toBe("themes/acme.yaml");
    expect(report?.problems.join()).toContain("fonts");
  });

  it("reports problems in the theme's palette and in colors.yaml together", async () => {
    const repoDir = await repoWith({
      "themes/acme.yaml": "palette: ocean\n",
      "colors.yaml": "orders.channel:\n  Email: 0\n",
    });
    const [theme, colors, ...rest] = await validateTheme(repoDir, THEME);
    expect(rest).toEqual([]);
    expect(theme).toEqual({
      file: "themes/acme.yaml",
      problems: ["There is no palette named ocean. Named palettes: dipper."],
    });
    expect(colors?.file).toBe("colors.yaml");
    expect(colors?.problems.join()).toContain("/orders.channel/Email");
  });
});

describe("loadTheme", () => {
  it("uses the dipper palette when the repo sets no theme", async () => {
    const repoDir = await repoWith({});
    const palette = PALETTES.get("dipper");
    if (palette === undefined) {
      throw new Error("Missing the default palette.");
    }
    expect(await loadTheme(repoDir, undefined)).toEqual({
      palette,
      slotMap: {},
    });
  });

  it("throws, naming each problem, when the theme is invalid", async () => {
    const repoDir = await repoWith({ "themes/acme.yaml": "palette: ocean\n" });
    expect((await rejectionOf(loadTheme(repoDir, THEME))).message).toMatch(
      "themes/acme.yaml: There is no palette named ocean. Named palettes: dipper.",
    );
  });
});
