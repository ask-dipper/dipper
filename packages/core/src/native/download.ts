// Fetches the library that .github/workflows/native.yml built from these exact Rust sources. Only
// pnpm setup:native runs this, never an install or a running server.
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { getTrustedRoot } from "@sigstore/tuf";
import { checkAttestation, type TrustedRoot } from "./attestation.ts";
import { openFile, type Reply } from "./github-file.ts";
import { loads } from "./try-load.ts";

const RELEASE = "https://github.com/ask-dipper/dipper/releases/download/native";
const TIME_LIMIT_MS = 10_000;
const TRUST_LIMIT_MS = 5000;
const MAX_BYTES = 16 * 1024 * 1024;

/** What a download reaches outside this folder. */
export interface Origin {
  readonly open: (url: string, signal: AbortSignal) => Promise<Reply>;
  readonly trustedRoot: (cache: string) => Promise<TrustedRoot>;
  readonly loads: (file: string) => boolean;
  readonly timeLimitMs?: number;
}

const github: Origin = {
  open: openFile,
  // Sigstore's keys change over the years. This reads the current ones, checked against the ones
  // its package ships, and fails without a network rather than trust old keys.
  trustedRoot: async (cachePath) =>
    getTrustedRoot({ cachePath, forceInit: true, retry: { retries: 0 } }),
  loads,
};

async function body(url: string, signal: AbortSignal, from: Origin): Promise<Buffer> {
  const reply = await from.open(url, signal);
  if (reply.status === 404) {
    throw new Error("GitHub has no build of these Rust sources.");
  }
  if (reply.status !== 200) {
    throw new Error(`GitHub answered HTTP ${String(reply.status)}.`);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of reply.body) {
    if (!(chunk instanceof Uint8Array)) {
      throw new Error("GitHub's answer isn't a file.");
    }
    size += chunk.byteLength;
    if (size > MAX_BYTES) {
      throw new Error(`${basename(url)} is larger than 16 MB.`);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** The signal also ends a file that arrives too slowly. */
async function read(url: string, from: Origin): Promise<Buffer> {
  const signal = AbortSignal.timeout(from.timeLimitMs ?? TIME_LIMIT_MS);
  try {
    return await body(url, signal, from);
  } catch (error) {
    if (signal.aborted) {
      throw new Error("GitHub took too long to answer.", { cause: error });
    }
    throw error;
  }
}

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** Sigstore's client has a time limit too, but it starts only once a connection is open. */
async function trustedRootInTime(cache: string, from: Origin): Promise<TrustedRoot> {
  const answered = new AbortController();
  const { signal } = answered;
  const late = async () => {
    await setTimeout(from.timeLimitMs ?? TRUST_LIMIT_MS, undefined, { signal });
    throw new Error("Sigstore took too long to answer");
  };
  try {
    return await Promise.race([from.trustedRoot(cache), late()]);
  } finally {
    answered.abort();
  }
}

/** Nothing vouches for a library whose attestation can't be checked, so that refuses it too. */
async function check(
  attestation: Buffer,
  file: { readonly name: string; readonly sha256: string },
  trustedRoot: () => Promise<TrustedRoot>,
): Promise<void> {
  try {
    const parsed: unknown = JSON.parse(attestation.toString("utf8"));
    checkAttestation(parsed, file, await trustedRoot());
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`GitHub's proof of who built it was refused (${reason}).`, { cause: error });
  }
}

/**
 * Puts the prebuilt library for `sources`, the hash of the Rust sources, at `file`. Throws, and
 * leaves nothing behind, unless its attestation proves who built it and it loads here.
 */
export async function installPrebuilt(
  file: string,
  sources: string,
  from: Origin = github,
): Promise<void> {
  const name = basename(file);
  // The workflow uploads the attestation last, so finding it means the library is there too.
  const attestation = await read(`${RELEASE}/${sources}.sigstore.json`, from);
  const library = await read(`${RELEASE}/${name}`, from);
  const folder = dirname(file);
  const built = { name, sha256: sha256(library) };
  mkdirSync(folder, { recursive: true });
  await check(attestation, built, async () => trustedRootInTime(join(folder, "sigstore"), from));
  // Node picks its loader by the extension.
  const temporary = join(folder, `download-${randomUUID()}.node`);
  try {
    writeFileSync(temporary, library, { flag: "wx" });
    if (sha256(readFileSync(temporary)) !== built.sha256) {
      throw new Error(`${name} changed while it was saved.`);
    }
    if (!from.loads(temporary)) {
      throw new Error(`${name} doesn't load on this machine.`);
    }
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}
