import assert from "node:assert/strict";
import { test } from "node:test";
import { ANA, DAY, FAY, orderFor, submit, world, type World } from "../business/reorder/world.ts";
import { csv, type Supplier } from "../connectors/supplier/supplier.ts";
import { folder } from "../kernel/db.ts";
import { answer, draft, happened, publish, questions, retry, settle, start, step, stop } from "../kernel/kernel.ts";
import { runOf, savePerson, thing } from "../kernel/store.ts";
import type { Caller } from "../kernel/types.ts";
import type { Rules } from "../layers/rules.ts";
import { read, stepOf } from "./kit.ts";

const HOODIE = "HOODIE-BLUE";
const watch = async (k: World): Promise<void> => {
  await start(k, ANA, { task: "workflow.run", input: { name: "watch-stock", input: { at: k.now().toISOString() } } });
  await settle(k);
};
const change = async (k: World, order: string, after: number, quantity: number, caller = ANA): Promise<string> => {
  const id = await start(k, caller, { task: "order.change", input: { order, after, quantity, note: "" } });
  await settle(k);
  return id;
};
const yes = async (k: World, who: Caller = FAY, then = true): Promise<void> => {
  const [run] = await questions(k, who.person);
  await answer(k, who, run?.id ?? "", { yes: true, seen: run?.question?.seen ?? "" });
  if (then) await settle(k);
};
/** A drafted hoodie order, sent off and waiting for someone's yes. */
async function waiting(options: Parameters<typeof world>[1] = {}): Promise<World & { order: string; id: string }> {
  const k = await world(folder(), options);
  await watch(k);
  const { name } = await orderFor(k, HOODIE);
  const id = await submit(k, ANA, name, 1);
  await settle(k);
  return Object.assign(k, { order: name, id });
}
const setRules = async (k: World, rules: Rules, caller = FAY): Promise<void> => {
  await start(k, caller, { task: "rules.save", input: { task: "order.send", rules } });
  await settle(k);
};
const sendState = async (k: World): Promise<string> => {
  const { state, error } = await stepOf(k, "send");
  return `${state} ${error ?? ""}`;
};

test("the whole loop: noticed, changed by one, agreed by another, sent once, checked weeks later", async () => {
  const k = await world(folder());
  await watch(k);
  const { name } = await orderFor(k, HOODIE);
  await change(k, name, 1, 350);
  const id = await submit(k, ANA, name, 2);
  await settle(k);
  assert.deepEqual([(await questions(k, "ana")).length, (await questions(k, "lee")).length, (await questions(k, "fay")).length], [0, 0, 1]);
  await yes(k);
  assert.equal(k.shop.sent.length, 1);
  assert.match(k.shop.sent[0]?.csv ?? "", /HOODIE-BLUE,350,29/);
  assert.equal((await thing(k.db, "order", name))?.version, 2);
  k.pass(34 * DAY);
  await settle(k);
  assert.equal((await read(k, id)).state, "waiting");
  k.pass(DAY);
  await settle(k);
  assert.equal((await read(k, id)).state, "done");
  const outcome = (await thing(k.db, "outcome", name))?.body as { expected: number; sold: number };
  assert.deepEqual([outcome.expected, outcome.sold], [350, 21 * 10 + 14 * 13 - 2]); // The last two found the shelf empty.
  assert.match(k.mail.at(-1)?.title ?? "", /we ran out first/);
  assert.match(k.mail.at(-1)?.body ?? "", /we ordered 350/);
  const sent = await stepOf(k, "send");
  assert.deepEqual([sent.person, sent.agreed, sent.facts?.["cost"]], ["ana", "fay", 10_150]);
});

test("nobody approves their own order, even with every right", async () => {
  const k = await waiting();
  await savePerson(k.db, { id: "ana", name: "Ana", can: ["*"] });
  assert.equal((await questions(k, "ana")).length, 0);
  const [run] = await questions(k, "fay");
  const reply = { yes: true, seen: run?.question?.seen ?? "" };
  await assert.rejects(answer(k, ANA, run?.id ?? "", reply), /no question here/);
  await assert.rejects(answer(k, { person: "fay", via: "agent" }, run?.id ?? "", reply), /Only a person/);
  await assert.rejects(answer(k, { person: "lee", via: "person" }, run?.id ?? "", reply), /no question here/);
  assert.equal(k.shop.sent.length, 0);
});

