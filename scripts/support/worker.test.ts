// Run the generated extension service worker in its own global, with only the
// Chrome APIs it needs. The browser stack test covers the two content scripts.
import { execFileSync } from "node:child_process";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import { test, expect } from "bun:test";

const origin = "https://acme.example.org";

function listener<T>() {
  let call: ((value: T) => void) | undefined;
  return {
    addListener: (fn: (value: T) => void) => {
      call = fn;
    },
    fire: (value: T) => call?.(value),
  };
}

function port(id = 7, site = origin, frameId = 0) {
  const sent: unknown[] = [];
  const state = { closed: false };
  return {
    onMessage: listener<unknown>(),
    onDisconnect: listener<undefined>(),
    sender: { origin: site, tab: { id }, frameId },
    postMessage: (value: unknown) => sent.push(value),
    disconnect: () => {
      state.closed = true;
    },
    state,
    sent,
  };
}

function extension(removal?: Promise<void>) {
  const native = port();
  const opened: string[] = [];
  const rules: object[] = [];
  const navigation: object[] = [];
  const missing = new Set<number>();
  let nextId = 7;
  const onConnect = listener<ReturnType<typeof port>>();
  const onRemoved = listener<number>();
  const onClicked = listener<undefined>();
  const chrome = {
    runtime: {
      onConnect,
      onInstalled: listener(),
      onMessage: listener(),
      connectNative: (name: string) => {
        opened.push(name);
        return native;
      },
    },
    action: { onClicked, setBadgeText: () => undefined, setTitle: () => undefined },
    tabs: {
      create: () => ({ id: nextId++ }),
      onRemoved,
      update: async (id: number, change: object) => {
        if (missing.has(id)) {
          throw new Error(`No tab with id: ${String(id)}.`);
        }
        navigation.push({ ...change, protected: rules.length });
        return Promise.resolve();
      },
    },
    declarativeNetRequest: {
      getSessionRules: () => rules,
      updateSessionRules: async ({ addRules = [] }: { addRules?: object[] }) => {
        if (addRules.length === 0) {
          await removal;
        }
        rules.splice(0, rules.length, ...addRules);
      },
    },
  };
  // The installer serializes functions using Node. Bun's coverage transform adds
  // references to counters that don't exist in Chrome's service worker global.
  const source = execFileSync(
    "node",
    [
      "--input-type=module",
      "--eval",
      'import { extensionFiles } from "./scripts/support/extension.ts";' +
        'process.stdout.write(extensionFiles(process.argv[1], "test.key", "dev.dipper.fixture")["worker.js"]);',
      origin,
    ],
    { encoding: "utf8" },
  );
  runInNewContext(source, { chrome, Error });
  return { native, opened, rules, navigation, missing, onConnect, onRemoved, onClicked };
}

test("a toolbar click reuses a live PI tab and safely replaces a missing one", async () => {
  const { native, navigation, missing, rules, onConnect, onClicked } = extension();
  onClicked.fire(undefined);
  await setImmediate();
  onConnect.fire(port(7));
  onClicked.fire(undefined);
  await setImmediate();
  expect(navigation.at(-1)).toEqual({ active: true, protected: 1 });
  expect(native.state.closed).toBe(false);

  // The browser lost the tab without delivering its removal event to the worker.
  missing.add(7);
  onClicked.fire(undefined);
  await setImmediate();
  expect(native.state.closed).toBe(true);
  expect(rules).toMatchObject([
    { action: { type: "block" }, condition: { tabIds: [8], urlFilter: `|${origin}/api/chat` } },
  ]);
  expect(navigation.at(-1)).toEqual({ url: `${origin}/#dipper-pi`, protected: 1 });
});

test("a late close cannot remove the replacement PI tab's hosted-chat block", async () => {
  const removal = Promise.withResolvers<undefined>();
  const { rules, missing, onRemoved, onClicked } = extension(removal.promise);
  onClicked.fire(undefined);
  await setImmediate();
  missing.add(7);
  onClicked.fire(undefined);
  onRemoved.fire(7);
  await setImmediate();
  removal.resolve(undefined);
  await setImmediate();
  expect(rules).toMatchObject([
    { action: { type: "block" }, condition: { tabIds: [8], urlFilter: `|${origin}/api/chat` } },
  ]);
});

test("blocks the hosted route before navigation, isolates one tab and keeps the block when Pi exits", async () => {
  const { native, opened, rules, navigation, onConnect, onRemoved, onClicked } = extension();
  onClicked.fire(undefined);
  await setImmediate();
  expect(navigation).toEqual([{ url: `${origin}/#dipper-pi`, protected: 1 }]);
  expect(rules).toMatchObject([
    { action: { type: "block" }, condition: { tabIds: [7], urlFilter: `|${origin}/api/chat` } },
  ]);
  for (const denied of [port(9), port(7, "https://other.example.org"), port(7, origin, 1)]) {
    onConnect.fire(denied);
    await setImmediate();
    expect(denied.state.closed).toBe(true);
  }
  expect(opened).toEqual([]);
  const page = port();
  onConnect.fire(page);
  page.onMessage.fire({ type: "page", id: "a" });
  await setImmediate();
  expect(opened).toEqual(["dev.dipper.fixture"]);
  expect(native.sent).toEqual([{ type: "connect" }, { type: "page", id: "a" }]);
  native.onDisconnect.fire(undefined);
  expect(page.state.closed).toBe(true);
  onRemoved.fire(9);
  await setImmediate();
  expect(rules).toHaveLength(1);
  onRemoved.fire(7);
  await setImmediate();
  expect(rules).toHaveLength(0);
});

test("carries large uploads and image replies across bounded native frames without exposing a partial message", async () => {
  const { native, onConnect, onClicked } = extension();
  onClicked.fire(undefined);
  await setImmediate();
  const page = port();
  onConnect.fire(page);
  await setImmediate();
  const value = { type: "page", data: { upload: "£🪿".repeat(230_000) } };
  page.onMessage.fire(value);
  await setImmediate();
  const frames = native.sent.slice(1);
  expect(frames.length).toBeGreaterThan(1);
  for (const frame of frames) {
    expect(Buffer.byteLength(JSON.stringify(frame))).toBeLessThanOrEqual(1024 * 1024);
    expect(page.sent).toEqual([]);
    native.onMessage.fire(frame);
  }
  expect(page.sent).toEqual([value]);
});
