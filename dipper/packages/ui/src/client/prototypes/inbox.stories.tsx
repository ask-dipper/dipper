// PROTOTYPE, throw away. Question: what does an inbox look like when routines, alerts, and other
// people's Dippers write to it, and every message is a conversation?
//
// - Round two refines Split. Three mixes to start from, and switches in the strip at the top for
//   each part: how messages are listed, where a request is answered, and how a message reads.
// - Two directions for the page: Split and Triage. Both share one made-up store, so an answer in
//   one person's inbox shows in the other's. Switch person in the strip at the top.
// - One story for each new thing a message can do: ask to run commands, ask which way to go, come
//   from someone else's Dipper, start a routine, and reach a group.
// - The other sides of it: the chat reading and sending, and the command Dipper gets, inbox.send.
//
// Nothing runs, and nothing is sent. Made-up Acme data (prototypes/inbox/data.ts).
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ReactNode } from "react";
import { useToast } from "../components/toast.tsx";
import {
  MESSAGES_PEOPLE,
  READS_INBOX,
  ScriptedChat,
  WATCHES_INBOX,
  type ChatScript,
} from "./inbox/chats.tsx";
import { CliPlayground } from "./inbox/cli.tsx";
import { CONVERSATIONS } from "./inbox/data.ts";
import { Frame } from "./inbox/frame.tsx";
import { SplitInbox, TriageInbox } from "./inbox/layouts.tsx";
import type { SplitLook } from "./inbox/look.ts";
import { RefinedSplit } from "./inbox/split.tsx";
import { LookSwitches } from "./inbox/switches.tsx";
import { PickedInbox } from "./inbox/picked.tsx";
import { useInbox, type Conversation, type PersonId } from "./inbox/model.ts";

interface InboxProps {
  readonly layout: "split" | "triage" | "picked";
  /** The second round of Split starts from this mix. The strip at the top switches each part. */
  readonly look?: SplitLook;
  /** Whose inbox it is. The strip at the top switches it. */
  readonly viewer: PersonId;
  /** The conversation open at first. */
  readonly open?: string;
  readonly conversations?: readonly Conversation[];
  /** A chat open over the inbox. */
  readonly chat?: ChatScript;
}

function InboxPrototype({
  layout,
  look: firstLook,
  viewer,
  open: first,
  conversations = CONVERSATIONS,
  chat,
}: InboxProps): ReactNode {
  const [me, setMe] = useState(viewer);
  const [look, setLook] = useState(firstLook);
  const [open, setOpen] = useState(first);
  const [asking, setAsking] = useState(chat !== undefined);
  const [toast, notify] = useToast();
  const inbox = useInbox(conversations, me);
  const Layout = layout === "split" ? SplitInbox : TriageInbox;
  const visit = (title: string): void => {
    notify(`Opens ${title}`);
  };
  return (
    <Frame
      inbox={inbox}
      controls={look === undefined ? null : <LookSwitches look={look} onChange={setLook} />}
      asking={asking}
      onAsk={() => {
        setAsking(!asking);
      }}
      onViewAs={(person) => {
        setMe(person);
        // The same conversation stays open when the other person is in it too.
        setOpen((id) =>
          conversations.some((each) => each.id === id && each.people.includes(person))
            ? id
            : undefined,
        );
      }}
    >
      {layout === "picked" ? (
        <PickedInbox
          inbox={inbox}
          open={open}
          onOpen={setOpen}
          onVisit={visit}
          onSay={notify}
        />
      ) : look === undefined ? (
        <Layout inbox={inbox} open={open} onOpen={setOpen} onVisit={visit} />
      ) : (
        <RefinedSplit inbox={inbox} open={open} onOpen={setOpen} onVisit={visit} look={look} />
      )}
      {asking ? (
        <ScriptedChat
          script={chat ?? READS_INBOX}
          onClose={() => {
            setAsking(false);
          }}
        />
      ) : null}
      {toast}
    </Frame>
  );
}