test("small orders go by themselves until they add up", async () => {
  const lines = Array.from({ length: 6 }, (_, index) => ({
    sku: `S${String(index)}`, title: `Small ${String(index)}`, on_hand: 10, daily: () => 1, supplier: "Wooly", price: 25, lead_days: 14, pack: 10,
  }));
  const k = await world(folder(), { lines });
  await watch(k);
  for (const { sku } of lines) await submit(k, ANA, (await orderFor(k, sku)).name, 1);
  await settle(k);
  assert.equal(k.shop.sent.length, 4); // Four at $1,250 make $5,000. The other two would go over.
  assert.equal((await questions(k, "fay")).length, 2);
  k.pass(8 * DAY); // Those two ran out of time, and the week is over.
  await settle(k);
  assert.equal(k.mail.filter(({ body }) => body.includes("Nobody answered")).length, 2);
  const late = await orderFor(k, "S5");
  await change(k, late.name, late.version, late.body.quantity);
  await submit(k, ANA, late.name, late.version + 1);
  await settle(k);
  assert.equal(k.shop.sent.length, 5);
});

test("a yes is for what was shown: changing the order after it voids it", async () => {
  const k = await waiting();
  await change(k, k.order, 1, 1000);
  await yes(k);
  assert.match(await sendState(k), /failed .*changed after/);
  assert.equal(k.shop.sent.length, 0);
});

