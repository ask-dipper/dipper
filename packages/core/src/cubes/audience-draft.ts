// The draft of who sees a whole cube (concept/metrics.md#changing-who-sees-a-cube), as its
// commands take it and as it is stored.
import Type, { type Static } from "typebox";
import { MODEL_NAME } from "../metrics/names.ts";

/** Who should see a cube: its name, and every group that will. */
export const AudienceDraft = Type.Object({
  cube: Type.String({
    pattern: MODEL_NAME,
    description: "The cube's name in queries, such as orders.",
  }),
  groups: Type.Array(Type.String({ pattern: MODEL_NAME }), {
    minItems: 1,
    maxItems: 30,
    description:
      "Every group that sees the cube once this is published, in full: they replace the groups it has. everyone is every person. A group that stays keeps the metrics and dimensions it sees now. A new group sees what every group sees now.",
  }),
});
export type AudienceDraft = Static<typeof AudienceDraft>;

/** The stored draft: its definition, kept by the cube's name, and who last changed it and when. */
export const AudienceDraftBody = Type.Object({
  name: Type.String({ description: "The cube's name, which the draft is kept by." }),
  definition: AudienceDraft,
  by: Type.String({ description: "The email of whoever last changed the draft." }),
  at: Type.String({ description: "When they did, as an ISO time." }),
});
export type AudienceDraftBody = Static<typeof AudienceDraftBody>;
