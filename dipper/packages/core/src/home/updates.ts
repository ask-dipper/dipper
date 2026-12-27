// What Home's bell shows.
import Type, { type Static } from "typebox";
import { AppId } from "@dipper/contracts";

const Source = { app: AppId, title: Type.String() };
export const HomeAttention = Type.Object({
  total: Type.Integer({ minimum: 0 }),
  items: Type.Array(
    Type.Object({ ...Source, label: Type.String(), count: Type.Integer({ minimum: 1 }) }),
  ),
  unavailable: Type.Array(Type.Object(Source)),
});
export type HomeAttention = Static<typeof HomeAttention>;
