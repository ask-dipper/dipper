// What Home's bell and the bird's greeting say.
import Type, { type Static } from "typebox";
import { AppId, Change } from "@dipper/contracts";

const Source = { app: AppId, title: Type.String() };
export const HomeAttention = Type.Object({
  total: Type.Integer({ minimum: 0 }),
  items: Type.Array(
    Type.Object({ ...Source, label: Type.String(), count: Type.Integer({ minimum: 1 }) }),
  ),
  unavailable: Type.Array(Type.Object(Source)),
});
export type HomeAttention = Static<typeof HomeAttention>;

export const HomeGreeting = Type.Object({
  biggest: Type.Optional(
    Type.Object({ metric: Type.String(), title: Type.String(), change: Change }),
  ),
  unavailable: Type.Integer({ minimum: 0 }),
});
export type HomeGreeting = Static<typeof HomeGreeting>;
