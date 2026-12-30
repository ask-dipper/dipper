// What a draft's page says, at each level.
import { wording } from "@dipper/wording";

const CUBES =
  "This preview uses changes to {names} that aren’t published yet. Publish the ones this app needs before you publish the app.";
const CUBES_TECHNICAL =
  "Previewing cube drafts: {names}. Publish any changes this app needs before publishing the app.";

const NEEDED =
  "This app needs changes to {names} that aren’t published yet. Publishing the app publishes them with it, for everyone.";
const NEEDED_TECHNICAL =
  "This app needs these cube drafts: {names}. Publishing puts them and the app in one commit, for everyone.";

export const DRAFTS = wording({
  cubeDrafts: {
    vars: { names: "string" },
    critical: true,
    text: { plain: CUBES, data: CUBES, technical: CUBES_TECHNICAL, engineer: CUBES_TECHNICAL },
  },
  neededDrafts: {
    vars: { names: "string" },
    critical: true,
    text: {
      plain: NEEDED,
      data: NEEDED,
      technical: NEEDED_TECHNICAL,
      engineer: NEEDED_TECHNICAL,
    },
  },
});
