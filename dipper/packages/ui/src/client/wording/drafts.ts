// What a draft's page says, at each level.
import { wording } from "@dipper/wording";

const CUBES =
  "This preview uses changes to {names} that aren’t published yet. Publish the ones this app needs before you publish the app.";
const CUBES_TECHNICAL =
  "Previewing cube drafts: {names}. Publish any changes this app needs before publishing the app.";

export const DRAFTS = wording({
  cubeDrafts: {
    vars: { names: "string" },
    critical: true,
    text: { plain: CUBES, data: CUBES, technical: CUBES_TECHNICAL, engineer: CUBES_TECHNICAL },
  },
});
