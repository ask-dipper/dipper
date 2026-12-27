// A chat with coworkers in it: whose message is whose, who waits, who may answer, and inviting
// people. Made-up Acme data.
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { Coworker, Sharing } from "@dipper/core/browser";
import type { HistoryItem } from "@dipper/agent/browser";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { sampleChatController } from "../../../test/client/chat/sample-chat.ts";
import type { ChatController } from "./chat-controller.ts";
import { ChatPanel } from "./panel.tsx";
import { EMPTY_VIEW } from "./state.ts";
import type { ChatView } from "./view.ts";

const [MAYA, SAM, PRIYA] = ["maya@acme.com", "sam@acme.com", "priya@acme.com"] as const;

const AT = "2026-11-06T18:04:00.000Z";

const SHARING: Sharing = {
  you: MAYA,
  people: [
    { email: MAYA, name: "Maya Chen", owner: true },
    { email: SAM, name: "Sam Lee" },
    { email: PRIYA, name: "Priya Shah" },
  ],
  queue: [],
};

const HISTORY: HistoryItem[] = [
  { type: "person", text: "How did last week compare?", by: MAYA },
  { type: "agent", text: "Net revenue was **$41,200** last week, up 12% on the week before." },
  { type: "person", text: "@Dipper was that the hoodie launch?", by: SAM },
  { type: "agent", text: "Mostly. The Cozy Hoodie was **$9,800** of it." },
  { type: "person", text: "Which channels did it sell through?", by: PRIYA },
];

const TEAMS = ["Finance", "Marketing", "Operations"] as const;

const COWORKERS: readonly Coworker[] = [
  { email: MAYA, name: "Maya Chen", teams: ["Marketing"], you: true },
  ...Array.from({ length: 49 }, (_, index) => ({
    email: `person${String(index + 1)}@acme.com`,
    name: `Person ${String(index + 1)}`,
    teams: [TEAMS[index % TEAMS.length] ?? "Finance"],
  })),
];

function chatWith(view: Partial<ChatView>, more: Partial<ChatController> = {}): ChatController {
  return sampleChatController({
    current: "c1",
    sharingOn: true,
    people: async () => Promise.resolve(COWORKERS),
    view: { ...EMPTY_VIEW, conversation: "c1", history: HISTORY, sharing: SHARING, ...view },
    ...more,
  });
}

const meta = {
  title: "Chat/Shared",
  component: ChatPanel,
  parameters: { layout: "fullscreen" },
  args: { api: fakeChatApi(), chat: chatWith({}), onClose: () => undefined },
  decorators: [
    (Story) => (
      <div className="flex h-screen justify-end bg-background pt-14 [--chrome:3.5rem]">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ChatPanel>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Dipper answers Priya while three messages wait, one of them Maya's. */
export const PeopleWaiting: Story = {
  args: {
    chat: chatWith({
      running: true,
      sharing: {
        ...SHARING,
        answering: PRIYA,
        queue: [
          { message: "q1", at: AT, by: SAM, text: "And how many came back?", images: 1, files: [] },
          { message: "q2", at: AT, by: SAM, text: "By size, please.", images: 0, files: [] },
          { message: "q3", at: AT, by: PRIYA, text: "Any wholesale?", images: 0, files: [] },
          { message: "q4", at: AT, by: MAYA, text: "Chart it by day.", images: 0, files: [] },
        ],
      },
    }),
  },
};

/** Sam's message led to a change, so only Sam can allow it. */
export const SomeoneElsesChange: Story = {
  args: {
    chat: chatWith({
      questions: [
        {
          id: "w1",
          kind: "write",
          by: SAM,
          questions: [
            {
              header: "Allow",
              question: "Publish the metric Returned units?",
              effect: "Everyone at Acme can use it once it is published.",
              options: [
                { label: "Allow", description: "Publish it" },
                { label: "Don’t allow", description: "Leave it" },
              ],
              multiSelect: false,
            },
          ],
        },
      ],
    }),
  },
};

/** The owner's list of the people in the chat. */
export const Members: Story = {
  play: async ({ canvasElement }) => {
    // The panel first puts the caret in its ask box, which would close the list.
    await waitFor(async () => {
      await expect(document.activeElement?.getAttribute("role")).toBe("textbox");
    });
    await userEvent.click(
      await within(canvasElement).findByRole("button", { name: "3 people in this chat" }),
    );
  },
};

/** Inviting people to a chat that was never shared. */
export const Invite: Story = {
  args: { chat: chatWith({ sharing: undefined, history: HISTORY.slice(0, 2) }) },
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Share chat" }));
  },
};

export const OwnerLeftTheWorkspace: Story = {
  args: { chat: chatWith({ sharing: { ...SHARING, you: SAM, readOnly: true } }) },
};

export const Removed: Story = {
  args: { chat: chatWith({ history: [], sharing: undefined, closed: true }) },
};
