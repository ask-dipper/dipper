// What a draft of who sees a whole cube tells of its change (concept/metrics.md#changing-who-sees-a-cube),
// as schemas with no Node modules, so the Data page can parse draft.preview's result too.
import Type, { type Static } from "typebox";

const Groups = Type.Array(Type.String());

/** What a draft, its preview, and a publish tell of the change. */
export const AudienceChange = Type.Object({
  name: Type.String({ description: "The cube's name in queries." }),
  file: Type.String({ description: "The cube file in the client repo that holds it." }),
  groups: Type.Array(Type.String(), { description: "Every group that sees the cube after." }),
  gains: Type.Array(Type.String(), {
    description: "The groups that see nothing of the cube now and will see some of it.",
  }),
  loses: Type.Array(Type.String(), {
    description:
      "The groups that see the cube now and won't. everyone here means every person who is in none of the groups that stay.",
  }),
  policy: Type.String({ description: "The cube's access policy as the file will hold it." }),
  members: Type.Array(
    Type.Object({
      name: Type.String({ description: "A metric, dimension, or segment, such as orders.count." }),
      title: Type.String(),
      before: Groups,
      after: Groups,
    }),
    {
      description:
        "Each metric, dimension, and segment of the cube, with the groups that see it now and after, among the groups the cube names now or will.",
    },
  ),
  warnings: Type.Array(Type.String(), {
    description:
      "Who gains and who loses the cube, in words, and what a new group is still kept from. Tell the person before they publish.",
  }),
  uses: Type.Array(Type.String(), {
    description:
      "When a group loses the cube: the apps, hubs, skills, functions, settings files, other metrics, drafts, routines, and people's Home that use it, and show those people nothing from it after.",
  }),
});
export type AudienceChange = Static<typeof AudienceChange>;

/** What draft.preview returns: the change, with the version of the draft it is for. */
export const AudiencePreviewResult = Type.Object({
  ...AudienceChange.properties,
  version: Type.Integer({ description: "The version of the draft this is for." }),
});
export type AudiencePreviewResult = Static<typeof AudiencePreviewResult>;
