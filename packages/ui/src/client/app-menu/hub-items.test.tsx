// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { PageChatProvider, type PageChat } from "../page-chat.ts";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { HubMenuItems, type HubPinCalls } from "./hub-items.tsx";

const GROWTH = { id: "growth", title: "Growth" };

function chat(): PageChat {
  return { conversations: [], ask: vi.fn(), open: vi.fn() };
}

async function open(
  edit: boolean,
  pageChat: PageChat | undefined,
  pinHub = vi.fn<HubPinCalls["pinHub"]>().mockResolvedValue([]),
) {
  render(
    <PageChatProvider value={pageChat}>
      <DropdownMenu>
        <DropdownMenuTrigger>Settings</DropdownMenuTrigger>
        <DropdownMenuContent>
          <HubMenuItems
            hub={{ ...GROWTH, can: { edit } }}
            pinned={false}
            onPinned={vi.fn()}
            notify={vi.fn()}
            api={fakeApi({ pinHub })}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </PageChatProvider>,
  );
  fireEvent.keyDown(screen.getByRole("button", { name: "Settings" }), { key: "Enter" });
  await screen.findByRole("menu");
  return { pinHub };
}

const items = (): (string | null)[] =>
  Array.from(document.querySelectorAll('[role="menuitem"]'), (item) => item.textContent);

afterEach(() => {
  cleanup();
});

it("gives a viewer Pin to Home and Copy link only", async () => {
  await open(false, chat());
  expect(items()).toEqual(["Pin to Home", "Copy link"]);
});

it("pins the hub", async () => {
  const { pinHub } = await open(false, chat());
  fireEvent.click(screen.getByRole("menuitem", { name: "Pin to Home" }));
  expect(pinHub).toHaveBeenCalledWith("growth");
});

it("won't pin again after reopening the hub menu during a pin", async () => {
  const pinHub = vi.fn<HubPinCalls["pinHub"]>(async () => new Promise(() => undefined));
  await open(false, chat(), pinHub);
  fireEvent.click(screen.getByRole("menuitem", { name: "Pin to Home" }));
  fireEvent.keyDown(screen.getByRole("button", { name: "Settings" }), { key: "Enter" });
  const pin = await screen.findByRole("menuitem", { name: "Pin to Home" });
  expect(pin.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(pin);
  expect(pinHub).toHaveBeenCalledOnce();
});

it("lets an editor ask the agent to change the hub", async () => {
  const pageChat = chat();
  await open(true, pageChat);
  expect(items()).toEqual(["Pin to Home", "Copy link", "Edit hub"]);
  fireEvent.click(screen.getByRole("menuitem", { name: "Edit hub" }));
  expect(pageChat.ask).toHaveBeenCalledWith({
    text: 'I want to change the hub "Growth" (growth). Ask me what to change.',
  });
});

it("leaves Edit hub out without a chat", async () => {
  await open(true, undefined);
  expect(items()).toEqual(["Pin to Home", "Copy link"]);
});
