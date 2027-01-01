// The frame's side of the messages with its page.
import { beforeAll, beforeEach, expect, it, spyOn } from "bun:test";
import { connect, frameHolds, latestProps, offerDownload, setInput } from "./frame.ts";
import type { HostProps } from "./types.ts";

const told: unknown[] = [];
beforeAll(() => {
  frameHolds("component");
  connect();
});
beforeEach(() => {
  told.length = 0;
  spyOn(window.parent, "postMessage").mockImplementation((message: unknown) => {
    told.push(message);
  });
});

const hear = (data: unknown): void => {
  const event = new MessageEvent("message", { data });
  Object.defineProperty(event, "source", { value: window.parent });
  window.dispatchEvent(event);
};
const held = (): HostProps => {
  const props = latestProps();
  if (props === undefined) {
    throw new Error("The frame has no props yet.");
  }
  return props;
};
const dataset = (rows: unknown[]) => ({ columns: [], rows });

it("keeps the same objects for what a message leaves out", () => {
  hear({
    type: "dipper:props",
    seq: 1,
    data: dataset([1]),
    datasets: { a: dataset([1]), b: dataset([1]) },
    inputs: { x: 1 },
  });
  const first = held();
  hear({ type: "dipper:props", seq: 2, inputs: { x: 2 }, datasets: { b: dataset([2]) } });
  const second = held();
  expect(second.seq).toBe(2);
  expect(second.inputs).toEqual({ x: 2 });
  expect(second.data).toBe(first.data);
  expect(second.datasets["a"]).toBe(first.datasets["a"]);
  expect(second.datasets["b"]).not.toBe(first.datasets["b"]);
  hear({ type: "dipper:props", seq: 3, loading: true });
  expect(held().datasets).toBe(second.datasets);
  hear({ type: "dipper:props", seq: 4, datasets: { b: undefined } });
  expect(Object.keys(held().datasets)).toEqual(["a"]);
});

it("rejects a refused change, and keeps the card when the code doesn't catch it", async () => {
  const refused = setInput("x", 1).then(
    () => undefined,
    (error: unknown) => error,
  );
  hear({ type: "dipper:answer", id: 1, error: "Input x is locked." });
  const reason = await refused;
  expect(reason).toMatchObject({ message: "Input x is locked." });
  told.length = 0;
  const unhandled = (why: unknown): void => {
    const event = new Event("unhandledrejection");
    Object.defineProperty(event, "reason", { value: why });
    window.dispatchEvent(event);
  };
  unhandled(reason);
  expect(told).toEqual([]);
  unhandled(new Error("x is undefined"));
  expect(told).toEqual([{ type: "dipper:error", message: "x is undefined" }]);
});

it("takes the last offer back when it refuses the next", () => {
  expect(() => {
    offerDownload({ name: "", columns: ["a"], rows: [] });
  }).toThrow("offerDownload: name must have");
  expect(told).toEqual([{ type: "dipper:offer", offer: null }]);
});
