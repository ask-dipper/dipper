// What a call to an outside service would send, beside the question about it.
import type { OpenQuestions } from "@dipper/agent/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { QuestionsForm } from "./questions.tsx";

const asking = (sends: string): OpenQuestions => ({
  id: "write-1",
  kind: "write",
  questions: [
    {
      header: "Permission",
      question: "Run send_reply in Gorgias?",
      effect: "Sends the 2 values shown.",
      sends,
      options: [
        { label: "Allow", description: "" },
        { label: "Don't allow", description: "" },
      ],
    },
  ],
});

it("shows all that would be sent outside the options, and says when there is more", () => {
  const onAnswer = vi.fn(async () => Promise.resolve());
  const long = `"text": "${"Hello. ".repeat(400)}"\n"bcc": "someone@elsewhere.example"`;
  render(<QuestionsForm open={asking(long)} onAnswer={onAnswer} />);
  expect(screen.getByRole("button", { name: "Allow" }).textContent).not.toContain("bcc");
  expect(screen.getByText(/bcc/u).closest("button")).toBeNull();
  const more = screen.getByRole("button", { name: /^Show all [\d,]+ characters it sends$/u });
  fireEvent.click(more);
  expect(screen.queryByRole("button", { name: /^Show all/u })).toBeNull();
  expect(onAnswer).not.toHaveBeenCalled();
});

it("shows note text literally as a preview rather than an outbound message", () => {
  const open: OpenQuestions = {
    id: "note",
    kind: "write",
    questions: [
      {
        header: "Permission",
        question: "Publish this note?",
        effect: "The original contact details are kept.",
        notePreview: "**Contact** [email]",
        options: [{ label: "Don't allow", description: "" }],
      },
    ],
  };
  render(<QuestionsForm open={open} onAnswer={async () => Promise.resolve()} />);
  expect(screen.getByText("Note preview")).toBeDefined();
  expect(screen.getByText("**Contact** [email]").tagName).toBe("PRE");
  expect(screen.queryByText("What it sends")).toBeNull();
  expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
});

it("shows a short one whole", () => {
  render(<QuestionsForm open={asking('"ticket": 12')} onAnswer={async () => Promise.resolve()} />);
  expect(screen.getByText('"ticket": 12')).toBeDefined();
  expect(screen.queryByRole("button", { name: /^Show all/u })).toBeNull();
});
