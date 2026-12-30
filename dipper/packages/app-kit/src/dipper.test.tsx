// The calls a card's code makes to Dipper, as messages to the page.
import { beforeEach, expect, it, spyOn } from "bun:test";
import { dipper } from "./dipper.ts";

type Told = Readonly<Record<string, unknown>>;
const told: Told[] = [];
beforeEach(() => {
  told.length = 0;
  spyOn(window.parent, "postMessage").mockImplementation((message: Told) => {
    told.push(message);
  });
});

const asked = (): Told | undefined => told.findLast(({ type }) => type === "dipper:request");
const hear = (answer: object, source: unknown = window.parent): void => {
  const data = { type: "dipper:response", id: asked()?.["id"], ...answer };
  const event = new MessageEvent("message", { data });
  Object.defineProperty(event, "source", { value: source });
  window.dispatchEvent(event);
};

it("asks the page, and resolves with its answer", async () => {
  const saved = dipper.tables.insert("notes", { text: "Call Ann" });
  expect(asked()).toMatchObject({
    method: "tables.insert",
    payload: { table: "notes", record: { text: "Call Ann" } },
  });
  // Only the page answers, never another frame.
  hear({ ok: false, error: "Not from the page" }, null);
  hear({ ok: true, result: { id: "n1" } });
  expect(await saved).toMatchObject({ id: "n1" });
});

it("rejects with what the page says when it refuses", async () => {
  const run = dipper.function("score").then(
    () => undefined,
    (error: unknown) => error,
  );
  hear({ ok: false, error: "Component ring doesn't have score in capabilities." });
  expect(await run).toMatchObject({
    message: "Component ring doesn't have score in capabilities.",
  });
});

it("holds a picture of the card until a read is drawn", async () => {
  const found = dipper.tables.find("notes", { channel: "Web" }, { limit: 5 });
  expect(asked()?.["payload"]).toEqual({ table: "notes", filter: { channel: "Web" }, limit: 5 });
  expect(told[0]).toMatchObject({ type: "dipper:drawn", drawn: false });
  hear({ ok: true, result: [] });
  expect(await found).toEqual([]);
  await Bun.sleep(80);
  expect(told.at(-1)).toMatchObject({ type: "dipper:drawn", drawn: true });
});
