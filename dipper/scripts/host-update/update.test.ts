import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { Failure, thisMachine, type Machine } from "../host-setup/machine.ts";
import { movesOf, unread, type Git } from "./releases.ts";
import { update } from "./update.ts";

const ME = ["-c", "user.name=Ada", "-c", "user.email=ada@example.com"];
const FREE = "**Upgrade: restart only.** No change needs an upgrade step.";
const STEPS = "**Upgrade: needs steps.** Do each of these steps before the restart.";

const gitIn =
  (dir: string): Git =>
  (...args) =>
    execFileSync("git", ["-C", dir, ...ME, ...args], { encoding: "utf8", stdio: "pipe" });

/** A repo with one commit, whose files are these. */
function repo(files: Readonly<Record<string, string>>): { dir: string; git: Git } {
  const dir = mkdtempSync(join(tmpdir(), "dipper-update-"));
  const git = gitIn(dir);
  git("init", "--quiet");
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(dir, name), text);
  }
  git("add", ".");
  git("commit", "--quiet", "--allow-empty", "--message", "Start");
  return { dir, git };
}

/** Dipper's checkout, with a commit and a tag for each release in turn. */
function releases(tags: readonly (readonly [tag: string, notes: string])[]): Git {
  const { git } = repo({});
  for (const [tag, notes] of tags) {
    git("commit", "--quiet", "--allow-empty", "--message", tag);
    git("tag", "--annotate", tag, "--message", `${tag}\n\n${notes}`);
  }
  return git;
}

const client = (dipper: string, toolkit: string) =>
  repo({
    "dipper.env": `# Pins Dipper\nDIPPER_VERSION=${dipper}\nDIPPER_WEB_SERVICE=juno-web.service\n`,
    "toolkit.env": `TOOLKIT_VERSION=${toolkit}\n`,
  });

describe("which releases a client moves to", () => {
  const git = releases([
    ["v0.9.0", STEPS],
    ["nightly", ""],
    ["v0.10.0", STEPS],
    ["v0.10.1", FREE],
    ["connectors-v9.0.0", STEPS],
    ["connectors-v9.1.0", FREE],
    ["connectors-nightly", ""],
  ]);
  const moves = (dipper: string, toolkit: string) =>
    movesOf(git, client(dipper, toolkit).dir).map(({ part, to, steps }) => [part.name, to, steps]);

  test("the latest of each, with every release on the way that has steps", () => {
    expect(moves("0.9.0", "9.0.0")).toEqual([
      ["Dipper", "0.10.1", ["0.10.0"]],
      ["Dipper Connectors", "9.1.0", []],
    ]);
  });

  test("none when it runs the latest", () => {
    expect(moves("0.10.1", "9.1.0")).toEqual([]);
  });

  test("a nightly moves once a release has all it holds, and a person reads that one", () => {
    expect(moves("nightly", "nightly")).toEqual([["Dipper", "0.10.1", ["0.10.1"]]]);
  });

  test("only naming the newest version lets a release with steps in", () => {
    const found = movesOf(git, client("0.9.0", "9.0.0").dir);
    expect(unread(found, []).map(({ to }) => to)).toEqual(["0.10.1"]);
    expect(unread(found, ["0.10.0"])).toHaveLength(1);
    expect(unread(found, ["0.10.1"])).toEqual([]);
  });
});

