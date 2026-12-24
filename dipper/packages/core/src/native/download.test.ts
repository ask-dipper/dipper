// The attestations and the keys behind them are made up: sigstore-js's mock of Sigstore
// (@sigstore/mock 0.12.1) signed one for each builder. All cover the same two files, named for
// sources whose hash is all ones.
import { afterEach, beforeEach, expect, it } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { TrustedRoot } from "@sigstore/protobuf-specs";
import Type from "typebox";
import { Value } from "typebox/value";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { installPrebuilt, type Origin } from "./download.ts";
import { crate } from "./file.ts";
import { loads, OPERATIONS } from "./try-load.ts";

const { trustedRoot, attestations } = Value.Parse(
  Type.Object({
    trustedRoot: Type.Unknown(),
    attestations: Type.Record(Type.String(), Type.Unknown()),
  }),
  JSON.parse(readFileSync(resolve(import.meta.dirname, "fixtures/attestations.json"), "utf8")),
);
const OURS = "the native workflow on main";
const SOURCES = "1".repeat(64);
const LIBRARY = "a prebuilt library";

let folder = "";
let file = "";
let tried: string[] = [];
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "dipper-native-"));
  file = join(folder, `linux-x64-${SOURCES}.node`);
  tried = [];
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

async function* chunks(body: string) {
  await Promise.resolve();
  yield Buffer.from(body);
}
const answer = (body: string | undefined) => ({
  status: body === undefined ? 404 : 200,
  body: chunks(body ?? "Not Found"),
});

/** A release holding `library`, attested by `builder`, on a machine where every library loads. */
function release(library: string | undefined, builder = OURS, change: Partial<Origin> = {}) {
  const attestation = JSON.stringify(attestations[builder]);
  const from: Origin = {
    open: async (url) =>
      Promise.resolve(answer(url.endsWith(".sigstore.json") ? attestation : library)),
    trustedRoot: async () => Promise.resolve(TrustedRoot.fromJSON(trustedRoot)),
    loads: (path) => {
      tried.push(readFileSync(path, "utf8"));
      return true;
    },
    ...change,
  };
  return from;
}

/** Why an install failed. Nothing it saved may be left. */
async function refusal(from: Origin, sources = SOURCES, path = file): Promise<string> {
  const { message } = await rejectionOf(installPrebuilt(path, sources, from));
  expect(readdirSync(folder)).toEqual([]);
  return message;
}

it("installs the library the native workflow built from these sources", async () => {
  const urls: string[] = [];
  const from = release(LIBRARY);
  await installPrebuilt(file, SOURCES, {
    ...from,
    open: async (url, signal) => {
      urls.push(url);
      return from.open(url, signal);
    },
  });
  expect(readFileSync(file, "utf8")).toBe(LIBRARY);
  expect(tried).toEqual([LIBRARY]);
  expect(readdirSync(folder)).toEqual([basename(file)]);
  const base = "https://github.com/ask-dipper/dipper/releases/download/native";
  expect(urls).toEqual([`${base}/${SOURCES}.sigstore.json`, `${base}/${basename(file)}`]);
});

it.each(["another workflow", "another repo", "another branch", "another issuer"])(
  "never loads a library attested by %s",
  async (builder) => {
    expect(await refusal(release(LIBRARY, builder))).toContain(
      "refused (built by https://github.com/",
    );
    expect(tried).toEqual([]);
  },
);

it("never loads a library that was changed after it was attested", async () => {
  expect(await refusal(release("an altered library"))).toContain("names other files");
  // The library of another platform is attested too, but under its own name.
  expect(await refusal(release("another prebuilt library"))).toContain("names other files");
  expect(tried).toEqual([]);
});

it("never loads an older build offered under the name of newer sources", async () => {
  const newer = "2".repeat(64);
  const path = join(folder, `linux-x64-${newer}.node`);
  expect(await refusal(release(LIBRARY), newer, path)).toContain("names other files");
  expect(tried).toEqual([]);
});

const Signed = Type.Object({ dsseEnvelope: Type.Object({ payload: Type.String() }) });

