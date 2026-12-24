import { expect, it } from "bun:test";
import { writeQuestion } from "./wordings.ts";

const shown = { title: undefined, summary: undefined };
const message = {
  to: ["@dev", "@sam"],
  subject: "Weekend sales",
  text: "Please check these orders.",
};

it("shows the whole message, readable attachments and the exact request before sending", () => {
  const file = "day,count\nSat,42\nSun,37";
  const chart = {
    kind: "chart",
    title: "Orders",
    date: "sales.day",
    measure: "sales.count",
    from: "2026-12-19",
    to: "2026-12-20",
    granularity: "day",
  };
  const request = {
    to: "@dev",
    commands: [{ command: "pin.add", input: { app: "weekly-sales" } }],
  };
  const question = writeQuestion(
    "inbox.send",
    {
      ...message,
      attachments: [
        { kind: "link", title: "Weekly sales", url: "/apps/weekly-sales" },
        { kind: "file", name: "sample.csv", text: file },
        chart,
      ],
      request,
    },
    shown,
  );
  expect(question.question).toContain("@dev");
  expect(question.question).toContain("@sam");
  const preview = question.options[0]?.description;
  for (const detail of [
    message.subject,
    message.text,
    "Link · Weekly sales",
    "/apps/weekly-sales",
    "File · sample.csv",
    file,
    "Chart · Orders",
    chart.measure,
    chart.date,
    chart.from,
    chart.to,
    "by day",
    "Request for @dev",
    "Pin to Home",
    'pin.add {"app":"weekly-sales"}',
  ]) {
    expect(preview).toContain(detail);
  }
});

it("shows who would start a private investigation and the exact question", () => {
  const investigation = "Where did sales fall?\nCompare to last week.";
  const question = writeQuestion(
    "inbox.send",
    {
      ...message,
      request: { to: "@sam", investigation },
    },
    shown,
  );
  expect(question.options[0]?.description).toContain(
    `Request for @sam\nStart a private investigation\n${investigation}`,
  );
});