for (const [what, alter, words] of [
  ["the price", (k: World) => { Object.assign(k.shop.lines[0] ?? {}, { price: 31 }); }, /\$29\.00 to \$31\.00/],
  ["the supplier", (k: World) => { Object.assign(k.shop.lines[0] ?? {}, { supplier: "Other" }); }, /now comes from Other/],
  ["the need", (k: World) => { Object.assign(k.shop.lines[0] ?? {}, { on_hand: 5000 }); }, /isn't needed as much/],
  ["whether it is sold", (k: World) => { k.shop.lines.shift(); }, /no longer sold/],
] as const) {
  test(`${what} is looked at again just before it is sent`, async () => {
    const k = await waiting();
    alter(k);
    await yes(k);
    assert.match(await sendState(k), words);
    assert.equal(k.shop.sent.length, 0);
    assert.match(k.mail.at(-1)?.body ?? "", words); // And Ana hears why.
  });
}

test("ordinary sales while it waits don't void a yes", async () => {
  const k = await waiting();
  k.pass(3 * DAY);
  await yes(k);
  assert.equal(k.shop.sent.length, 1);
});

test("the rules and the approver's role are looked at again after the yes", async () => {
  const k = await waiting();
  await yes(k, FAY, false);
  await savePerson(k.db, { id: "fay", name: "Fay", can: ["rules.write"] });
  await settle(k);
  assert.equal(k.shop.sent.length, 0);
  assert.equal((await stepOf(k, "send")).state, "waiting");
  await savePerson(k.db, { id: "fay", name: "Fay", can: ["finance", "orders.approve"] });
  await yes(k, FAY, false);
  const body: Rules = { rules: [{ when: [{ fact: "sku", is: HOODIE }], then: "never" }], otherwise: "go" };
  await publish(k, "rules", "order.send", await draft(k, "fay", { kind: "rules", name: "order.send", body }));
  await settle(k);
  assert.match(await sendState(k), /failed .*never allowed/);
  assert.equal(k.shop.sent.length, 0);
});

test("an agent can suggest looser rules but not loosen them", async () => {
  const k = await waiting();
  const open: Rules = { rules: [], otherwise: "go" };
  await setRules(k, open, { person: "fay", via: "agent" });
  const [, asked] = await questions(k, "fay");
  assert.match(asked?.question?.words ?? "", /Otherwise it goes ahead/);
  await assert.rejects(answer(k, { person: "fay", via: "agent" }, asked?.id ?? "", { yes: true, seen: asked?.question?.seen ?? "" }), /Only a person/);
  await assert.rejects(start(k, ANA, { task: "rules.save", input: { task: "order.send", rules: open } }), /needs rules.write/);
  assert.equal((await thing(k.db, "rules", "order.send"))?.version, 1);
});

test("the strictest rule wins, and a rule that can't be checked stops things", async () => {
  const cases: [Rules, RegExp][] = [
    [{ rules: [{ when: [{ fact: "cost", over: 1 }], then: "go" }, { when: [{ fact: "sku", is: HOODIE }], then: "never" }], otherwise: "go" }, /failed .*never allowed/],
    [{ rules: [{ when: [{ fact: "margin", max: 5 }], then: "go" }], otherwise: "go" }, /failed .*looks at margin/],
    [{ rules: [{ when: [{ fact: "cost", over: 1 }], then: { approve: ["finance"] } }, { when: [{ fact: "cost", over: 2 }], then: { approve: ["board"] } }], otherwise: "go" }, /waiting/],
    [{ rules: [{ when: [{ fact: "via", is: "agent" }], then: "never" }], otherwise: "go" }, /done/],
  ];
  for (const [rules, wanted] of cases) {
    const k = await world(folder());
    await watch(k);
    await setRules(k, rules);
    await yes(k);
    await submit(k, ANA, (await orderFor(k, HOODIE)).name, 1);
    await settle(k);
    assert.match(await sendState(k), wanted);
    assert.equal((await questions(k, "fay")).length, 0); // Fay isn't on the board, so both together is not her.
  }
});

/** A supplier whose line drops after the email may or may not have gone. */
const shaky = (sent: string[]): Supplier => async ({ name }) => { sent.push(name); if (sent.length === 1) throw new Error("The line dropped."); };

test("an order that may have gone is never sent again by itself, and nothing can go around that", async () => {
  const sent: string[] = [];
  const k = await waiting({ supplier: shaky(sent) });
  await yes(k);
  k.pass(DAY);
  await settle(k);
  assert.deepEqual([sent.length, (await stepOf(k, "send")).state], [1, "unknown"]);
  assert.match(k.mail.at(-1)?.body ?? "", /may or may not have happened/);
  // A new version of the same order would be a second one.
  await change(k, k.order, 1, 300);
  await submit(k, ANA, k.order, 2);
  await settle(k);
  await yes(k);
  assert.match(await sendState(k), /failed .*already done, or may have been/);
  assert.equal(sent.length, 1);
});

test("a person settles it: it did go, and the rest carries on", async () => {
  const sent: string[] = [];
  const k = await waiting({ supplier: shaky(sent) });
  await yes(k);
  const { id } = await stepOf(k, "send");
  const gone = { sent_at: k.now().toISOString() };
  await assert.rejects(happened(k, { person: "ana", via: "agent" }, id, gone), /Only a person/);
  await assert.rejects(happened(k, ANA, id, { nonsense: 1 }), /wrong shape/);
  await happened(k, ANA, id, gone);
  await settle(k);
  k.pass(35 * DAY);
  await settle(k);
  assert.deepEqual([sent.length, (await read(k, k.id)).state], [1, "done"]);
});

test("a person settles it: it didn't go, so it is asked and sent again", async () => {
  const sent: string[] = [];
  const k = await waiting({ supplier: shaky(sent) });
  await yes(k);
  await retry(k, ANA, (await stepOf(k, "send")).id);
  await settle(k);
  await yes(k);
  assert.equal(sent.length, 2);
  assert.equal((await stepOf(k, "sent")).state, "done");
});

test("stopping an order while it is being sent leaves it unsure, not undone", async () => {
  let release = (): void => undefined;
  const k = await waiting({ supplier: async () => new Promise<void>((go) => { release = go; }) });
  await yes(k, FAY, false);
  while ((await stepOf(k, "send")).state !== "running") {
    void step(k);
    await new Promise((go) => setTimeout(go, 50));
  }
  await stop(k, ANA, k.id);
  release();
  assert.equal((await stepOf(k, "send")).state, "unknown");
});

test("asking twice is one order, and one is not drafted again while another is open", async () => {
  const k = await waiting();
  await submit(k, ANA, k.order, 1);
  await settle(k);
  assert.equal((await questions(k, "fay")).length, 1);
  k.pass(DAY);
  await watch(k);
  assert.equal((await orderFor(k, HOODIE)).name, k.order);
  await yes(k);
  k.pass(5 * DAY);
  await watch(k); // It is on its way.
  assert.equal((await orderFor(k, HOODIE)).name, k.order);
});

test("deciding against one keeps it quiet for two weeks", async () => {
  const k = await world(folder());
  await watch(k);
  const { name } = await orderFor(k, HOODIE);
  await change(k, name, 1, 0);
  k.pass(13 * DAY);
  await watch(k);
  assert.equal((await orderFor(k, HOODIE)).name, name);
  k.pass(2 * DAY);
  await watch(k);
  assert.notEqual((await orderFor(k, HOODIE)).name, name);
});

test("two people changing one draft: the second is told, and Dipper's hand shows", async () => {
  const k = await world(folder());
  await watch(k);
  const { name } = await orderFor(k, HOODIE);
  await change(k, name, 1, 350, { person: "ana", via: "agent" });
  const late = await runOf(k.db, await change(k, name, 1, 250));
  assert.match(late?.error ?? "", /Dipper for ana changed .* since you looked/);
  assert.equal((await thing(k.db, "order", name, 2))?.by, "Dipper for ana");
});

test("a supplier's spreadsheet can't be made to run anything", () => {
  assert.equal(csv([{ sku: "=1+1", title: 'Big "blue", hoodie' }]), 'sku,title\n\'=1+1,"Big ""blue"", hoodie"');
});

test("an order that failed, was tried again and then got a no counts as never sent", async () => {
  const k = await waiting();
  const [line] = k.shop.lines;
  if (line) line.price = 31;
  await yes(k); // It fails on the price.
  await retry(k, ANA, (await stepOf(k, "send")).id);
  await settle(k);
  const [run] = await questions(k, "fay");
  await answer(k, FAY, run?.id ?? "", { yes: false, seen: run?.question?.seen ?? "" });
  await settle(k);
  await change(k, k.order, 1, 300);
  await submit(k, ANA, k.order, 2);
  await settle(k);
  await yes(k);
  assert.equal(k.shop.sent.length, 1);
});

test("no rule and no always can stop a change of rules from being asked", async () => {
  const k = await world(folder());
  const open: Rules = { rules: [], otherwise: "go" };
  const agent: Caller = { person: "fay", via: "agent" };
  const ask = async (task: string, rules: Rules): Promise<string> => {
    const id = await start(k, agent, { task: "rules.save", input: { task, rules }, origin: "routine:tidy" });
    await settle(k);
    return id;
  };
  await ask("rules.save", open);
  const [first] = await questions(k, "fay");
  if (first) await yes(k);
  assert.equal(await thing(k.db, "rules", "rules.save"), undefined);
  const strict = await ask("order.send", { rules: [], otherwise: "never" });
  await answer(k, FAY, strict, { yes: true, always: true, seen: (await runOf(k.db, strict))?.question?.seen ?? "" });
  await settle(k);
  await ask("order.send", open);
  assert.equal((await questions(k, "fay")).length, 1);
  assert.equal((await thing(k.db, "rules", "order.send"))?.version, 2);
});

test("two orders for one product at the same moment: one goes", async () => {
  const slow: string[] = [];
  const k = await waiting({ supplier: async ({ name }) => { slow.push(name); await new Promise((go) => setTimeout(go, 40)); } });
  const first = await thing(k.db, "order", k.order, 1);
  await draft(k, "ana", { kind: "order", name: "second", body: first?.body });
  await submit(k, ANA, "second", 1);
  await settle(k);
  await yes(k, FAY, false);
  await yes(k, FAY, false);
  for (let round = 0; round < 10; round += 1) { await Promise.all([step(k), step(k), step(k)]); k.pass(1000); }
  assert.equal(slow.length, 1);
  assert.match(k.mail.map(({ body }) => body).join("\n"), /already on its way/);
});
