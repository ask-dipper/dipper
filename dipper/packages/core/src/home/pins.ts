// An app or hub icon is also a pin, even inside a folder.
import Type, { type Static } from "typebox";

/** An app or a hub a person pinned. */
export const PinnedApp = Type.Object({
  id: Type.String(),
  kind: Type.Optional(Type.Literal("hub", { description: "Set on a hub. An app has none." })),
  /** When the person pinned the app, as an ISO 8601 instant. */
  pinnedAt: Type.String(),
});
export type PinnedApp = Static<typeof PinnedApp>;

/** A hub's pin is kept under this in front of its id, which no app's id can hold. */
export const HUB_PIN = "hub:";

/** The pins on the person's desktop, or the starting desktop until their first edit. */
export interface PinStore {
  readonly list: (person: string) => Promise<PinnedApp[]>;
}
