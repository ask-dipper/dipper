// Who a term or an event is for and when it is included, for the question about changing or removing
// it (concept/business-context.md). A field the call leaves out keeps what is there, so this reads
// the result and not the call. The person is always asked about one that every chat includes.
import { fieldsOf, runCommand, type Context } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import type { WritePreview } from "../runtime.ts";
import { Delivery, deliveryLines, isLimited } from "./note-delivery.ts";

type Kind = "term" | "event";
type Told = Pick<WritePreview, "summary" | "asks">;

const Delivered = Type.Object(Delivery);
const Placed = Type.Object({ replaces: Type.Union([Delivered, Type.Null()]) });
const Listed = Type.Array(Type.Object({ ...Delivery, id: Type.String() }));

const UNCHECKED: Told = {
  summary: "Dipper couldn’t check who can read this or when it is included.",
  asks: true,
};

/** Nothing is said of one that is, and stays, open to everyone and found by search. */
export async function publishedFor(as: Context, kind: Kind, input: unknown): Promise<Told> {
  const reply = await runCommand(`${kind}.preview`, input, as);
  const next = fieldsOf(reply.ok ? reply.result : {}).get(kind);
  if (!reply.ok || !Value.Check(Placed, reply.result) || !Value.Check(Delivered, next)) {
    return UNCHECKED;
  }
  const before = reply.result.replaces ?? undefined;
  const both = before === undefined ? [next] : [next, before];
  return {
    summary: both.some(isLimited) ? `${deliveryLines(next, before).join("\n")}\n` : undefined,
    ...(both.some(({ activation }) => activation === "always") && { asks: true }),
  };
}

export async function removedFor(as: Context, kind: Kind, input: unknown): Promise<Told> {
  const reply = await runCommand(`${kind}.list`, {}, as);
  const id = fieldsOf(input).get("id");
  const found =
    reply.ok && Value.Check(Listed, reply.result)
      ? reply.result.find((each) => each.id === id)
      : undefined;
  if (found === undefined) {
    return UNCHECKED;
  }
  return {
    summary: isLimited(found) ? `${deliveryLines(found).join("\n")}\n` : undefined,
    ...(found.activation === "always" && { asks: true }),
  };
}