describe("an update", () => {
  const tags = releases([
    ["v0.9.0", FREE],
    ["v0.9.1", FREE],
    ["connectors-v9.0.0", FREE],
    ["connectors-v9.1.0", FREE],
  ]);

  /** Runs one whose restarts end with these codes, against a real client's repo. */
  async function updated(
    codes: readonly number[],
    during: (dir: string) => void = () => undefined,
  ) {
    const { dir, git } = client("0.9.0", "9.0.0");
    const lines: string[] = [];
    const left = [...codes];
    const machine: Machine = {
      ...thisMachine,
      say: () => undefined,
      run: async (program, args) => {
        lines.push(args.join(" "));
        const restarting = args.join(" ").includes("stack/restart.sh");
        if (restarting && left.length === codes.length) {
          during(dir);
        }
        const code = restarting ? (left.shift() ?? 0) : 0;
        return code === 0 ? "" : Promise.reject(new Failure(program, code, ""));
      },
    };
    const error = await update({ machine, dir, checkout: "/dipper" }, movesOf(tags, dir)).then(
      () => "",
      String,
    );
    const restarts = lines.filter((line) => line.includes("stack/restart.sh")).length;
    return { dir, git, lines, error, restarts };
  }

  const pins = (dir: string) =>
    ["dipper.env", "toolkit.env"].map((file) => readFileSync(join(dir, file), "utf8")).join("");

  test("builds and checks the new versions, then commits their pins alone and restarts", async () => {
    const { dir, git, lines, error, restarts } = await updated([0]);
    expect(error).toBe("");
    expect(restarts).toBe(1);
    expect(pins(dir)).toBe(
      "# Pins Dipper\nDIPPER_VERSION=0.9.1\nDIPPER_WEB_SERVICE=juno-web.service\nTOOLKIT_VERSION=9.1.0\n",
    );
    expect(git("log", "-1", "--format=%s").trim()).toBe(
      "Update to Dipper 0.9.1 and Dipper Connectors 9.1.0",
    );
    const at = (text: string) => lines.findIndex((line) => line.includes(text));
    expect(at("local release")).toBeLessThan(at("./check"));
    expect(at("./check")).toBeLessThan(at("stack/restart.sh"));
  });

  test("puts the old versions back when the new ones don't come up", async () => {
    const { dir, error, restarts } = await updated([1, 0]);
    expect(error).toContain("runs the old ones again");
    expect(restarts).toBe(2);
    expect(pins(dir)).toContain("DIPPER_VERSION=0.9.0");
    expect(pins(dir)).toContain("TOOLKIT_VERSION=9.0.0");
  });

  test("puts the old versions back around what else the repo changed meanwhile", async () => {
    const { dir, git, error, restarts } = await updated([1, 0], (repoDir) => {
      const path = join(repoDir, "dipper.env");
      writeFileSync(path, readFileSync(path, "utf8").replace("juno-web", "juno-live"));
      gitIn(repoDir)("commit", "--quiet", "--all", "--message", "Rename the service");
      writeFileSync(join(repoDir, "access.yaml"), "people: []\n");
      gitIn(repoDir)("add", "access.yaml");
    });
    expect(error).toContain("runs the old ones again");
    expect(restarts).toBe(2);
    expect(pins(dir)).toBe(
      "# Pins Dipper\nDIPPER_VERSION=0.9.0\nDIPPER_WEB_SERVICE=juno-live.service\nTOOLKIT_VERSION=9.0.0\n",
    );
    expect(git("status", "--porcelain").trim()).toBe("A  access.yaml");
  });

  test("leaves the pins as they were when they can't be committed", async () => {
    const { dir, git } = client("0.9.0", "9.0.0");
    writeFileSync(join(dir, ".git/hooks/pre-commit"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const machine: Machine = { ...thisMachine, run: async () => Promise.resolve("") };
    const found = update({ machine, dir, checkout: "/dipper" }, movesOf(tags, dir));
    expect(await found.then(() => "", String)).toContain("commit");
    expect(git("status", "--porcelain")).toBe("");
  });

  test("restarts nothing more when loads never finished", async () => {
    const { dir, error, restarts } = await updated([75]);
    expect(error).toContain("nothing changed");
    expect(restarts).toBe(1);
    expect(pins(dir)).toContain("DIPPER_VERSION=0.9.0");
  });

  test("says so when neither comes up", async () => {
    expect((await updated([1, 1])).error).toContain("may be down");
  });

  test("leaves a pin somebody is editing alone", async () => {
    const { dir } = client("0.9.0", "9.0.0");
    writeFileSync(join(dir, "dipper.env"), "DIPPER_VERSION=0.9.0\n# mine\n");
    const machine: Machine = {
      ...thisMachine,
      run: async () => Promise.resolve(""),
    };
    const found = update({ machine, dir, checkout: "/dipper" }, movesOf(tags, dir));
    expect(await found.then(() => "", String)).toContain("changes nobody committed");
    expect(readFileSync(join(dir, "dipper.env"), "utf8")).toContain("0.9.0");
  });
});
