// The agent's questions as a form: with several, Next walks through them and the last one submits.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import type { Question } from "@dipper/agent/browser";
import { api } from "../api.ts";
import { QuestionsForm } from "./questions.tsx";
import type { OpenQuestions } from "@dipper/agent/browser";

const TWO: OpenQuestions = {
  id: "q1",
  kind: "ask",
  questions: [
    {
      header: "Revenue",
      question: "Which revenue do you mean?",
      options: [
        { label: "Net revenue", description: "After discounts and refunds" },
        { label: "Gross sales", description: "Before discounts and refunds" },
      ],
    },
    {
      header: "Channels",
      question: "Which channels should I include?",
      multiSelect: true,
      options: [
        { label: "Online store", description: "Shopify web orders" },
        { label: "Amazon", description: "Marketplace orders" },
      ],
    },
  ],
};

const PERIOD = {
  header: "Period",
  question: "Which period?",
  options: [
    { label: "Last month", description: "The full month" },
    { label: "This month", description: "So far" },
  ],
};

/** Two single-choice questions: Revenue, then Period. */
const SINGLES: OpenQuestions = { ...TWO, questions: [...TWO.questions.slice(0, 1), PERIOD] };

/** Three single-choice questions: Revenue, Period, then Grain. */
const THREE: OpenQuestions = {
  ...TWO,
  questions: [...SINGLES.questions, { ...PERIOD, header: "Grain", question: "Which grain?" }],
};

/** A Permission question whose Allow option holds text of several lines, as feedback.file's does. */
const LINES: OpenQuestions = {
  id: "q2",
  kind: "ask",
  questions: [
    {
      header: "Permission",
      question: "File this issue with the Dipper team?",
      options: [
        {
          label: "Allow",
          description: "The chart is blank\n\nIt showed no bars.\n\nGoes to Dipper's GitHub.",
        },
        { label: "Don't allow", description: "Don't run it." },
      ],
    },
  ],
};

describe("an option's description", () => {
  it("keeps its line breaks", () => {
    render(<QuestionsForm open={LINES} onAnswer={async () => Promise.resolve()} />);
    const description = screen.getByText(/The chart is blank/);
    expect(description.textContent).toBe(
      "The chart is blank\n\nIt showed no bars.\n\nGoes to Dipper's GitHub.",
    );
  });
});

describe("keyboard focus", () => {
  it("starts on the first option, which answers when pressed", async () => {
    const onAnswer = vi.fn(async () => Promise.resolve());
    render(<QuestionsForm open={LINES} onAnswer={onAnswer} />);
    const allow = screen.getByRole("radio", { name: /Allow.*The chart/s });
    expect(document.activeElement).toBe(allow);
    // Enter on a focused button clicks it.
    fireEvent.click(allow);
    await waitFor(() => {
      expect(onAnswer).toHaveBeenCalledWith([{ question: 0, picked: ["Allow"] }]);
    });
  });

  it("starts on the first question's first option when there are several", () => {
    render(<QuestionsForm open={TWO} onAnswer={async () => Promise.resolve()} />);
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: /Net revenue/ }));
  });

  it("stays in a box the person is typing in", () => {
    render(<input aria-label="Ask" defaultValue="and by channel" />);
    const box = screen.getByRole("textbox", { name: "Ask" });
    box.focus();
    render(<QuestionsForm open={LINES} onAnswer={async () => Promise.resolve()} />);
    expect(document.activeElement).toBe(box);
  });

  it("leaves an empty box", () => {
    render(<input aria-label="Ask" />);
    screen.getByRole("textbox", { name: "Ask" }).focus();
    render(<QuestionsForm open={LINES} onAnswer={async () => Promise.resolve()} />);
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: /Allow.*The chart/s }));
  });
});

