// Inbox with what a release added (concept/inbox.md), beside the other things it holds. Opening,
// Done and Undo work, in memory.
import { NEWS, pictureOf, type InboxItem } from "@dipper/core/browser";
import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ReactNode } from "react";
import { DESK_CHAT } from "../../../../stories/sample-desktop.ts";
import { sampleApi } from "../../../../stories/sample.ts";
import { PageChatProvider } from "../../page-chat.ts";
import { InboxPage } from "./inbox.tsx";
import type { Mailbox } from "./model.ts";

const ME = "maya@acme.com";
const HOUR_MS = 3_600_000;

type Offer = InboxItem["messages"][number]["offer"];
interface Sample extends Pick<InboxItem, "id" | "source" | "subject"> {
  readonly text: string;
  readonly hoursAgo: number;
  readonly offer?: Offer;
  readonly picture?: InboxItem["messages"][number]["picture"];
  readonly unread?: boolean;
}

function sample({
  id,
  source,
  subject,
  text,
  hoursAgo,
  offer,
  picture,
  unread = false,
}: Sample): InboxItem {
  const at = new Date(Date.now() - hoursAgo * HOUR_MS).toISOString();
  const message = {
    id,
    at,
    author: "Dipper",
    text,
    ...(offer && { offer }),
    ...(picture && { picture }),
  };
  return {
    ...{ id, source, subject, starter: ME, updatedAt: at, version: 1 },
    ...{ unread, done: false, needsAnswer: false, messages: [message] },
  };
}

const items = (): InboxItem[] => [
  sample({
    ...{ id: "template", source: "news", subject: "Start an app from a template" },
    text: "Pick one, such as a weekly review, and Dipper builds it on your data with you.",
    offer: { label: "See templates", page: "/new" },
    ...{ hoursAgo: 0.1, unread: true },
  }),
  sample({
    ...{ id: "routine", source: "news", subject: "Hand a routine to the workspace" },
    text: "It goes on if you leave, with only the access you give it. In the routine's chat, press the person icon to hand it over.",
    offer: { label: "Open Inbox", page: "/inbox" },
    ...{ hoursAgo: 0.1, unread: true },
  }),
  sample({
    ...{ id: "alert-low", source: "alert", subject: "Orders are low" },
    ...{ text: "Orders were 312 yesterday, below 400.", hoursAgo: 30 },
  }),
  sample({
    ...{ id: "gap", source: "gap", subject: "No metric for returns by reason." },
    text: "Someone asked chat a question that needs this, and Dipper found nothing for it in your data.\n\nAsked for 4 times by 3 people in the last 90 days.",
    offer: { label: "Work out how to add it", ask: "Read gap in my Inbox." },
    hoursAgo: 50,
  }),
  sample({
    ...{ id: "chart", source: "news", subject: "Bring a chart from any app onto Home" },
    text: "Its filters are yours to change. The app stays as it is.",
    offer: {
      label: "Add a chart",
      ask: "I'd like a chart from one of my apps on my Home. Ask me which one.",
      page: "/docs/home.html",
    },
    hoursAgo: 96,
  }),
];

/** All that's new now, as a person who can use every piece of it would have it. */
const everything = (): InboxItem[] =>
  NEWS.map((news, index) => {
    const { id, title, about, label, ask, page } = news;
    return sample({
      ...{ id, source: "news", subject: title, text: about, picture: pictureOf(news) },
      ...{
        offer: {
          label,
          ...(ask === undefined ? {} : { ask }),
          ...(page === undefined ? {} : { page }),
        },
        hoursAgo: index * 20,
      },
    });
  });

/** An Inbox that keeps what is marked until the story is drawn again. */
function mailbox(held: readonly InboxItem[]): Mailbox {
  const kept = new Map(held.map((item) => [item.id, item]));
  const get = (id: string): InboxItem => {
    const item = kept.get(id);
    if (item === undefined) {
      throw new Error(`The story has no item ${id}.`);
    }
    return item;
  };
  return sampleApi({
    inboxList: async () => {
      const all = [...kept.values()];
      return Promise.resolve({
        items: all.map(({ messages, ...row }) => ({ ...row, preview: messages[0]?.text ?? "" })),
        unread: all.filter(({ unread, done }) => unread && !done).length,
      });
    },
    inboxGet: async (id) => Promise.resolve(get(id)),
    inboxMark: async ({ id, done, unread }) => {
      const old = get(id);
      const item = { ...old, done: done ?? old.done, unread: unread ?? old.unread };
      kept.set(id, item);
      return Promise.resolve(item);
    },
  });
}

interface InboxProps {
  readonly first?: string | undefined;
  readonly held?: () => InboxItem[];
}

function Inbox({ first, held = items }: InboxProps): ReactNode {
  const [api] = useState(() => mailbox(held()));
  const [open, setOpen] = useState(first);
  return <InboxPage me={ME} api={api} open={open} onOpen={setOpen} />;
}

const withChat: Decorator = (Story) => (
  <PageChatProvider value={DESK_CHAT}>
    <Story />
  </PageChatProvider>
);

const meta = {
  title: "Pages/Inbox",
  component: Inbox,
  parameters: { layout: "fullscreen" },
  decorators: [withChat],
} satisfies Meta<typeof Inbox>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Every piece of news there is now, each with its picture. */
export const EveryPieceOfNews: Story = { args: { first: NEWS[0]?.id, held: everything } };

/** Old news whose picture is gone shows its words and button alone. */
export const News: Story = { args: { first: "template" } };

/** News whose button would only open Inbox has none here. */
export const NewsWithoutAButton: Story = { args: { first: "routine" } };

/** News whose button sends words to the chat. */
export const NewsThatAsksTheChat: Story = { args: { first: "chart" } };
