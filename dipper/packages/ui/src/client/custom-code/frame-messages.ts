// What the frame of a custom app or component may tell the page (packages/app-kit/src/frame.ts
// sends it). The code in the frame is untrusted, so anything that doesn't match is dropped, and an offer that
// doesn't takes the last one back.
import { useEffect, useEffectEvent, type RefObject } from "react";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { SandboxRequest } from "./bridge.ts";
import { SandboxErrorEvent, SandboxKeyEvent } from "../browser/sandbox-events.ts";

/** The most rows "Export what's shown" holds. packages/app-kit/src/offer.ts has the same limits. */
const MOST_OFFERED = 10_000;

const strict = { additionalProperties: false } as const;
const Cell = Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()]);
const ColumnName = Type.String({ minLength: 1, maxLength: 200 });

const Offer = Type.Object(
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
type FrameMessage = Static<typeof FrameMessage>;

const AnyOffer = Type.Object({ type: Type.Literal("dipper:offer") });

/** What the frame said, or undefined for what isn't a message of its own. */
function readMessage(data: unknown): FrameMessage | undefined {
  if (Value.Check(FrameMessage, data)) {
    return data;
  }
  return Value.Check(AnyOffer, data) ? { type: "dipper:offer", offer: null } : undefined;
}

/** Hands on each message that comes from this frame and reads as one of its own. */
export function useFrameMessages(
  frame: RefObject<HTMLIFrameElement | null>,
  handle: (message: FrameMessage) => void,
): void {
  const onMessage = useEffectEvent(handle);
  useEffect(() => {
    const listen = (event: MessageEvent<unknown>): void => {
      const own = frame.current?.contentWindow;
      // A sandboxed frame without allow-same-origin always has the opaque "null" origin.
      if (own === undefined || own === null || event.source !== own || event.origin !== "null") {
        return;
      }
      const message = readMessage(event.data);
      if (message !== undefined) {
        onMessage(message);
      }
    };
    window.addEventListener("message", listen);
    return () => {
      window.removeEventListener("message", listen);
    };
  }, [frame]);
}
