// The code's side of its frame: what it was sent, and what it tells the page. The page
// (packages/ui/src/client/custom-code/frame-messages.ts) checks everything that arrives from the
// frame.
import { fileOf } from "./offer.ts";
import type { HostProps, OfferedDownload, PropsMessage } from "./types.ts";

type Listener = () => void;
/** An app fills the page and reads its own data. A component sits on a card, which hands it its data. */
type Kind = "app" | "component";

const listeners = new Set<Listener>();
let current: HostProps | undefined;
let nextRequest = 1;
const waiting = new Map<number, { resolve: () => void; reject: (error: Error) => void }>();
let holds = 0;
/** What the frame holds. Undefined on the page an app's tests run on, where nothing answers. */
let holding: Kind | undefined;
/** The seq of the props last painted. */
let painted = 0;

function tell(message: Readonly<Record<string, unknown>>): void {
  window.parent.postMessage(message, "*");
}

function isMessage(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && "type" in value;
}

/** Only the page above the frame can post to it, so its props are taken as they come. */
function isProps(value: unknown): value is PropsMessage {
  return isMessage(value) && value["type"] === "dipper:props";
}

const NO_PROPS: HostProps = {
  seq: 0,
  data: null,
  datasets: {},
  inputs: {},
  defaults: {},
  loading: false,
  options: {},
  colors: {},
};

/** The datasets held with those a message has, less the ones it says the card no longer reads. */
function merged(
  before: HostProps["datasets"],
  newer: PropsMessage["datasets"],
): HostProps["datasets"] {
  return newer === undefined
    ? before
    : Object.fromEntries(
        Object.entries({ ...before, ...newer }).flatMap(([name, dataset]) =>
          dataset === undefined ? [] : [[name, dataset]],
        ),
      );
}

/** What didn't change stays the same object, so the code's effects on it don't run again. */
function takeProps({ type: _type, datasets, ...changed }: PropsMessage): void {
  const before = current ?? NO_PROPS;
  current = {
    ...before,
    ...changed,
    datasets: merged(before.datasets, datasets),
  };
  for (const listener of listeners) {
    listener();
  }
}

/** The page refused a filter change. Code that doesn't catch it keeps its card. */
class RefusedChange extends Error {}

function answered(message: Readonly<Record<string, unknown>>): void {
  const { id, error } = message;
  const request = typeof id === "number" ? waiting.get(id) : undefined;
  if (typeof id !== "number" || request === undefined) {
    return;
  }
  waiting.delete(id);
  if (typeof error === "string") {
    request.reject(new RefusedChange(error));
  } else {
    request.resolve();
  }
}

function setTheme(message: Readonly<Record<string, unknown>>): void {
  const html = document.documentElement;
  const { dark, accent, vars } = message;
  html.classList.toggle("dark", dark === true);
  if (typeof accent === "string" && accent !== "" && accent !== "coral") {
    html.setAttribute("data-accent", accent);
  } else {
    html.removeAttribute("data-accent");
  }
  if (typeof vars === "object" && vars !== null) {
    for (const [name, value] of Object.entries(vars)) {
      if (name.startsWith("--") && typeof value === "string") {
        html.style.setProperty(name, value);
      }
    }
  }
}

function sayDrawn(): void {
  tell({ type: "dipper:drawn", seq: painted, drawn: holds === 0 });
}

/** How long to wait for a paint. A browser stops painting a frame that is off the screen. */
const PAINT_WAIT_MS = 400;

/**
 * Says the props with this seq are drawn: two animation frames after their render, so they are on
 * the screen, or after a short wait where the browser isn't painting the frame.
 */
export function markPainted(seq: number): () => void {
  let frame = 0;
  const say = (): void => {
    stop();
    painted = seq;
    sayDrawn();
  };
  const timer = setTimeout(say, PAINT_WAIT_MS);
  const stop = (): void => {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
  };
  frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(say);
  });
  return stop;
}

