// The Skills page (/skills), drawn from made-up Acme skills through a fake API.
import type { SkillDetail, SkillSummary } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { failing, fakeApi, never } from "../../../../test/client/fake-api.ts";
import type { Session } from "../../api.ts";
import { PageChatProvider } from "../../page-chat.ts";
import { SkillsPage, type SkillsApi } from "./skills.tsx";

const ADMIN_SESSION: Session = {
  current: "maya@acme.com",
  name: "Maya",
  role: "editor",
  admin: true,
  groups: ["marketing"],
  fluency: "plain",
  admins: ["maya@acme.com"],
  people: [],
  methods: [],
  signedIn: true,
  picked: false,
};

const VIEWER_SESSION: Session = {
  current: "sam@acme.com",
  name: "Sam",
  role: "viewer",
  admin: false,
  groups: ["marketing"],
  fluency: "plain",
  admins: ["maya@acme.com"],
  people: [],
  methods: [],
  signedIn: true,
  picked: false,
};

const SKILLS: readonly SkillSummary[] = [
  {
    name: "weekly-review",
    kind: "client",
    title: "Weekly review",
    description:
      "Review last week's business against the week before and the same week last year, with the biggest movers.",
    audience: "Everyone in this workspace",
    canChange: true,
  },
  {
    name: "promotion-recap",
    kind: "client",
    title: "Promotion recap",
    description:
      "Recap a finished promotion against the same one last year and the four weeks before it.",
    audience: "marketing, finance",
    canChange: true,
    inputs: [
      { name: "promotion", prompt: "Which promotion, and what dates did it run?", required: true },
      { name: "prior_dates", prompt: "Dates it ran last year", required: false },
    ],
  },
  {
    name: "returns-check",
    kind: "client",
    title: "Returns check",
    description: "Check return rates by product and reason against the trailing 90 days.",
    audience: "Everyone in this workspace",
    canChange: true,
    output: [
      { name: "product", type: "string", about: "The product's title" },
      { name: "rate", type: "number", about: "The period's return rate as a fraction" },
    ],
  },
  {
    name: "channel-cac-pulse",
    kind: "client",
    title: "Channel CAC pulse",
    description: "Compare paid acquisition cost and 30-day payback by ad channel.",
    audience: "marketing",
    off: true,
    canChange: true,
  },
  {
    name: "monday-exec-brief",
    kind: "personal",
    title: "Monday exec brief",
    description: "Three-bullet summary of net revenue, gross margin, and repeat rate.",
    audience: "Only you",
    canChange: true,
  },
  {
    name: "vip-cohort-check",
    kind: "personal",
    title: "VIP cohort check",
    description:
      "Track 60-day repeat purchase velocity for customers whose first order topped $250.",
    audience: "Shared with Marketing",
    canChange: true,
  },
  {
    name: "investigate-a-change",
    kind: "built-in",
    title: "Investigate a change",
    description:
      "Aligns periods and explains why a metric moved by checking contributions and mix.",
    audience: "Everyone",
    canChange: true,
    inputs: [
      { name: "change", prompt: "What changed that you would like to understand?", required: true },
    ],
  },
  {
    name: "build-a-dashboard",
    kind: "built-in",
    builds: true,
    title: "Build a dashboard",
    description: "Designs, drafts, and verifies a dashboard, report, or chart app.",
    audience: "Editors",
    canChange: true,
  },
];

function detailFor(skill: SkillSummary): SkillDetail {
  const instructions = [
    "1. Confirm the period and comparison baseline.",
    "2. Query net revenue, orders, average order value, and new customers.",
    "3. Lead with one sentence summarizing the change, then list the biggest movers.",
  ].join("\n");
  const file =
    skill.kind === "client"
      ? `skills/${skill.name}/SKILL.md`
      : skill.kind === "personal"
        ? `skill:${skill.name}`
        : `built-in/${skill.name}/SKILL.md`;
  const text = `---\nname: ${skill.name}\ndescription: ${skill.description}\n---\n\n${instructions}\n`;
  return {
    ...skill,
    file,
    instructions,
    saved: {
      text,
      enabled: skill.off !== true,
      author:
        skill.kind === "built-in"
          ? "Dipper"
          : skill.kind === "client"
            ? "Workspace"
            : "maya@acme.com",
      audience: skill.audience ?? "Everyone in this workspace",
      canChange: skill.canChange === true,
    },
  };
}

function skillsApi(list: readonly SkillSummary[] = SKILLS): SkillsApi {
  return fakeApi({
    listSkills: async () => Promise.resolve([...list]),
    getSkill: async (name) => {
      const found = list.find((s) => s.name === name) ?? list[0];
      if (found === undefined) {
        return Promise.reject(new Error(`There is no skill named ${name}.`));
      }
      return Promise.resolve(detailFor(found));
    },
    saveSkill: async () => Promise.resolve({ version: 1, warnings: [] }),
    switchSkill: async (_name, enabled) => Promise.resolve({ enabled }),
    publishSkill: async (name) =>
      Promise.resolve({ file: `skills/${name}/SKILL.md`, warnings: [] }),
    removeSkill: async (name) => Promise.resolve({ name }),
  });
}

const noopChat = {
  conversations: [],
  ask: () => undefined,
  open: () => undefined,
};

const meta = {
  title: "Pages/Skills",
  component: SkillsPage,
  parameters: { layout: "fullscreen" },
  args: { api: skillsApi(), session: ADMIN_SESSION },
  render: (args) => (
    <PageChatProvider value={noopChat}>
      <div className="min-h-screen bg-background">
        <SkillsPage {...args} />
      </div>
    </PageChatProvider>
  ),
} satisfies Meta<typeof SkillsPage>;
export default meta;

type Story = StoryObj<typeof meta>;

/** Admin view with workspace, personal, everyday built-in, and builder skills. */
export const AllSkills: Story = {};

/** Viewer view: hides developer/editor builder skills and workspace management switches. */
export const ViewerRole: Story = {
  args: {
    session: VIEWER_SESSION,
    api: skillsApi(
      SKILLS.filter((s) => s.builds !== true && s.off !== true).map((s) => ({
        ...s,
        canChange: s.kind === "personal",
      })),
    ),
  },
};

/** Empty personal tab state when the user has no personal skills yet. */
export const EmptyPersonal: Story = {
  args: {
    session: VIEWER_SESSION,
    initialScope: "personal",
    api: skillsApi(SKILLS.filter((s) => s.kind !== "personal")),
  },
};

/** Loading state while skill.list is still in flight. */
export const Loading: Story = {
  args: {
    api: fakeApi({ listSkills: never }),
  },
};

/** Error state when skill.list fails, with Retry. */
export const LoadError: Story = {
  args: {
    api: fakeApi({ listSkills: failing("Couldn't read skills from the workspace.") }),
  },
};
