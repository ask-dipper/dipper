import {
  pathOf,
  type HomeLayout,
  type HomeShortcut,
  type HomeTile,
  type HomeWindow,
  type SkillSummary,
} from "@dipper/core/browser";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { Inputs } from "../../api.ts";
import { runSkill } from "../../chat/skills.ts";
import { navigate } from "../../navigation/router.tsx";
import type { PageChat } from "../../page-chat.ts";
import type { ShowToast } from "../../components/toast.tsx";

export type Target = Pick<HomeShortcut, "kind" | "target"> &
  Partial<Pick<HomeShortcut, "name" | "id">>;
export type Destination = Pick<HomeWindow, "kind" | "target">;
export type GalleryTab =
  "Widgets" | "Apps" | "Numbers" | "Conversations" | "Skills" | "Links" | "Charts";
export type Surface =
  | { kind: "add"; tab?: GalleryTab }
  | { kind: "folder"; id: string }
  | { kind: "file" | "rename" | "remove" | "inputs"; id: string }
  | { kind: "app"; source: Destination; inputs?: Inputs | undefined; face?: string | undefined }
  | { kind: "news" | "reset" | "publish" | "help" | "start" }
  | { kind: "skill"; skill: SkillSummary };
export interface Surfaces {
  readonly open: Surface | undefined;
  readonly show: (next: Surface) => void;
  readonly close: () => void;
  readonly launch: (target: Target, inputs?: Inputs) => void;
}

/** Whether this is in an open folder, window, dialog or Add. */
export const inPanel = (element: Element | null): boolean =>
  element !== null && element.closest("[data-home-panel]") !== null;

/** On Home itself, but not on what is open. Menus and dialogs draw outside Home, as the chat does. */
function away(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest("[data-home-root]") !== null &&
    !inPanel(target) &&
    target.closest("[data-home-trigger]") === null
  );
}

/** Close on a genuine click. A drag starting in a window or folder can end outside. */
function useDismiss(open: Surface | undefined, close: () => void): void {
  useEffect(() => {
    if (open === undefined) {
      return undefined;
    }
    let began = false;
    const controller = new AbortController();
    const { signal } = controller;
    document.addEventListener(
      "pointerdown",
      (event) => {
        began = away(event.target);
      },
      { signal, capture: true },
    );
    document.addEventListener(
      "click",
      (event) => {
        if (began && away(event.target)) {
          close();
        }
      },
      { signal, capture: true },
    );
    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          close();
        }
      },
      { signal },
    );
    return () => {
      controller.abort();
    };
  }, [open, close]);
}

function startSkill(
  skill: SkillSummary | undefined,
  chat: PageChat | undefined,
  show: Surfaces["show"],
  toast: ShowToast,
): void {
  if (skill === undefined || chat === undefined) {
    toast("This skill isn’t available right now.");
    return;
  }
  if ((skill.inputs?.length ?? 0) > 0) {
    show({ kind: "skill", skill });
    return;
  }
  chat.ask({ text: runSkill(skill.name) });
}

/** The item on the desk that holds this one: its folder, or itself. */
export function anchor(items: HomeTile[], id: string | undefined): string | undefined {
  const owner = items.find(
    (item) => item.kind === "folder" && item.inside.some((inside) => inside.id === id),
  );
  return owner?.id ?? id;
}

interface Opener {
  readonly element: HTMLElement;
  /** The item a surface is about, for when what opened it was a menu that is gone. */
  readonly id: string | undefined;
}
function idOf(open: Surface): string | undefined {
  return "id" in open ? open.id : open.kind === "app" ? open.face : undefined;
}
function giveBack({ element, id }: Opener, items: HomeTile[]): void {
  const tile = CSS.escape(anchor(items, id) ?? "");
  const spot =
    element.isConnected && element !== document.body
      ? element
      : (document.querySelector<HTMLElement>(`[data-tile="${tile}"] :is(button, [tabindex="0"])`) ??
        document.querySelector<HTMLElement>("[data-home-trigger=add]"));
  spot?.focus({ preventScroll: true });
}

/** Closing a panel that holds the keyboard gives it back to what opened the panel. */
function useOpener(open: Surface | undefined, layout: () => HomeLayout) {
  const opener = useRef<Opener | undefined>(undefined);
  const held = useRef(false);
  const closed = useEffectEvent(() => {
    const active = document.activeElement;
    // Something else, such as the chat, may have taken the keyboard since.
    const free = active === null || active === document.body || inPanel(active);
    if (held.current && free && opener.current) {
      giveBack(opener.current, layout().items);
    }
    held.current = false;
  });
  // A dialog holds the keyboard until it is gone, so wait for that.
  useEffect(() => {
    if (open === undefined) {
      closed();
    }
  }, [open]);
  const opening = useCallback((next: Surface) => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && !inPanel(active)) {
      opener.current = { element: active, id: idOf(next) };
    }
  }, []);
  const closing = useCallback(() => {
    held.current = inPanel(document.activeElement);
  }, []);
  return { opening, closing };
}

export function useSurfaces(
  chat: PageChat | undefined,
  skills: readonly SkillSummary[],
  toast: ShowToast,
  layout: () => HomeLayout,
): Surfaces {
  const [open, set] = useState<Surface>();
  const { opening, closing } = useOpener(open, layout);
  const close = useCallback(() => {
    closing();
    set(undefined);
  }, [closing]);
  const show = useCallback(
    (next: Surface) => {
      opening(next);
      set(next);
    },
    [opening],
  );
  useDismiss(open, close);
  const launch: Surfaces["launch"] = ({ kind, target, id }, inputs) => {
    if (kind === "app" || kind === "hub") {
      show({ kind: "app", source: { kind, target }, inputs, face: id });
      return;
    }
    close();
    switch (kind) {
      case "metric":
        navigate(pathOf({ page: "metrics", metric: target }));
        break;
      case "chat":
        chat?.open(target);
        break;
      case "link":
        window.open(target, "_blank", "noopener,noreferrer");
        break;
      case "skill":
        startSkill(
          skills.find((skill) => skill.name === target),
          chat,
          show,
          toast,
        );
        break;
    }
  };
  return { open, show, close, launch };
}
