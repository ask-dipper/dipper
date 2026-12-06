// The fields a new metric's draft and a new segment's draft share (concept/metrics.md): where it
// goes, what it is called, and who sees it. Each is described in the words of the thing drafted.
import Type from "typebox";
import { MODEL_NAME } from "../model/names.ts";

/** A cube's, a metric's, or a segment's name in the model. */

type Noun = "metric" | "segment";

/** The cube it joins, its name in queries, and the title people see. */
function placeFields(noun: Noun) {
  return {
    cube: Type.String({
      pattern: MODEL_NAME,
      description: `The cube the ${noun} joins, such as orders. It must exist already.`,
    }),
    name: Type.Optional(
      Type.String({
        pattern: MODEL_NAME,
        maxLength: 60,
        description: `The ${noun}'s name in queries, such as big_orders for orders.big_orders. Left out, it is made from the title. It never changes once the ${noun} is published.`,
      }),
    ),
    title: Type.String({ minLength: 1, maxLength: 80, description: "The name people see." }),
  };
}

/** The other words people use for it, and the note only the agent reads. */
function wordFields(noun: Noun) {
  return {
    aliases: Type.Optional(
      Type.Array(Type.String({ minLength: 1 }), {
        description: "Other words people use for it.",
      }),
    ),
    agent_note: Type.Optional(
      Type.String({
        minLength: 1,
        description: `For the agent alone: when to use this ${noun} and not one close to it.`,
      }),
    ),
  };
}

/** The groups it is narrowed to. */
function audienceFields(noun: Noun) {
  return {
    groups: Type.Optional(
      Type.Array(Type.String({ minLength: 1 }), {
        minItems: 1,
        description: `Show the ${noun} to these groups only. Left out, every group that sees all the ${noun} is built from sees it. It can narrow who sees the ${noun}, never widen it.`,
      }),
    ),
  };
}

/** A stored draft around its definition: the name it is kept by, and who last changed it and when. */
function bodyFields(noun: Noun) {
  return {
    name: Type.String({
      description: `The ${noun}'s name in queries, such as orders.big_orders, which the draft is kept by.`,
    }),
    by: Type.String({ description: "The email of whoever last changed the draft." }),
    at: Type.String({ description: "When they did, as an ISO time." }),
  };
}

/** Every shared field, in the words of one kind of draft. */
const fieldsOf = (noun: Noun) => ({
  place: placeFields(noun),
  words: wordFields(noun),
  audience: audienceFields(noun),
  body: bodyFields(noun),
});

export const METRIC_FIELDS = fieldsOf("metric");
export const SEGMENT_FIELDS = fieldsOf("segment");
