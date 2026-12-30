// What a custom component's frame may tell the page (packages/app-kit/src/frame.ts sends it). The
// code in the frame is untrusted, so anything that doesn't match is dropped, and an offer that
// doesn't takes the last one back.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { SandboxRequest } from "../../../custom-code/bridge.ts";
import { SandboxErrorEvent, SandboxKeyEvent } from "../../../browser/sandbox-events.ts";

/** The most rows "Export what's shown" holds. packages/app-kit/src/offer.ts has the same limits. */
const MOST_OFFERED = 10_000;

const strict = { additionalProperties: false } as const;
const Cell = Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()]);
const ColumnName = Type.String({ minLength: 1, maxLength: 200 });

export const Offer = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 120 }),
    columns: Type.Array(
      Type.Union([
        ColumnName,
        Type.Object(
          { name: ColumnName, title: Type.Optional(Type.String({ maxLength: 200 })) },
          strict,
        ),
      ]),
      { minItems: 1, maxItems: 200 },
    ),
    rows: Type.Array(Type.Record(Type.String(), Cell), { maxItems: MOST_OFFERED }),
  },
  strict,
);
export type Offer = Static<typeof Offer>;

const FrameMessage = Type.Union([
  SandboxErrorEvent,
  SandboxKeyEvent,
  Type.Object({ type: Type.Literal("dipper:hello") }),
  Type.Object({ type: Type.Literal("dipper:press"), held: Type.Boolean() }),
  Type.Object({ type: Type.Literal("dipper:escape") }),
  Type.Object({
    type: Type.Literal("dipper:drawn"),
    seq: Type.Integer(),
    drawn: Type.Boolean(),
  }),
  Type.Object({
    type: Type.Literal("dipper:set-input"),
    id: Type.Integer(),
    name: Type.String({ maxLength: 64 }),
    value: Type.Unknown(),
  }),
  Type.Object({ type: Type.Literal("dipper:offer"), offer: Type.Union([Offer, Type.Null()]) }),
  SandboxRequest,
]);
export type FrameMessage = Static<typeof FrameMessage>;

const AnyOffer = Type.Object({ type: Type.Literal("dipper:offer") });

/** What the frame said, or undefined for what isn't a message of its own. */
export function readMessage(data: unknown): FrameMessage | undefined {
  if (Value.Check(FrameMessage, data)) {
    return data;
  }
  return Value.Check(AnyOffer, data) ? { type: "dipper:offer", offer: null } : undefined;
}