it("never loads a library whose attestation was edited or can't be checked", async () => {
  const signed = Value.Parse(Signed, structuredClone(attestations[OURS]));
  const statement = Buffer.from(signed.dsseEnvelope.payload, "base64").toString("utf8");
  signed.dsseEnvelope.payload = Buffer.from(statement.replaceAll("1", "2")).toString("base64");
  const edited = async (url: string) =>
    Promise.resolve(answer(url.endsWith(".json") ? JSON.stringify(signed) : LIBRARY));
  expect(await refusal(release(LIBRARY, OURS, { open: edited }))).toContain("hash mismatch");
  const offline = async () => Promise.reject(new Error("Sigstore can't be reached."));
  expect(await refusal(release(LIBRARY, OURS, { trustedRoot: offline }))).toContain(
    "Sigstore can't be reached",
  );
  expect(tried).toEqual([]);
});

it("gives up on Sigstore when it never answers", async () => {
  const { promise } = Promise.withResolvers<never>();
  const silent = { trustedRoot: async () => promise, timeLimitMs: 20 };
  expect(await refusal(release(LIBRARY, OURS, silent))).toContain(
    "refused (Sigstore took too long to answer)",
  );
  expect(tried).toEqual([]);
});

it("refuses a page a proxy sends in place of the attestation, without asking Sigstore", async () => {
  let asked = false;
  const blocked = {
    open: async () => Promise.resolve(answer("<html>Blocked by your company</html>")),
    // If this were asked early, nobody would be waiting for its failure, which ends the command.
    trustedRoot: async () => {
      asked = true;
      await setTimeout(5);
      throw new Error("Sigstore can't be reached.");
    },
  };
  expect(await refusal(release(LIBRARY, OURS, blocked))).toContain("who built it was refused");
  expect(asked).toBeFalse();
});

it("gives up when the release holds no build of these sources", async () => {
  const missing = { open: async () => Promise.resolve(answer(undefined)) };
  expect(await refusal(release(LIBRARY, OURS, missing))).toBe(
    "GitHub has no build of these Rust sources.",
  );
  expect(await refusal(release(undefined))).toBe("GitHub has no build of these Rust sources.");
});

it("stops reading a file that is too large", async () => {
  let sent = 0;
  async function* endless() {
    for (;;) {
      await Promise.resolve();
      sent += 1;
      yield new Uint8Array(1024 * 1024);
    }
  }
  const large = { open: async () => Promise.resolve({ status: 200, body: endless() }) };
  expect(await refusal(release(LIBRARY, OURS, large))).toContain("larger than 16 MB");
  expect(sent).toBe(17);
});

it("gives up on a file that takes too long, even once it has begun", async () => {
  const slow = async (_url: string, signal: AbortSignal) => {
    async function* stalled() {
      yield Buffer.from("{");
      await setTimeout(60_000, undefined, { signal });
    }
    return Promise.resolve({ status: 200, body: stalled() });
  };
  expect(await refusal(release(LIBRARY, OURS, { open: slow, timeLimitMs: 20 }))).toBe(
    "GitHub took too long to answer.",
  );
});

it("removes a library that doesn't load on this machine", async () => {
  expect(await refusal(release(LIBRARY, OURS, { loads }))).toContain(
    "doesn't load on this machine",
  );
});

it("checks a library for every operation the Rust sources export", () => {
  const source = readFileSync(join(crate, "src/binding.rs"), "utf8");
  const exported = [...source.matchAll(/#\[napi\]\s+pub fn (\w+)/gu)].map(([, name = ""]) =>
    name.replaceAll(/_(\w)/gu, (_, letter: string) => letter.toUpperCase()),
  );
  expect(exported.toSorted()).toEqual(OPERATIONS);
});

it("tells a library that doesn't load from one that does", () => {
  const junk = join(folder, "junk.node");
  writeFileSync(junk, LIBRARY);
  expect(loads(junk)).toBeFalse();
  // A script stands in for the library, which a machine without Rust can't build.
  const script = join(folder, "library.cjs");
  const exports = OPERATIONS.map((name) => `exports.${name} = () => {};`);
  writeFileSync(script, exports.join("\n"));
  expect(loads(script)).toBeTrue();
  writeFileSync(script, exports.slice(1).join("\n"));
  expect(loads(script)).toBeFalse();
});
