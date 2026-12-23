// Git supplies one proposed ref update per line on stdin. Never print a ref or scanner output:
// even the path or commit message of a finding may contain a private name.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gitBytes, gitCheck } from "./files.ts";

const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const ZERO = /^0+$/;
const LIST = "blocked-names";

class PushError extends Error {}

function readNames(): string[] {
  const commonDir = gitBytes(["rev-parse", "--path-format=absolute", "--git-common-dir"])
    .toString()
    .replace(/\n$/, "");
  let list: string;
  try {
    list = readFileSync(join(commonDir, LIST), "utf8");
  } catch {
    throw new PushError(
      `Install the private ${LIST} file in the Git common directory before pushing.`,
    );
  }
  const names = list
    .split("\n")
    .map((line) => line.trim().toLowerCase())
    .filter(Boolean);
  if (names.length === 0) {
    throw new PushError(`The private ${LIST} file is empty.`);
  }
  return names;
}

function rejectName(data: string, names: string[]): void {
  const lower = data.toLowerCase();
  if (names.some((name) => lower.includes(name))) {
    throw new PushError(
      "Found a blocked name in the proposed push. Check the outgoing files, paths, commit metadata and refs locally.",
    );
  }
}

function scanEncodedBlob(data: Buffer, names: string[]): void {
  const mark = data.length < 2 ? 0 : data.readUInt16BE(0);
  const encodings = mark === 0xfffe ? ["utf-16le"] : mark === 0xfeff ? ["utf-16be"] : [];
  if (encodings.length === 0 && data.includes(0)) {
    encodings.push("utf-16le", "utf-16be");
  }
  for (const encoding of encodings) {
    const text = new TextDecoder(encoding).decode(data);
    rejectName(text, names);
    // Git can treat UTF-16 as binary. Scan decoded text directly if a BOM or ASCII run suggests text.
    if (mark === 0xfffe || mark === 0xfeff || /[ -~]{8}/.test(text)) {
      scanGitleaks(["stdin"], text);
    }
  }
}

function scanBatch(ids: string[], names: string[]): void {
  const batch = gitBytes(["cat-file", "--batch"], `${ids.join("\n")}\n`);
  let start = 0;
  for (const id of ids) {
    const newline = batch.indexOf(10, start);
    const [oid, kind, size] = batch.toString("ascii", start, newline).split(" ");
    if (oid !== id || size === undefined || !/^\d+$/.test(size)) {
      throw new PushError("Could not read an outgoing Git object.");
    }
    const end = newline + 1 + Number(size);
    if (batch[end] !== 10) {
      throw new PushError("Could not read an outgoing Git object.");
    }
    const data = batch.subarray(newline + 1, end);
    rejectName(data.toString("utf8"), names);
    if (kind === "blob") {
      scanEncodedBlob(data, names);
    }
    start = end + 1;
  }
}

function scanGitleaks(args: string[], input?: string): void {
  const scan = spawnSync("gitleaks", [...args, "--redact=100", "--no-banner"], {
    input,
    timeout: 120_000,
    stdio: [input === undefined ? "ignore" : "pipe", "ignore", "ignore"],
  });
  if (scan.error && "code" in scan.error && scan.error.code === "ENOENT") {
    throw new PushError("Gitleaks is not installed. Install it before pushing.");
  }
  if (scan.status !== 0) {
    throw new PushError(
      "Gitleaks blocked the push or could not finish. Run the secret check locally for details.",
    );
  }
}

function scanGitHistory(range: string): void {
  const logOptions = ["--full-history", "-m", "--no-ext-diff", "--no-textconv", range];
  // Gitleaks can report success when its git log subprocess fails. Check the same Git command first.
  try {
    gitCheck(["log", "-p", "-U0", ...logOptions]);
  } catch {
    throw new PushError("Could not generate the Git patch for the credential scan.");
  }
  scanGitleaks(["git", `--log-opts=${logOptions.join(" ")}`, "."]);
}

function parseUpdate(line: string): { dest: string; range: string; tip: string }[] {
  const [, tip = "", dest = "", old = "", extra] = line.split(" ");
  if (extra !== undefined || dest === "" || !OBJECT_ID.test(tip) || !OBJECT_ID.test(old)) {
    throw new PushError("Could not read a proposed Git ref update.");
  }
  return ZERO.test(tip) ? [] : [{ dest, range: ZERO.test(old) ? tip : `${old}..${tip}`, tip }];
}

/** Checks a push as described by Git's pre-push input, in the current checkout. */
export function checkPush(input: string): void {
  const outgoing = input.split("\n").filter(Boolean).flatMap(parseUpdate);
  if (outgoing.length === 0) {
    return;
  }
  const names = readNames();
  if (gitBytes(["rev-parse", "--is-shallow-repository"]).toString().trim() !== "false") {
    throw new PushError("The clone has incomplete history. Fetch the full history before pushing.");
  }
  for (const { dest, range, tip } of outgoing) {
    rejectName(dest, names);
    if (
      gitBytes(["cat-file", "-t", `${tip}^{}`])
        .toString()
        .trim() !== "commit"
    ) {
      throw new PushError("A pushed ref does not point to a commit. Tag a commit instead.");
    }
    const objects = gitBytes(["rev-list", "--objects", "--no-object-names", range])
      .toString()
      .trim();
    const ids = objects === "" ? [] : objects.split("\n");
    for (let index = 0; index < ids.length; index += 32) {
      scanBatch(ids.slice(index, index + 32), names);
    }
    scanGitHistory(range);
  }
}

if (import.meta.main) {
  try {
    checkPush(readFileSync(0, "utf8"));
  } catch (error) {
    const reason =
      error instanceof PushError
        ? error.message
        : "Could not inspect Git history. Fetch the destination and retry.";
    process.stderr.write(`pre-push: ${reason}\n`);
    process.exitCode = 1;
  }
}
