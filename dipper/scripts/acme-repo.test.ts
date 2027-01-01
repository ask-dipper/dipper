// Acme's own client repo, made in a temporary folder from the real fixture.
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "./test/rejection.ts";
import { makeAcmeRepo, targetProblem } from "./acme-repo.ts";

let home: string;
let target: string;

beforeEach(async () => {
  // The real path, since git names the repo by it and macOS's temporary folder is a link.
  home = await realpath(await mkdtemp(join(tmpdir(), "dipper-acme-")));
  target = join(home, "repo");
});

/** Runs git on the made repo, named on the command line as a git hook's GIT_DIR would win. */
const git = (args: readonly string[]) =>
  execFileSync("git", [`--git-dir=${join(target, ".git")}`, `--work-tree=${target}`, ...args], {
    cwd: target,
    encoding: "utf8",
  });

const logOf = () => git(["log", "--format=%ae %ce: %s"]).trim().split("\n");

describe("makeAcmeRepo", () => {
  it("copies what Dipper reads, without the generator, and commits it once as Setup", async () => {
    expect(await makeAcmeRepo(target)).toBe("made");
    const files = await readdir(target);
    expect(files).toEqual<unknown>(
      expect.arrayContaining(["access.yaml", "dipper.config.yaml", "apps", "transform"]),
    );
    expect(files).not.toContain("generator");
    const orders = await readFile(join(target, "model/cubes/orders.yml"), "utf8");
    expect(orders).toContain('f."shipping_zip"');
    expect(orders).toContain("name: metro_match");
    expect(orders).toContain("name: state_match");
    expect(orders).toContain("name: county_match");
    expect(orders.match(/WITH cities AS/g)).toHaveLength(1);
    expect(orders).not.toContain("name: shipping_zip");
    // The dbt project, whose YAML mart.list and cube.draft read.
    expect(await readdir(join(target, "transform"))).toContain("dbt_project.yml");
    expect(logOf()).toEqual(["setup@acme.com setup@acme.com: Copy Acme from fixtures/client"]);
    expect(git(["status", "--porcelain"])).toBe("");
    expect(git(["rev-parse", "--show-toplevel"]).trim()).toBe(target);
  });

  it("keeps a repo that is there, with the commits made while testing", async () => {
    await makeAcmeRepo(target);
    await writeFile(join(target, "notes.md"), "Tried a rename.\n");
    git(["add", "notes.md"]);
    git(["-c", "user.name=Maya", "-c", "user.email=maya@acme.com", "commit", "-qm", "Notes"]);
    expect(await makeAcmeRepo(target)).toBe("kept");
    expect(logOf()).toHaveLength(2);
    expect(await readFile(join(target, "notes.md"), "utf8")).toBe("Tried a rename.\n");
  });

  it("copies the fixture again on reset, leaving the folder above it alone", async () => {
    await makeAcmeRepo(target);
    await writeFile(join(target, "access.yaml"), "people: []\n");
    await writeFile(join(home, "warehouse.duckdb"), "the data");
    expect(await makeAcmeRepo(target, { reset: true })).toBe("made");
    expect(await readFile(join(target, "access.yaml"), "utf8")).toContain("maya@acme.com");
    expect(logOf()).toHaveLength(1);
    expect(await readFile(join(home, "warehouse.duckdb"), "utf8")).toBe("the data");
  });

  it("writes an eval's planted files over the copy, inside its one commit", async () => {
    const files = { "apps/plant/app.yaml": "title: Planted\n", "context.md": "Planted.\n" };
    await makeAcmeRepo(target, { files });
    expect(await readFile(join(target, "apps/plant/app.yaml"), "utf8")).toBe("title: Planted\n");
    expect(logOf()).toHaveLength(1);
    expect(git(["status", "--porcelain"])).toBe("");
    expect(
      (await rejectionOf(makeAcmeRepo(target, { reset: true, files: { "../out.md": "x" } })))
        .message,
    ).toMatch("../out.md is outside the client repo.");
  });

  // These call only the check, which deletes nothing, so a broken check can't cost a real folder.
  it("finds a problem with an empty path, the home folder, and a folder that holds the fixture", () => {
    const checkout = resolve(import.meta.dirname, "..");
    const fixture = join(checkout, "fixtures", "client");
    expect(targetProblem("")).toBe("Name the folder for Acme's client repo.");
    expect(targetProblem(homedir())).toBe(`${homedir()} is your home folder.`);
    for (const bad of [fixture, checkout]) {
      expect(targetProblem(bad)).toBe(`${bad} holds fixtures/client, which every copy comes from.`);
    }
    expect(targetProblem(join(fixture, "apps"))).toBe(
      `${join(fixture, "apps")} is inside fixtures/client, which every copy comes from.`,
    );
    expect(targetProblem(target)).toBeUndefined();
  });

  it("refuses the fixture's own folder", async () => {
    // Without reset, so a broken check would keep the folder that is there and delete nothing.
    const fixture = resolve(import.meta.dirname, "../fixtures/client");
    expect((await rejectionOf(makeAcmeRepo(fixture))).message).toMatch("holds fixtures/client");
  });
});