it("does not let a second choice send an answer before the form updates", () => {
  const onAnswer = vi.fn(async () => new Promise<void>(() => undefined));
  render(<QuestionsForm open={LINES} onAnswer={onAnswer} />);
  const allow = screen.getByRole("radio", { name: /^Allow/ });
  const deny = screen.getByRole("radio", { name: /^Don't allow/ });
  act(() => {
    fireEvent.click(allow);
    fireEvent.click(deny);
  });
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith([{ question: 0, picked: ["Allow"] }]);
});

describe("several questions", () => {
  it("offers Next until the last question, which submits every answer", async () => {
    const onAnswer = vi.fn(async () => Promise.resolve());
    render(<QuestionsForm open={TWO} onAnswer={onAnswer} />);
    expect(screen.queryByRole("button", { name: "Submit" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /Net revenue/ }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onAnswer).not.toHaveBeenCalled();
    expect(screen.getByRole("tab", { name: "Channels" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: /Amazon/ }));
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => {
      expect(onAnswer).toHaveBeenCalledWith([
        { question: 0, picked: ["Net revenue"] },
        { question: 1, picked: ["Amazon"] },
      ]);
    });
  });

  it("lets Next skip a question, left blank", () => {
    render(<QuestionsForm open={TWO} onAnswer={async () => Promise.resolve()} />);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Which channels should I include?")).toBeDefined();
  });

  it("moves to the next question on Next after an Other answer, without sending", async () => {
    const onAnswer = vi.fn(async () => Promise.resolve());
    render(<QuestionsForm open={TWO} onAnswer={onAnswer} />);
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Net of tax" } });
    // A real click, so the browser's own form submission runs if the button is a submit button.
    screen.getByRole("button", { name: "Next" }).click();
    await screen.findByText("Which channels should I include?");
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox", { name: /Amazon/ }));
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => {
      expect(onAnswer).toHaveBeenCalledWith([
        { question: 0, other: "Net of tax" },
        { question: 1, picked: ["Amazon"] },
      ]);
    });
  });

  it("keeps the Next button apart from Submit, so one click can't do both", () => {
    render(<QuestionsForm open={TWO} onAnswer={async () => Promise.resolve()} />);
    const next = screen.getByRole("button", { name: "Next" });
    fireEvent.click(next);
    expect(screen.getByRole("button", { name: "Submit" })).not.toBe(next);
  });

  it("moves to the next question on Enter in the Other box, without sending", async () => {
    const onAnswer = vi.fn(async () => Promise.resolve());
    render(<QuestionsForm open={TWO} onAnswer={onAnswer} />);
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "Net of tax" } });
    const pressed = fireEvent.keyDown(box, { key: "Enter", keyCode: 13 });
    // The key is taken, so the browser doesn't submit the form.
    expect(pressed).toBe(false);
    await screen.findByText("Which channels should I include?");
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("submits on Enter in the last question's Other box", async () => {
    const onAnswer = vi.fn(async () => Promise.resolve());
    render(<QuestionsForm open={TWO} onAnswer={onAnswer} />);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Other" }));
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "Retail stores" } });
    expect(fireEvent.keyDown(box, { key: "Enter", keyCode: 13 })).toBe(true);
    fireEvent.submit(box);
    await waitFor(() => {
      expect(onAnswer).toHaveBeenCalledWith([{ question: 1, other: "Retail stores" }]);
    });
  });
});

describe("the last question, once every earlier one is answered", () => {
  /** Renders the form, answers Revenue with a click, and moves to the next question. */
  function answerFirst(open: OpenQuestions): ReturnType<typeof vi.fn> {
    const onAnswer = vi.fn(async () => Promise.resolve());
    render(<QuestionsForm open={open} onAnswer={onAnswer} />);
    fireEvent.click(screen.getByRole("radio", { name: /Net revenue/ }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    return onAnswer;
  }

  it("sends every answer on one click when it is single choice", async () => {
    const onAnswer = answerFirst(SINGLES);
    fireEvent.click(screen.getByRole("radio", { name: /Last month/ }));
    await waitFor(() => {
      expect(onAnswer).toHaveBeenCalledExactlyOnceWith([
        { question: 0, picked: ["Net revenue"] },
        { question: 1, picked: ["Last month"] },
      ]);
    });
  });

  it("counts typed Other text as an earlier answer", async () => {
    const onAnswer = vi.fn(async () => Promise.resolve());
    render(<QuestionsForm open={SINGLES} onAnswer={onAnswer} />);
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Net of tax" } });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("radio", { name: /This month/ }));
    await waitFor(() => {
      expect(onAnswer).toHaveBeenCalledExactlyOnceWith([
        { question: 0, other: "Net of tax" },
        { question: 1, picked: ["This month"] },
      ]);
    });
  });

  it("keeps Submit, which sends with the last question left blank", async () => {
    const onAnswer = answerFirst(SINGLES);
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => {
      expect(onAnswer).toHaveBeenCalledExactlyOnceWith([{ question: 0, picked: ["Net revenue"] }]);
    });
  });

  it("waits for typing after Other, and sends when an option replaces it", async () => {
    const onAnswer = answerFirst(SINGLES);
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    expect(screen.getByRole("textbox")).toBeDefined();
    expect(screen.getByRole("button", { name: "Submit" })).toBeDefined();
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: /Last month/ }));
    await waitFor(() => {
      expect(onAnswer).toHaveBeenCalledExactlyOnceWith([
        { question: 0, picked: ["Net revenue"] },
        { question: 1, picked: ["Last month"] },
      ]);
    });
  });

  it("does not send on a click when it is multi-select", () => {
    const onAnswer = answerFirst(TWO);
    fireEvent.click(screen.getByRole("checkbox", { name: /Amazon/ }));
    expect(onAnswer).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Submit" })).toBeDefined();
  });
});

