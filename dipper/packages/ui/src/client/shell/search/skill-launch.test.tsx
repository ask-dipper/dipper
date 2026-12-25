import type { SkillSummary } from "@dipper/core/browser";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { DESK_CHAT, desktopApi } from "../../../../stories/sample-desktop.ts";
import { useSurfaces } from "../../pages/home/surfaces.ts";
import { SearchPalette } from "./palette.tsx";

const skill: SkillSummary = {
  name: "promotion-recap",
  kind: "client",
  description: "Review a promotion",
  inputs: [{ name: "promotion", prompt: "Which promotion?", required: true }],
};

it("closes Search and sends the skill directly to chat even with required inputs", async () => {
  const events: string[] = [];
  render(
    <SearchPalette
      open
      api={desktopApi({}, { listSkills: async () => Promise.resolve([skill]) })}
      actions={[]}
      pins={{ pinned: [], recent: [] }}
      onOpenChange={(open) => events.push(open ? "open" : "close")}
      onClosed={() => undefined}
      onAsk={(text) => events.push(text)}
      top="0px"
    />,
  );
  fireEvent.click(await screen.findByText("Run promotion recap"));
  expect(events).toEqual(["close", "/promotion-recap"]);
});

it("launches a Home shortcut in chat and refuses unavailable skills", () => {
  const messages: string[] = [];
  const chat = { ...DESK_CHAT, ask: ({ text }: { text: string }) => messages.push(text) };
  const { result } = renderHook(() => useSurfaces(chat, [skill], () => undefined));
  act(() => {
    result.current.launch({ kind: "skill", target: skill.name });
  });
  expect(result.current.open).toBeUndefined();
  expect(messages).toEqual(["/promotion-recap"]);
  act(() => {
    result.current.launch({ kind: "skill", target: "unavailable" });
  });
  expect(result.current.open).toBeUndefined();
  expect(messages).toEqual(["/promotion-recap"]);
});
