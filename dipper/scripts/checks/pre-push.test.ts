import { NODE } from "../test/node.ts";
import { execFileSync, spawnSync } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { checkPush } from "./pre-push.ts";

const SCRIPT = fileURLToPath(new URL("./pre-push.ts", import.meta.url));
const ZERO = "0".repeat(40);
const REF = "refs/heads/main";
let repo: string;
let base: string;

function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8", timeout: 5000 }).trim();
}

function commit(message: string): string {
  git("add", ".");
  git("commit", "--quiet", "--allow-empty", "-m", message);
  return git("rev-parse", "HEAD");
}

function push(input: string, script = SCRIPT) {
  return spawnSync(NODE, [script], {
    cwd: repo,
    env: { PATH: `${repo}/.git/bin:/usr/bin:/bin` },
    input,
    encoding: "utf8",
    timeout: 5000,
  });
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "dipper-push-"));
  git("init", "--quiet", "--object-format=sha1", "-b", "main");
  git("config", "user.name", "Dipper Test");
  git("config", "user.email", "test@example.com");
  git("config", "core.hooksPath", ".git/unused-hooks");
  git("config", "commit.gpgsign", "false");
  base = commit("Initial commit");
  mkdirSync(join(repo, ".git/bin"));
  writeFileSync(join(repo, ".git/bin/gitleaks"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  writeFileSync(join(repo, ".git/blocked-names"), "Velvet Finch\r\nfinch\n");
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

test("rejects malformed input before scanning", () => {
  expect(() => {
    checkPush("not a Git ref update");
  }).toThrow("Could not read a proposed Git ref update");
});

test("allows a clean update and a clean new branch", () => {
  const tip = commit("Ordinary update");
  expect(push(`${REF} ${tip} ${REF} ${base}\n${REF} ${tip} refs/heads/new ${ZERO}\n`).status).toBe(
    0,
  );
});

test("fails closed without a nonempty private list, but permits deletions", () => {
  const file = join(repo, ".git/blocked-names");
  rmSync(file);
  expect(push(`${REF} ${base} ${REF} ${ZERO}\n`).stderr).toContain("blocked-names");
  writeFileSync(file, "\n \n");
  expect(push(`${REF} ${base} ${REF} ${ZERO}\n`).status).toBe(1);
  expect(push(`(delete) ${ZERO} ${REF} ${base}\n`).status).toBe(0);
});

test("rejects a name in content even if a later commit removes it, without printing it", () => {
  const file = join(repo, "notes");
  writeFileSync(file, Buffer.from("\x00VELVET FINCH\x00"));
  commit("Add notes");
  rmSync(file);
  const tip = commit("Remove notes");
  const result = push(`${REF} ${tip} ${REF} ${base}\n`);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("blocked name");
  expect(result.stderr).not.toMatch(/finch|notes/i);
});

test.each(["path", "message", "tag", "ref"])("rejects a name in a %s", (surface) => {
  if (surface === "path") {
    writeFileSync(join(repo, "data-Finch.txt"), "No names here.");
  }
  const tip = commit(surface === "message" ? "Use FINCH data" : "Add data");
  if (surface === "tag") {
    git("tag", "-a", "preview", "-m", "Use Finch data");
  }
  const oid = surface === "tag" ? git("rev-parse", "preview") : tip;
  const dest = surface === "ref" ? "refs/heads/preview-finch" : "refs/tags/preview";
  expect(push(`${REF} ${oid} ${dest} ${ZERO}\n`).stderr).toContain("blocked name");
});

// Use a synthetic receipt and pin in a private copy of the scanner. The real hook has no switch
// for adding pins, and these tests need neither the publisher's files nor public history.
function approval(id: string): string {
  const key = randomBytes(32);
  const data = execFileSync("git", ["cat-file", "commit", id], { cwd: repo });
  const pin = createHmac("sha256", key).update(id).update(data).update("\0finch").digest("hex");
  const script = join(repo, ".git/pre-push.ts");
  const source = readFileSync(SCRIPT, "utf8");
  writeFileSync(join(repo, ".git/reviewed-message"), key, { mode: 0o600 });
  cpSync(new URL("./files.ts", import.meta.url), join(repo, ".git/files.ts"));
  writeFileSync(script, source.replace(/(const PUBLIC_MESSAGE =\s*)"[\da-f]{64}"/, `$1"${pin}"`));
  git("update-ref", "refs/remotes/origin/main", id);
  return script;
}

const newBranch = (id: string) => `${REF} ${id} refs/heads/feature ${ZERO}\n`;

test("only the reviewed match on main may pass in a new branch's history", () => {
  const reviewed = commit("Note on Finch");
  const script = approval(reviewed);
  const tip = commit("Ordinary change");
  const input = newBranch(tip);
  expect(push(input).status).toBe(1); // The local file cannot authorize a new exception.
  expect(push(input, script).status).toBe(0);
  expect(push(`${REF} ${tip} ${REF} ${base}\n`, script).status).toBe(1);
  expect(push(`${REF} ${tip} refs/tags/release ${ZERO}\n`, script).status).toBe(1);
  expect(push(input.replace("feature", "finch"), script).status).toBe(1);
  const repeated = commit("Note on Finch");
  git("update-ref", "refs/remotes/origin/main", repeated);
  const result = push(newBranch(repeated), script);
  expect(result.stderr).toContain("blocked name");
  expect(result.stderr).not.toMatch(/finch/i);
});

test("a review requires the exact receipt and a known ancestor of origin/main", () => {
  const reviewed = commit("Note on Finch");
  const script = approval(reviewed);
  const input = newBranch(commit("Ordinary change"));
  git("update-ref", "refs/remotes/origin/main", base);
  expect(push(input, script).status).toBe(1);
  git("update-ref", "-d", "refs/remotes/origin/main");
  expect(push(input, script).status).toBe(1);
  git("update-ref", "refs/remotes/origin/main", reviewed);
  expect(push(input, script).status).toBe(0);
  const path = join(repo, ".git/reviewed-message");
  chmodSync(path, 0o644);
  expect(push(input, script).status).toBe(1);
  chmodSync(path, 0o600);
  writeFileSync(path, randomBytes(32));
  expect(push(input, script).status).toBe(1);
  rmSync(path);
  expect(push(input, script).status).toBe(1);
});

test.each(["header", "second occurrence", "second name", "path", "content", "credentials"])(
  "still checks %s in a reviewed commit",
  (surface) => {
    if (surface === "header") {
      git("config", "user.name", "Finch");
    }
    if (surface === "second name") {
      writeFileSync(join(repo, ".git/blocked-names"), "Finch\nNote\n");
    }
    writeFileSync(
      join(repo, surface === "path" ? "finch.txt" : "notes"),
      surface === "content" ? "Finch" : "Hello",
    );
    const id = commit(surface === "second occurrence" ? "Finch on Finch" : "Note on Finch");
    git("config", "user.name", "Dipper Test");
    const script = approval(id);
    if (surface === "credentials") {
      writeFileSync(join(repo, ".git/bin/gitleaks"), "#!/bin/sh\nexit 1\n");
    }
    const result = push(newBranch(commit("Ordinary change")), script);
    expect(result.stderr).toContain(surface === "credentials" ? "Gitleaks" : "blocked name");
    expect(result.stderr).not.toMatch(/finch/i);
  },
);

test("rejects a name in UTF-16 text in either byte order", () => {
  const contents = Buffer.from("VELVET FINCH", "utf16le");
  const file = join(repo, "notes");
  writeFileSync(file, contents);
  const little = commit("Little endian notes");
  writeFileSync(file, contents.swap16());
  const big = commit("Big endian notes");
  expect(push(`${REF} ${little} ${REF} ${base}\n`).stderr).toContain("blocked name");
  expect(push(`${REF} ${big} ${REF} ${little}\n`).stderr).toContain("blocked name");
});

test.each(["marked UTF-16", "unmarked UTF-16LE", "unmarked UTF-16BE"])(
  "sends %s text to the credential scanner",
  (encoding) => {
    writeFileSync(
      join(repo, ".git/bin/gitleaks"),
      '#!/bin/sh\nif [ "$1" = stdin ] && grep -q "synthetic credential"; then exit 1; fi\n',
    );
    const mark = encoding === "marked UTF-16" ? "\uFEFF" : "";
    const contents = Buffer.from(`${mark}synthetic credential`, "utf16le");
    writeFileSync(
      join(repo, "notes"),
      encoding === "unmarked UTF-16BE" ? contents.swap16() : contents,
    );
    const tip = commit("Add encoded notes");
    const result = push(`${REF} ${tip} ${REF} ${base}\n`);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Gitleaks blocked");
    expect(result.stderr).not.toContain("synthetic credential");
  },
);

test("rejects a tag pointing directly to a blob", () => {
  writeFileSync(join(repo, "notes"), "Ordinary text");
  const blob = git("hash-object", "-w", "notes");
  git("tag", "-a", "preview", "-m", "Preview", blob);
  const oid = git("rev-parse", "preview");
  expect(push(`refs/tags/preview ${oid} refs/tags/preview ${ZERO}\n`).stderr).toContain(
    "does not point to a commit",
  );
});

test("blocks the push if Git cannot generate the patch, even if Gitleaks exits zero", () => {
  writeFileSync(join(repo, "notes"), "Ordinary text");
  const tip = commit("Update notes");
  git("config", "diff.algorithm", "invalid");
  const result = push(`${REF} ${tip} ${REF} ${base}\n`);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Could not generate the Git patch");
  expect(result.stderr).not.toContain("diff.algorithm");
});

test("keeps a credential finding or scanner error out of push output", () => {
  writeFileSync(join(repo, ".git/bin/gitleaks"), "#!/bin/sh\necho sensitive-detail >&2\nexit 1\n");
  const tip = commit("Ordinary update");
  const result = push(`${REF} ${tip} ${REF} ${base}\n`);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Gitleaks");
  expect(result.stderr).not.toContain("sensitive-detail");
});