describe("the last question, with an earlier one blank", () => {
  it("only picks the option when the first was skipped", () => {
    const onAnswer = vi.fn(async () => Promise.resolve());
    render(<QuestionsForm open={SINGLES} onAnswer={onAnswer} />);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    const option = screen.getByRole("radio", { name: /Last month/ });
    fireEvent.click(option);
    expect(onAnswer).not.toHaveBeenCalled();
    expect(option.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("button", { name: "Submit" })).toBeDefined();
  });

  it("only picks the option when the first has an empty Other box", () => {
    const onAnswer = vi.fn(async () => Promise.resolve());
    render(<QuestionsForm open={SINGLES} onAnswer={onAnswer} />);
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("radio", { name: /Last month/ }));
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("only picks the option when a middle question was skipped", () => {
    const onAnswer = vi.fn(async () => Promise.resolve());
    render(<QuestionsForm open={THREE} onAnswer={onAnswer} />);
    fireEvent.click(screen.getByRole("radio", { name: /Net revenue/ }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Which grain?")).toBeDefined();
    fireEvent.click(screen.getByRole("radio", { name: /Last month/ }));
    expect(onAnswer).not.toHaveBeenCalled();
  });
});

const proposal: NonNullable<Question["warehouse"]>[number] = {
  app: "plan",
  revision: 1,
  preview: "a".repeat(64),
  source: { layout: "flat", dataset: { measures: ["sales.net_revenue"] } },
};
const addTab: OpenQuestions = {
  id: "write-tab",
  kind: "write",
  questions: [
    {
      header: "Permission",
      question: "Add Actuals?",
      options: [
        { label: "Allow", description: "Add a read-only tab." },
        { label: "Don't allow", description: "Leave it out." },
      ],
      warehouse: [proposal],
    },
  ],
};
const sample = {
  ...proposal,
  summary: "Flat table · 1 row",
  columns: ["Net revenue"],
  sample: [[41200]],
  rowCount: 1,
  truncated: false,
};

it("shows fresh warehouse data before allowing a tab, without embedding rows in the permission request", async () => {
  const preview = vi.spyOn(api, "previewWorkbook").mockResolvedValue(sample);
  try {
    const onAnswer = vi.fn(async () => Promise.resolve());
    render(<QuestionsForm open={addTab} onAnswer={onAnswer} />);
    const allow = screen.getByRole("radio", { name: /^Allow/u });
    expect(allow.hasAttribute("disabled")).toBe(true);
    expect(await screen.findByText("41200")).toBeDefined();
    expect(screen.getByText("Net revenue")).toBeDefined();
    fireEvent.click(allow);
    expect(onAnswer).toHaveBeenCalledWith([{ question: 0, picked: ["Allow"] }]);
  } finally {
    preview.mockRestore();
  }
});

it("a changed preview keeps approval off and permits cancellation", async () => {
  const preview = vi
    .spyOn(api, "previewWorkbook")
    .mockResolvedValue({ ...sample, preview: "b".repeat(64) });
  try {
    const onAnswer = vi.fn(async () => Promise.resolve());
    render(<QuestionsForm open={addTab} onAnswer={onAnswer} />);
    expect(await screen.findByText(/changed.*preview/iu)).toBeDefined();
    expect(screen.getByRole("radio", { name: /^Allow/u }).hasAttribute("disabled")).toBe(true);
    expect(screen.queryByText("41200")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /^Don't allow/u }));
    expect(onAnswer).toHaveBeenCalledTimes(1);
  } finally {
    preview.mockRestore();
  }
});