const meta = {
  title: "Prototypes/Inbox",
  component: InboxPrototype,
  parameters: { layout: "fullscreen" },
  args: { layout: "split", viewer: "maya" },
  argTypes: {
    layout: { control: "inline-radio", options: ["split", "triage", "picked"] },
    viewer: { control: "inline-radio", options: ["maya", "priya", "dev", "sam"] },
    look: { table: { disable: true } },
    conversations: { table: { disable: true } },
    chat: { table: { disable: true } },
  },
} satisfies Meta<typeof InboxPrototype>;
export default meta;

type Story = StoryObj<typeof meta>;

/**
 * Round three: the mix we picked (sections, docked answers, messages as a page), made easier to
 * read. A routine asks which line to follow.
 */
export const Picked: Story = { args: { layout: "picked", open: "returns" } };

/** Round three: commands to allow. Untick one to allow only the other. */
export const PickedApproval: Story = { args: { layout: "picked", open: "broken-apps" } };

/** Round three: a report with nothing to answer. */
export const PickedReport: Story = { args: { layout: "picked", open: "briefing" } };

/** Round three: people and their Dippers in one conversation. */
export const PickedGroup: Story = { args: { layout: "picked", open: "recap" } };

/** Round three: Priya's Dipper hands a problem to Dev, whose routine asks to fix it. */
export const PickedHandOff: Story = {
  args: { layout: "picked", viewer: "dev", open: "handoff" },
};

/**
 * Round two, mix 1: requests come first in the list, and the one that is open is answered above the
 * reply box, so it never scrolls away.
 */
export const SplitDocked: Story = {
  args: { look: { list: "sections", answer: "dock", reading: "bubbles" }, open: "broken-apps" },
};

/** Round two, mix 2: a short list, and each message as a page of text with its request at the end. */
export const SplitReader: Story = {
  args: { look: { list: "compact", answer: "message", reading: "page" }, open: "returns" },
};

/** Round two, mix 3: one list with filters, and a panel for the request and what is attached. */
export const SplitSidePanel: Story = {
  args: { look: { list: "filters", answer: "side", reading: "bubbles" }, open: "access" },
};

/** Round one, direction A: the list beside the open conversation, for working through a full inbox. */
export const Split: Story = {};

/** Round one, direction B: one column, with requests answered in place. A conversation opens in a panel. */
export const Triage: Story = { args: { layout: "triage" } };

/** A routine asks to publish two fixes. Untick one, or open a command to read what it sends. */
export const AsksToRunCommands: Story = { args: { open: "broken-apps" } };

/** A routine asks which line of investigation to follow. Picking one carries on from there. */
export const AsksWhereToLook: Story = { args: { open: "returns" } };

/** Priya's Dipper asks Maya for something only an admin can do. It would run as Maya. */
export const AskedByAnotherDipper: Story = { args: { open: "access" } };

/**
 * Priya's Dipper hands a data problem to Dev, and the message starts Dev's routine. Allow the
 * reload as Dev, then switch to Priya to see the answer arrive.
 */
export const HandOffStartsARoutine: Story = { args: { viewer: "dev", open: "handoff" } };

/** Four people and their Dippers in one conversation. Name Dipper in a message to ask it. */
export const GroupConversation: Story = { args: { open: "recap" } };

/** The same conversation as Sam, who can't open Margins. */
export const GroupSeenWithoutAccess: Story = { args: { viewer: "sam", open: "recap" } };

/** Nothing left. */
export const AllCaughtUp: Story = { args: { conversations: [], layout: "triage" } };

/** Dipper reads the person's inbox to answer. It can't answer a request there for them. */
export const DipperReadsTheInbox: Story = { args: { chat: READS_INBOX } };

/** Dipper messages two people for the person, who reads the message first. */
export const DipperMessagesPeople: Story = { args: { chat: MESSAGES_PEOPLE } };

/** A routine that starts on a message instead of a time. */
export const RoutineStartsOnAMessage: Story = { args: { viewer: "dev", chat: WATCHES_INBOX } };

/** The command itself. Edit the input, send it, and see what the other person gets. */
export const SendFromTheCli: Story = { render: () => <CliPlayground /> };
