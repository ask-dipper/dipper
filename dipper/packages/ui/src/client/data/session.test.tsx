import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "bun:test";
import type { ReactNode } from "react";
import { sampleSession } from "../../../stories/sample.ts";
import { DATA_SAFETY } from "../wording/data-safety.ts";
import { useWording } from "../wording/level.tsx";
import { reportFluencyChanged } from "./change-signal.ts";
import { LiveSession } from "./session.tsx";

afterEach(cleanup);

function Heading(): ReactNode {
  return <h1>{useWording(DATA_SAFETY)("storage")}</h1>;
}

const heading = (): string => screen.getByRole("heading").textContent;

it("words the page at the person's level, and again once they pick another", async () => {
  const reload = async () => Promise.resolve(sampleSession({ fluency: "engineer" }));
  render(
    <LiveSession initial={sampleSession({ fluency: "plain" })} reload={reload}>
      {() => <Heading />}
    </LiveSession>,
  );
  expect(heading()).toBe("What it saves");
  await act(async () => {
    reportFluencyChanged();
    await Promise.resolve();
  });
  expect(heading()).toBe("App storage");
});

it("keeps the words it has when the session can't be read again", async () => {
  const reload = async () => Promise.reject(new Error("offline"));
  render(
    <LiveSession initial={sampleSession({ fluency: "plain" })} reload={reload}>
      {() => <Heading />}
    </LiveSession>,
  );
  await act(async () => {
    reportFluencyChanged();
    await Promise.resolve();
  });
  expect(heading()).toBe("What it saves");
});
