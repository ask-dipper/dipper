import type { SkillDetail, SkillSummary } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import type { Session } from "../../api.ts";
import { PageChatProvider } from "../../page-chat.ts";
import { SkillsPage, type SkillsApi } from "./skills.tsx";

afterEach(cleanup);

const ADMIN: Session = {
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

const chatStub = (ask: () => void = () => undefined) => ({
  conversations: [],
  ask,
  open: () => undefined,
});

const SAMPLE: readonly SkillSummary[] = [
  {
    name: "promotion-recap",
    kind: "client",
    title: "Promotion recap",
    description: "Recap a finished promotion against last year.",
    audience: "marketing, finance",
    canChange: true,
    inputs: [{ name: "promotion", prompt: "Which promotion?", required: true }],
  },
  {
    name: "monday-exec-brief",
    kind: "personal",
    title: "Monday exec brief",
    description: "Three-bullet Monday summary.",
    audience: "Only you",
    canChange: true,
  },
  {
    name: "investigate-a-change",
    kind: "built-in",
    title: "Investigate a change",
    description: "Explain why a metric moved.",
    audience: "Everyone",
    canChange: true,
  },
  {
    name: "build-a-dashboard",
    kind: "built-in",
    builds: true,
    title: "Build a dashboard",
    description: "Design and draft a dashboard app.",
    audience: "Editors",
    canChange: true,
  },
];

function detailFor(skill: SkillSummary): SkillDetail {
  return {
    ...skill,
    file: `skills/${skill.name}/SKILL.md`,
    instructions: "1. Pull the numbers.\n2. Summarize the change.",
    saved: {
      text: `---\nname: ${skill.name}\ndescription: ${skill.description}\n---\n\n1. Pull the numbers.\n`,
      enabled: skill.off !== true,
      author: skill.kind === "personal" ? "maya@acme.com" : "Workspace",
      audience: skill.audience ?? "Everyone in this workspace",
      canChange: skill.canChange === true,
    },
  };
}

function makeApi(overrides: Partial<SkillsApi> = {}): SkillsApi {
  return fakeApi({
    listSkills: async () => Promise.resolve([...SAMPLE]),
    getSkill: async (name) => {
      const found = SAMPLE.find((s) => s.name === name) ?? SAMPLE[0];
      if (found === undefined) {
        return Promise.reject(new Error(`Missing ${name}`));
      }
      return Promise.resolve(detailFor(found));
    },
    saveSkill: async () => Promise.resolve({ version: 1, warnings: [] }),
    switchSkill: async (_name, enabled) => Promise.resolve({ enabled }),
    publishSkill: async (name) =>
      Promise.resolve({ file: `skills/${name}/SKILL.md`, warnings: [] }),
    removeSkill: async (name) => Promise.resolve({ name }),
    ...overrides,
  });
}

describe("SkillsPage", () => {
  it("groups workspace, personal, built-in, and builder skills and shows steps in the inspector", async () => {
    render(
      <PageChatProvider value={chatStub()}>
        <SkillsPage api={makeApi()} session={ADMIN} />
      </PageChatProvider>,
    );

    expect(await screen.findByRole("heading", { name: "Workspace skills" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Personal skills" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Built-in skills" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Builder skills" })).toBeTruthy();
    expect(await screen.findByText(/Pull the numbers/)).toBeTruthy();
  });

  it("filters by scope pill and search query", async () => {
    render(
      <PageChatProvider value={chatStub()}>
        <SkillsPage api={makeApi()} session={ADMIN} />
      </PageChatProvider>,
    );

    await screen.findByRole("heading", { name: "Workspace skills" });
    fireEvent.click(screen.getByRole("button", { name: "Personal (1)" }));
    const personalList = within(screen.getByRole("list", { name: "Matching skills" }));
    expect(personalList.getByText("Monday exec brief")).toBeTruthy();
    expect(personalList.queryByText("Promotion recap")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "All (4)" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search skills" }), {
      target: { value: "/investigate" },
    });
    const searchList = within(screen.getByRole("list", { name: "Matching skills" }));
    expect(searchList.getByText("Investigate a change")).toBeTruthy();
    expect(searchList.queryByText("Monday exec brief")).toBeNull();
  });

  it("keeps a switched-off skill pinned in view and calls skill.switch", async () => {
    const switchSkill = mock(async (_name: string, enabled: boolean) =>
      Promise.resolve({ enabled }),
    );
    render(
      <PageChatProvider value={chatStub()}>
        <SkillsPage api={makeApi({ switchSkill })} session={ADMIN} />
      </PageChatProvider>,
    );

    const toggle = await screen.findByRole("switch", { name: "Available: Promotion recap" });
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(switchSkill).toHaveBeenCalledWith("promotion-recap", false);
    });
    expect(screen.getByText("Switched off")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show switched off (1)" })).toBeTruthy();
  });

  it("requires confirmation before removing a skill", async () => {
    const removeSkill = mock(async (name: string) => Promise.resolve({ name }));
    render(
      <PageChatProvider value={chatStub()}>
        <SkillsPage api={makeApi({ removeSkill })} session={ADMIN} />
      </PageChatProvider>,
    );

    await screen.findByText(/Pull the numbers/);
    fireEvent.click(screen.getByRole("button", { name: "Remove Promotion recap" }));
    expect(removeSkill).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Yes, remove" }));
    await waitFor(() => {
      expect(removeSkill).toHaveBeenCalledWith("promotion-recap");
    });
  });

  it("sends /<name> to chat when Run in chat is clicked", async () => {
    const ask = mock(() => undefined);
    render(
      <PageChatProvider value={chatStub(ask)}>
        <SkillsPage api={makeApi()} session={ADMIN} />
      </PageChatProvider>,
    );

    await screen.findByText(/Pull the numbers/);
    fireEvent.click(screen.getByRole("button", { name: "Run in chat" }));
    expect(ask).toHaveBeenCalledWith({ text: "/promotion-recap" });
  });
});
