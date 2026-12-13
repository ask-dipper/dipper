// Chrome launches the host. Its native messaging pipes stay separate from Pi's own stdin
// and stdout. There is no localhost port or reusable browser token.
import { createReadStream, createWriteStream } from "node:fs";
import type { Readable } from "node:stream";
import type { Decider } from "@dipper/core";
import { runSupportPi } from "@dipper/agent";
import type { Target } from "./site.ts";
import { frames } from "./frames.ts";
import { macDialogs } from "./dialogs.ts";
import { supportSession } from "./window.ts";

const LIMIT = 1024 * 1024;
const invalid = () => new Error("Invalid native message.");

export function packet(value: object): Buffer {
  const json = Buffer.from(JSON.stringify(value));
  if (json.length > LIMIT) {
    throw invalid();
  }
  const header = Buffer.alloc(4);
  header.writeUInt32LE(json.length);
  return Buffer.concat([header, json]);
}

function parse(data: Buffer): unknown {
  try {
    const value: unknown = JSON.parse(data.toString("utf8"));
    return value;
  } catch {
    throw invalid();
  }
}

export async function messages(pipe: Readable, accept: (record: unknown) => void): Promise<void> {
  let data: Buffer = Buffer.alloc(0);
  for await (const chunk of pipe) {
    if (!Buffer.isBuffer(chunk)) {
      throw invalid();
    }
    data = Buffer.concat([data, chunk]);
    while (data.length >= 4) {
      const size = data.readUInt32LE(0);
      if (size === 0 || size > LIMIT) {
        throw invalid();
      }
      if (data.length < 4 + size) {
        break;
      }
      accept(parse(data.subarray(4, size + 4)));
      data = data.subarray(size + 4);
    }
  }
  if (data.length > 0) {
    throw invalid();
  }
}

export async function runNative(target: Target, model: string, discovery?: Decider): Promise<void> {
  const fromChrome = createReadStream("", { fd: 3 });
  const toChrome = createWriteStream("", { fd: 4 });
  const disconnected = (): void => {
    fromChrome.destroy();
  };
  toChrome.once("error", disconnected);
  const wire = frames();
  await runSupportPi(model, async (open) => {
    const session = await supportSession(
      target,
      open,
      macDialogs(target, model),
      (response) => {
        wire.send(response, (part) => {
          toChrome.write(packet(part));
        });
      },
      discovery,
    );
    try {
      await messages(fromChrome, (part) => {
        wire.read(part, session.receive);
      });
    } finally {
      await session.close();
    }
  });
}
