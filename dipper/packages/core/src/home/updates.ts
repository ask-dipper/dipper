// Plain-language release notes are reachable from What's new, never part of a greeting.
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

export const HomeNews = Type.Array(
  Type.Object({ release: Type.String(), title: Type.String(), lines: Type.Array(Type.String()) }),
);
export type HomeNews = Static<typeof HomeNews>;

export const NEWS: HomeNews = [
  {
    release: "Latest",
    title: "Make Home your own",
    lines: [
      "Drag a shortcut onto another to make a folder. Open an app here, or take it full screen.",
      "Use Add to bring a chart from an app onto Home. You can change its filters here without changing the app.",
      "Find unread replies in Conversations. Drag one out to keep it as a shortcut.",
    ],
  },
  {
    release: "0.11.0",
    title: "Write across a whole document",
    lines: [
      "Select and edit several paragraphs at once in Notebook.",
      "Editors can add a custom chart to a dashboard. Ask Dipper for the view you need.",
    ],
  },
  {
    release: "0.10.0",
    title: "Faster conversations",
    lines: ["Chats with large results open faster. You can preview large CSV attachments sooner."],
  },
];
