import Type, { type Static } from "typebox";
import { StoredLookups } from "../model/lookups.ts";

/** What a cube says of itself once changed. */
export const CubeDetails = Type.Object({
  name: Type.String({ description: "The cube's name in queries." }),
  file: Type.String({ description: "The cube file in the client repo that holds it." }),
  title: Type.Optional(
    Type.String({ minLength: 1, maxLength: 80, description: "The name people see." }),
  ),
  description: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 1000,
      description: "What one row of the cube is, in the brand's words.",
    }),
  ),
  icon: Type.Optional(Type.String()),
  date: Type.Optional(Type.String()),
  calendar: Type.Optional(
    Type.String({
      description:
        "Set when the change gave a date: that the cube now joins the calendar cube on it, or why Dipper wrote no join.",
    }),
  ),
  sources: Type.Optional(Type.Array(Type.String())),
  lookups: Type.Optional(StoredLookups),
});
export type CubeDetails = Static<typeof CubeDetails>;