/** Hands the page what a frame keeps to itself: Dipper's shortcuts, Escape, and that it was pressed. */
function relayKeysAndPresses(): void {
  window.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    if (key === "escape" && !event.defaultPrevented) {
      tell({ type: "dipper:escape" });
    }
    if (event.altKey || !(event.metaKey || event.ctrlKey) || (key !== "k" && key !== "j")) {
      return;
    }
    event.preventDefault();
    const { metaKey, ctrlKey, shiftKey } = event;
    tell({ type: "dipper:key", key, metaKey, ctrlKey, shiftKey });
  });
  const press = ({ type }: PointerEvent): void => {
    tell({ type: "dipper:press", held: type === "pointerdown" });
  };
  window.addEventListener("pointerdown", press, true);
  window.addEventListener("pointerup", press, true);
  window.addEventListener("pointercancel", press, true);
}

/** Says what the frame holds, before any of its code runs. */
export function frameHolds(kind: Kind | undefined): void {
  holding = kind;
}

/** Refuses a call on a test page, where it would wait forever. */
export function mustHaveHost(call: string): void {
  if (holding === undefined) {
    throw new Error(`Tests can't call ${call}. Pass made-up inputs instead.`);
  }
}

/** Refuses what only a dashboard's card can do. */
function mustBeCard(call: string): void {
  mustHaveHost(call);
  if (holding === "app") {
    throw new Error(`${call} works only in a custom component, on a dashboard's card.`);
  }
}

/** Starts listening, then asks the page for a card's props. */
export function connect(): void {
  window.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (event.source !== window.parent || !isMessage(event.data)) {
      return;
    }
    if (isProps(event.data)) {
      takeProps(event.data);
    } else if (event.data["type"] === "dipper:theme") {
      setTheme(event.data);
    } else if (event.data["type"] === "dipper:answer") {
      answered(event.data);
    }
  });
  relayKeysAndPresses();
  tell({ type: "dipper:hello" });
  // One failed click in an app leaves the rest of it working, and an error would cover the page.
  if (holding === "app") {
    return;
  }
  window.addEventListener("error", ({ message }) => {
    reportError(message);
  });
  window.addEventListener("unhandledrejection", ({ reason }: PromiseRejectionEvent) => {
    // The browser writes it to the console, which is enough for a filter that stayed as it was.
    if (reason instanceof RefusedChange) {
      return;
    }
    reportError(reason instanceof Error ? reason.message : String(reason));
  });
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const latestProps = (): HostProps | undefined => current;

export function reportError(message: string): void {
  // ResizeObserver raises this when a chart resizes itself. Nothing went wrong.
  if (!message.startsWith("ResizeObserver loop")) {
    tell({ type: "dipper:error", message });
  }
}

/**
 * Changes one of the inputs the card lists in `sets`, as if the person had used the filter bar.
 * Rejects a value the input doesn't take, and any change that doesn't follow the person's click or
 * key press in the component.
 */
export async function setInput(name: string, value: unknown): Promise<void> {
  mustBeCard("setInput");
  const id = nextRequest;
  nextRequest += 1;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    tell({ type: "dipper:set-input", id, name, value });
  });
}

/**
 * Offers rows the code worked out as "Export what's shown" in the card's menu. Call it again when
 * they change, and with null to take the offer back. At most 10,000 rows. Throws when the rows
 * can't make a file, and then the card offers none.
 */
export function offerDownload(offer: OfferedDownload | null): void {
  mustBeCard("offerDownload");
  try {
    tell({ type: "dipper:offer", offer: offer === null ? null : fileOf(offer) });
  } catch (error) {
    // The last offer goes too, or its rows would pass for these.
    tell({ type: "dipper:offer", offer: null });
    throw error;
  }
}

/**
 * Keeps exports waiting while the component still draws. Call the function it returns once it is
 * done. One that never is counts as failed.
 */
export function holdReady(): () => void {
  let held = true;
  holds += 1;
  sayDrawn();
  return () => {
    if (held) {
      held = false;
      holds -= 1;
      sayDrawn();
    }
  };
}
