// What the Metrics page says, at each level.
import { wording } from "@dipper/wording";

const UNLISTED =
  "Leave it out of the Metrics page, search, the Home picker, and what Dipper finds by itself. Apps can still show it.";
const UNLISTED_TECHNICAL =
  "Hide by default from the Metrics page, search, Home picker, and agent discovery. Apps and queries can still read it.";

export const METRICS = wording({
  noMetrics: {
    text: {
      plain:
        "No metrics are shared with your groups yet. Once they are, what each one means shows up here.",
      data: "Your groups can’t query any metrics yet. Once they can, each one’s meaning shows up here.",
    },
  },
  unlisted: {
    critical: true,
    text: {
      plain: UNLISTED,
      data: UNLISTED_TECHNICAL,
      technical: UNLISTED_TECHNICAL,
      engineer: UNLISTED_TECHNICAL,
    },
  },
  // What the chat is asked for, which the person reads before they send it.
  askMetric: { text: { plain: "Add a new metric. Ask me what it should count." } },
  askCube: {
    text: {
      plain:
        "Add a new cube, so we can ask about more of our data. Ask me what data it is for and which groups should see it.",
      technical:
        "Add a new cube on a dbt mart. Ask me what data it is for and which groups should see it.",
    },
  },
});
