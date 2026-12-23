// The Edit menu (concept/apps.md#hand-edits): one button on each card's top edge, which opens a
// menu with everything the component takes by hand. The menu opens beside the card, on whichever
// side has room, so the card stays in view as it changes. When neither side has room, it docks
// over the page's right edge, where the layout stays as it is, or along the bottom of a narrow
// window.
import { placedComponents, series, type AxisEnds, type Component } from "@dipper/core/browser";
import { PencilIcon, XIcon } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Popover, PopoverAnchor, PopoverContent } from "../../../vendor/shadcn/popover.tsx";
import { useEdit } from "../../data/app-edit.ts";
import { usePage } from "../../page.ts";
import { SummaryForm } from "./summary-form.tsx";
import { CardActions } from "./card-actions.tsx";
import { ComponentForm } from "./form.tsx";

/** Where the open menu sits: beside its card, or docked over the page's right edge. */
type Place = "right" | "left" | "dock";

export interface OpenMenu {
  readonly id: string;
  readonly place: Place;
  /** The title the card shows, its own or the one it takes from its measures. */
  readonly title: string;
}

export interface MenuControl {
  readonly opened: OpenMenu | undefined;
  /** Opens a menu, or closes the open one. */
  readonly open: (menu: OpenMenu | undefined) => void;
}

const Menu = createContext<MenuControl | undefined>(undefined);

/** Gives the cards in a layout their Edit menu, while the layout is edited. */
export const MenuProvider = Menu.Provider;

/** The menu's width (w-96), and the room it needs beside a card. */
const ROOM = 384 + 24;

/** The Edit buttons, whose own clicks open and close the menu. */
const BUTTONS = "[data-edit-menu]";

/** The boxes in a menu, the first of which takes focus when a docked menu opens. */
const FIELDS = "input, textarea, select";

/** Where a menu for `card` goes: beside it, where the page has room, or docked. */
function placeFor(card: Element): Place {
  const page = (card.closest("main") ?? document.documentElement).getBoundingClientRect();
  const { left, right } = card.getBoundingClientRect();
  if (page.right - right >= ROOM) {
    return "right";
  }
  return left - page.left >= ROOM ? "left" : "dock";
}

/**
 * The Edit button, which shows on the card under the pointer or holding focus, and while its menu
 * is open, so a page of cards doesn't carry a button on each. A screen with no hover, such as a
 * touch screen, shows it on every card. Hidden, it still takes focus.
 */
const EDIT_BUTTON =
  "absolute -top-3 right-3 z-10 flex h-6 items-center gap-1 rounded-full border bg-card px-2 text-xs font-medium text-fg-2 shadow-card transition-opacity hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none aria-expanded:border-brand aria-expanded:text-foreground [@media(hover:hover)]:opacity-0 [*:hover>&]:opacity-100 [*:focus-within>&]:opacity-100 aria-expanded:opacity-100";

/** The component with this id in the app on the page. */
function useComponent(id: string): Component | undefined {
  const { app } = usePage();
  return placedComponents(app).find(({ component }) => component.id === id)?.component;
}

const textFirst = (type: Component["type"]): boolean =>
  type === "markdown" || type === "dynamic_summary";
function focusText(event: Event): void {
  if (event.currentTarget instanceof HTMLElement) {
    event.preventDefault();
    event.currentTarget.querySelector("textarea")?.focus();
  }
}
interface CardMenuProps {
  readonly id: string;
  readonly title: string;
  /** The card, which the menu sits beside. */
  readonly children: ReactNode;
}

/**
 * The card with its Edit button, and its menu beside it while that is open. The card sits in the
 * same place in the tree whether or not the layout is edited, so Edit and Done leave it as it is.
 */
