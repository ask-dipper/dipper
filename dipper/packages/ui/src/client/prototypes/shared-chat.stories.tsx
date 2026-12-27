// PROTOTYPE for issue 1169, never shipped: a chat shared with coworkers. The first three stories draw
// the same moment three ways, and the rest start at the moments worth arguing about. Every story can
// be used as any person from there.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { after, type Action } from "./shared-chat-model.ts";
import { inTeam, type PersonId } from "./shared-chat-people.ts";
import { SharedChat } from "./shared-chat.tsx";

const as = (person: PersonId): Action => ({ type: "view", as: person });
const send = (text: string): Action => ({ type: "send", text });
const DONE: Action = { type: "finish" };
const HOLD: Action = { type: "hold", on: true };

const INVITED: Action = { type: "invite", people: ["sam", "priya"] };

/** Sam was refused a margin breakdown, and Maya's turn runs while Sam and Priya wait. */
const BUSY: readonly Action[] = [
  INVITED,
  as("sam"),
  send("Break margin down by product"),
  DONE,
  HOLD,
  as("maya"),
  send("Break margin down by product"),
  as("sam"),
  send("Which channel grew most?"),
  as("priya"),
  send("Rename the Weekly sales app to Weekly trading"),
];

const meta = {
  title: "Prototypes/Shared chat",
  component: SharedChat,
  parameters: { layout: "fullscreen" },
  args: { direction: "quiet", start: after(...BUSY, as("maya")) },
  render: (args, { id }) => <SharedChat key={id} {...args} />,
} satisfies Meta<typeof SharedChat>;
export default meta;

type Story = StoryObj<typeof meta>;

/** The leading layout: today's chat with names, and waiting messages in the chat. */
export const LayoutQuiet: Story = {};

/** Your messages on the right, everyone else's on the left. */
export const LayoutSides: Story = { args: { direction: "sides" } };

/** Each turn headed by its sender and whose access it uses. */
export const LayoutTurns: Story = { args: { direction: "turns" } };

/** Maya's own chat, to share from the start. */
export const BeforeSharing: Story = { args: { start: after() } };

/** What Priya sees while her message waits behind two others. */
export const WaitingBehindOthers: Story = { args: { start: after(...BUSY) } };

/** Priya asked for a change, so Maya can't allow it even though she owns the chat. */
export const SomeoneElsesChange: Story = {
  args: {
    start: after(
      INVITED,
      as("priya"),
      send("Rename the Weekly sales app to Weekly trading"),
      DONE,
      as("maya"),
    ),
  },
};

/** An admin turned shared chats off while Sam had the chat open. */
export const AdminTurnedOff: Story = {
  args: { start: after(...BUSY, as("sam"), { type: "sharing", on: false }) },
};

/** Maya left the workspace: Sam can still read the chat. */
export const OwnerLeft: Story = {
  args: { start: after(INVITED, as("sam"), { type: "ownerLeaves" }) },
};

/** Eighteen people in one chat, and a line behind Maya's turn, seen by someone at the back of it. */
export const EighteenPeople: Story = {
  args: {
    start: after(
      {
        type: "invite",
        people: [...inTeam("Marketing"), ...inTeam("Finance").slice(0, 5), "sam.rivera"],
      },
      HOLD,
      send("Break margin down by product"),
      ...["sam", "sam.rivera", "nora", "diego", "priya"].flatMap((person) => [
        as(person),
        send("Which channel grew most?"),
      ]),
    ),
  },
};
