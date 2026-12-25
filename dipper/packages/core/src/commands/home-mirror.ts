// home.mirror.refresh (concept/interface.md#home-mirror): reads Home's tiles into the mirror now,
// for an admin or a developer who doesn't want to wait for the schedule, as after a late load.
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { mayRun } from "../kernel/command.ts";
import { refreshHomeMirror } from "../home/mirror/refresh.ts";
import { needsWebServer } from "../kept.ts";
import { NOTHING } from "../strict.ts";

/** Who refreshes the Home mirror by hand: developers, and admins whatever their role. */
const REFRESHERS = { role: "developer", orAdmin: true } as const;

/** Whether the person may refresh the Home mirror, which Home asks to show its button. */
export const mayRefreshHome = (context: Pick<Context, "person">): boolean =>
  mayRun(context.person, REFRESHERS);

export const homeMirrorRefresh = defineCommand({
  name: "home.mirror.refresh",
  description:
    "Refreshes the team's starting numbers and the numbers on personal desktops over their saved dates. The mirror keeps those readings for Home. Charts and app widgets still read live data. An admin or developer can run this after a late load or when someone asks for fresh numbers. Otherwise it runs on the home.refresh schedule in dipper.config.yaml. Returns how many tiles it read and how many Cube couldn't answer.",
  input: NOTHING,
  output: Type.Object({
    tiles: Type.Integer({ description: "The tiles read and kept." }),
    failed: Type.Integer({
      description: "The tiles Cube couldn't answer, which stay as they were.",
    }),
  }),
  effects: "write",
  ...REFRESHERS,
  // The mirror belongs to the web app's Home, like the rest of home.*, so Claude and ChatGPT
  // don't refresh it. Dipper's own agent does when an admin or a developer asks.
  mcp: "developer",
  run: async (_input, context) => {
    if (context.homeMirror === undefined) {
      throw needsWebServer(
        context,
        "Refreshing Home's numbers",
        "This web server keeps no copy of Home's numbers, so Home already reads them live. It has no data folder, or another web server is using it.",
      );
    }
    return { result: await refreshHomeMirror({ ...context, homeMirror: context.homeMirror }) };
  },
});