export function CardMenu({ id, title, children }: CardMenuProps): ReactNode {
  const control = useContext(Menu);
  const component = useComponent(id);
  const place = control?.opened?.id === id ? control.opened.place : undefined;
  const side = place === "left" || place === "right" ? place : undefined;
  return (
    <Popover
      open={side !== undefined}
      onOpenChange={(on) => {
        if (!on) {
          control?.open(undefined);
        }
      }}
    >
      <PopoverAnchor asChild>{children}</PopoverAnchor>
      {control === undefined || component === undefined ? null : (
        <MenuParts
          component={component}
          title={title}
          place={place}
          side={side}
          open={control.open}
        />
      )}
    </Popover>
  );
}

interface MenuPartsProps {
  readonly component: Component;
  readonly title: string;
  /** Where this card's menu is open, or undefined while it is closed. */
  readonly place: Place | undefined;
  readonly side: "left" | "right" | undefined;
  readonly open: MenuControl["open"];
}

/** The card's Edit button, and what its menu holds. */
function MenuParts({ component, title, place, side, open }: MenuPartsProps): ReactNode {
  const { id } = component;
  return (
    <>
      <button
        type="button"
        data-edit-menu={id}
        aria-label={`Edit ${title}`}
        aria-expanded={place !== undefined}
        className={EDIT_BUTTON}
        onClick={(event) => {
          const card = event.currentTarget.parentElement;
          open(
            place !== undefined || card === null ? undefined : { id, title, place: placeFor(card) },
          );
        }}
      >
        <PencilIcon className="size-3" />
        Edit
      </button>
      <PopoverContent
        side={side}
        align="start"
        sideOffset={8}
        collisionPadding={16}
        aria-label={`Edit ${title}`}
        className="flex max-h-[min(80vh,44rem)] w-96 flex-col gap-3 overflow-y-auto"
        onOpenAutoFocus={textFirst(component.type) ? focusText : undefined}
        onInteractOutside={(event) => {
          if (event.target instanceof Element && event.target.closest(BUTTONS) !== null) {
            event.preventDefault();
          }
        }}
        onCloseAutoFocus={(event) => {
          // Focus goes back to the Edit button, unless a click outside put it somewhere else.
          event.preventDefault();
          if (event.currentTarget instanceof Element && hasNoFocus(event.currentTarget)) {
            buttonOf(id)?.focus({ preventScroll: true });
          }
        }}
      >
        <MenuBody component={component} title={title} />
      </PopoverContent>
    </>
  );
}

function sharedScaleEnd(
  siblings: readonly (readonly [number | undefined, number | undefined])[],
): AxisEnds | undefined {
  const min = siblings.map(([lo]) => lo).find((v) => v !== undefined);
  const max = siblings.map(([, hi]) => hi).find((v) => v !== undefined);
  if (min === undefined && max === undefined) {
    return undefined;
  }
  return { ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) };
}

/** Ends set by other charts in the same `y_axis.scale`, so the Edit menu can show and respect them. */
function useScaleEnds(component: Component): AxisEnds | undefined {
  const { app } = usePage();
  const scale = series.is(component) ? component.y_axis?.scale : undefined;
  if (scale === undefined) {
    return undefined;
  }
  const siblings = placedComponents(app)
    .map((placed) => placed.component)
    .filter(
      (other) => other.id !== component.id && series.is(other) && other.y_axis?.scale === scale,
    )
    .map((other): readonly [number | undefined, number | undefined] =>
      series.is(other) ? [other.y_axis?.min, other.y_axis?.max] : [undefined, undefined],
    );
  return sharedScaleEnd(siblings);
}

function MenuBody({ component, title }: { component: Component; title: string }): ReactNode {
  const edit = useEdit();
  const scaleEnds = useScaleEnds(component);
  const open = useContext(Menu)?.open;
  if (component.type === "dynamic_summary" && edit !== undefined) {
    const close = (): void => {
      open?.(undefined);
      buttonOf(component.id)?.focus({ preventScroll: true });
    };
    return (
      <>
        <SummaryForm component={component} edit={edit} close={close} />
        <CardActions component={component} edit={edit} send={edit} />
      </>
    );
  }
  return edit === undefined ? null : (
    <ComponentForm component={component} shown={title} scaleEnds={scaleEnds} edit={edit} />
  );
}

