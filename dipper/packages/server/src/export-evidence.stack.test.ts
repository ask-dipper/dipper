// What counts as evidence that a custom app works, on a hosted server. A file of its own, so CI can
// run it beside export-hosted.stack.test.ts.
import { memoryStores, runCommand, Screenshot } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { startHosted, type Hosted } from "../test/export-harness.ts";

describe("hosted mode (render tokens)", () => {
  let hosted: Hosted;
  beforeAll(async () => {
    hosted = await startHosted();
  }, 60_000);
  afterAll(async () => {
    await hosted.close();
  });

  it("distinguishes inspection and delayed field reads from a working button in a published app", async () => {
    const context = await hosted.context("maya@acme.com", { name: "chat" });
    const app = "lookup-lab";
    const source = `
import { useState } from "react";
import { dipper } from "@dipper/app-sdk";
export default function App() {
  const [label, show] = useState("Idle");
  const lookup = () => setTimeout(async () => {
    await dipper.query({ measures: ["orders.count"] });
    show("Found orders");
  }, 500);
  return <main>
    <label>Lookup<input onChange={lookup} /></label>
    <button>Go</button>
    <button onClick={() => {throw new Error("cannot open details")}}>Details</button>
    <p>{label}</p>
  </main>;
}`;
    const create = await runCommand(
      "app.create",
      {
        kind: "custom",
        app,
        title: "Lookup lab",
        files: { "src/App.tsx": source },
        capabilities: { queries: ["orders.count"] },
      },
      context,
    );
    expect(create).toMatchObject({ ok: true });
    expect(
      await runCommand("draft.publish", { kind: "app", name: app, version: 1 }, context),
    ).toMatchObject({
      ok: true,
    });
    const run = async (input: object) =>
      runCommand("app.custom.interact", { app, ...input }, context);
    const inspected = await run({});
    expect(
      inspected.ok &&
        Value.Check(
          Type.Object({
            packageHash: Type.String({ pattern: "^[a-f0-9]{64}$" }),
          }),
          inspected.result,
        ),
    ).toBe(true);
    expect(inspected).toMatchObject({
      ok: true,
      result: {
        draft: false,
        status: "observed",
        controls: ['textbox "Lookup"', 'button "Go"', 'button "Details"'],
      },
    });
    const steps = [
      { fill: "Lookup", value: "Summer" },
      { click: "Go", expect: { query: { measure: "orders.count" }, changed: true } },
    ];
    expect(await run({ steps })).toMatchObject({
      ok: true,
      result: {
        status: "failed",
        steps: [
          { reads: [{ method: "query", ok: true }], changed: true },
          { reads: [], changed: false },
        ],
      },
    });
    const error = await run({ steps: [{ click: "Details" }, { click: "Go" }] });
    expect(error).toMatchObject({
      ok: true,
      result: { status: "failed", steps: [{ target: "Details" }] },
    });
    expect(JSON.stringify(error)).toContain("cannot open details");
  }, 120_000);

  it("pictures a dialog that steps open, and takes none when a step fails", async () => {
    const context = await hosted.context("maya@acme.com", { name: "chat" });
    const app = "card-board";
    const source = `
import { useState } from "react";
export default function App() {
  const [open, setOpen] = useState(false);
  return <main>
    <button onClick={() => setOpen(true)}>Open card</button>
    {open ? <dialog open>Card details</dialog> : null}
  </main>;
}`;
    expect(
      await runCommand(
        "app.create",
        { kind: "custom", app, title: "Card board", files: { "src/App.tsx": source } },
        context,
      ),
    ).toMatchObject({ ok: true });
    const draw = async (input: object) => {
      const shot = await runCommand("view.screenshot", { app, draft: true, ...input }, context);
      return shot.ok ? Value.Parse(Screenshot, shot.result).base64 : shot.error.message;
    };
    const closed = await draw({});
    const opened = await draw({
      steps: [{ click: "Open card", expect: { text: "Card details" } }],
    });
    expect(opened).toStartWith("/9j/");
    expect(opened).not.toBe(closed);
    expect(await draw({ steps: [{ click: "Missing" }] })).toContain("Couldn't click “Missing”");
  }, 120_000);

  it("drags and saves on a draft, and keeps nothing for the next run", async () => {
    const { customState } = memoryStores(() => undefined);
    const context = { ...(await hosted.context("maya@acme.com", { name: "chat" })), customState };
    const app = "drag-board";
    const source = `
import { useEffect, useState } from "react";
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import { dipper } from "@dipper/sdk";
function Card({ id, name }) {
  const { setNodeRef, listeners, attributes } = useDraggable({ id });
  return <div ref={setNodeRef} {...listeners} {...attributes} style={{ padding: 8 }}>{name}</div>;
}
function Lane({ name, stage, cards, onNative }) {
  const { setNodeRef } = useDroppable({ id: stage });
  return <section ref={setNodeRef} aria-label={name} style={{ width: 250, height: 300 }}
    onDragOver={(event) => event.preventDefault()} onDrop={(event) => onNative(event.dataTransfer.getData("text/plain"), stage)}>
    <h2>{name}: {cards.length}</h2>
    {cards.map(({ id, data }) => data.name === "Native"
      ? <div key={id} draggable onDragStart={(event) => event.dataTransfer.setData("text/plain", id)}>{data.name}</div>
      : <Card key={id} id={id} name={data.name} />)}
  </section>;
}
export default function App() {
  const [cards, setCards] = useState([]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const load = async () => setCards(await dipper.tables.find("cards"));
  const add = async (name) => { await dipper.tables.insert("cards", { name, stage: "todo" }); await load(); };
  const move = async (id, stage) => { await dipper.tables.update("cards", id, { stage }); await load(); };
  useEffect(() => { void load(); }, []);
  return <DndContext sensors={sensors} onDragEnd={({ active, over }) => { if (over) void move(active.id, over.id); }}>
    <button onClick={() => void add("Pointer")}>Add pointer</button>
    <button onClick={() => void add("Native")}>Add native</button>
    <div style={{ display: "flex" }}>
      {[["To do", "todo"], ["Done", "done"]].map(([name, stage]) =>
        <Lane key={stage} name={name} stage={stage} onNative={move} cards={cards.filter(({ data }) => data.stage === stage)} />)}
    </div>
  </DndContext>;
}`;
    const schema = `name: cards
write: editors
columns:
  - { name: name, type: text, required: true }
  - { name: stage, type: text, required: true }
`;
    const steps = [
      { click: "Add pointer", expect: { text: "To do: 1" } },
      { click: "Add native", expect: { text: "To do: 2" } },
      { drag: "Pointer", to: "Done", expect: { text: "Done: 1" } },
      { drag: "Native", to: "Done", expect: { text: "Done: 2" } },
    ];
    const test = "tests/drag.interaction.json";
    expect(
      await runCommand(
        "app.create",
        {
          kind: "custom",
          app,
          title: "Drag board",
          files: {
            "src/App.tsx": source,
            "tables/cards.yaml": schema,
            [test]: JSON.stringify({ steps }),
          },
          capabilities: { tables: ["cards"] },
        },
        context,
      ),
    ).toMatchObject({ ok: true });
    // Twice: a run that kept its cards would start the next with two.
    expect(
      await runCommand("app.custom.interact", { app, draft: true, steps }, context),
    ).toMatchObject({ ok: true, result: { status: "passed" } });
    expect(await runCommand("app.custom.test", { app, version: 1 }, context)).toMatchObject({
      ok: true,
      result: { checks: [{ path: test, status: "passed" }] },
    });
    expect(
      await runCommand("app.table.find", { app, table: "cards", draft: true }, context),
    ).toMatchObject({ ok: true, result: { total: 0 } });
  }, 120_000);
});