/** The menu over the page's right edge, for a card with no room on either side. */
export function DockedMenu(): ReactNode {
  const opened = useContext(Menu)?.opened;
  const component = useComponent(opened?.id ?? "");
  // A column with no width at the layout's right edge, which stays on screen as the page scrolls.
  return opened?.place === "dock" && component !== undefined ? (
    <div className="sticky top-[calc(var(--chrome,0rem)+1rem)] z-30 w-0 self-start">
      <Docked key={opened.id} menu={opened} component={component} />
    </div>
  ) : null;
}

/** Whether focus is lost: on nothing, or still in the menu that is closing. */
const hasNoFocus = (menu: Element): boolean =>
  document.activeElement === null ||
  document.activeElement === document.body ||
  menu.contains(document.activeElement);

/** The Edit button of the card with this id. */
const buttonOf = (id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-edit-menu="${CSS.escape(id)}"]`);

/**
 * Closes the docked menu: on Escape, which gives focus back to the card's Edit button, or on a
 * click outside it but not on an Edit button. A box in the menu is left first, which keeps what
 * was typed in it unless Escape put the old text back.
 */
function useDismiss(own: RefObject<HTMLElement | null>, id: string): void {
  const open = useContext(Menu)?.open;
  useEffect(() => {
    const close = (): void => {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && own.current?.contains(focused) === true) {
        focused.blur();
      }
      open?.(undefined);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        close();
        buttonOf(id)?.focus();
      }
    };
    const onDown = (event: PointerEvent): void => {
      const target = event.target instanceof Element ? event.target : null;
      // A portaled choice owns the first outside press, even when Radix targets the root.
      if (
        own.current?.querySelector(
          '[role="combobox"][aria-expanded="true"], [aria-haspopup="dialog"][aria-expanded="true"]',
        )
      ) {
        return;
      }
      if (
        target !== null &&
        own.current?.contains(target) !== true &&
        target.closest(BUTTONS) === null
      ) {
        close();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [open, own, id]);
}

function Docked({ menu, component }: { menu: OpenMenu; component: Component }): ReactNode {
  const own = useRef<HTMLElement>(null);
  const close = useContext(Menu)?.open;
  // The title the card showed when the menu opened, until it has one of its own.
  const title = component.title ?? menu.title;
  useDismiss(own, menu.id);
  useEffect(() => {
    // The menu comes after every card on the page, so it takes focus to be reached at once.
    own.current
      ?.querySelector<HTMLElement>(textFirst(component.type) ? "textarea" : FIELDS)
      ?.focus();
    // The card can be out of view, or under the menu at the bottom of a narrow window.
    const frame = requestAnimationFrame(() => {
      document
        .querySelector(`[data-tile='${CSS.escape(menu.id)}']`)
        ?.scrollIntoView({ block: "nearest" });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [menu.id, component.type]);
  return (
    <aside
      ref={own}
      aria-label={`Edit ${title}`}
      data-summary={component.type === "dynamic_summary" ? "" : undefined}
      className="absolute top-0 right-0 flex max-h-[calc(100dvh-var(--chrome,0rem)-2rem)] md:data-[summary]:max-h-[max(16rem,calc(100dvh-var(--chrome,0rem)-12rem))] w-96 flex-col gap-3 overflow-y-auto rounded-card border bg-card p-4 shadow-pop max-md:fixed max-md:inset-x-0 max-md:top-auto max-md:bottom-0 max-md:max-h-[70dvh] max-md:w-auto max-md:rounded-b-none"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium">
          {component.type === "markdown"
            ? "Edit note"
            : component.type === "dynamic_summary"
              ? "Edit dynamic summary"
              : title}
        </p>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Close"
          onClick={() => {
            close?.(undefined);
            buttonOf(menu.id)?.focus();
          }}
        >
          <XIcon />
        </Button>
      </div>
      <MenuBody component={component} title={menu.title} />
    </aside>
  );
}
