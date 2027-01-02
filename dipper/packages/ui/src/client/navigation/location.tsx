// The browser's address and links that let the page change without reloading.
import { useSyncExternalStore, type ComponentProps, type MouseEvent, type ReactNode } from "react";

const listeners = new Set<() => void>();
const notify = (): void => {
  for (const listener of [...listeners]) {
    listener();
  }
};

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    window.addEventListener("popstate", followHistory);
    window.addEventListener("hashchange", followHistory);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener("popstate", followHistory);
      window.removeEventListener("hashchange", followHistory);
    }
  };
}

/** The path of the page on screen, which follows Back, Forward, and navigate(). */
export function usePathname(): string {
  return useSyncExternalStore(subscribe, () => current().pathname);
}

export function useSearch(): string {
  return useSyncExternalStore(subscribe, () => current().search);
}

export function useHash(): string {
  return useSyncExternalStore(subscribe, () => current().hash);
}

interface OpenEditor {
  at: URL;
  readonly prepare: () => Promise<boolean>;
}

let editor: OpenEditor | undefined;
let requested = 0;

// Back and Forward change window.location before popstate fires. Keep the open editor mounted
// even if it renders a "Saving" message while its last write is in flight.
function current(): URL | Location {
  return editor?.at ?? window.location;
}

export function beforePageChange(prepare: () => Promise<boolean>): () => void {
  const active = { at: new URL(window.location.href), prepare };
  editor = active;
  return () => {
    if (editor === active) {
      editor = undefined;
    }
  };
}

function followHistory() {
  follow(window.location.href, notify);
}

function follow(to: string, go: () => void) {
  const active = editor;
  if (!active) {
    go();
    return;
  }
  const url = new URL(to, active.at);
  const request = ++requested;
  if (url.pathname === active.at.pathname) {
    active.at = url;
    go();
    return;
  }
  void active.prepare().then((ready) => {
    if (editor !== active || request !== requested) {
      return;
    }
    if (ready) {
      active.at = url;
      go();
    } else if (window.location.href !== active.at.href) {
      window.history.pushState(null, "", active.at.href);
    }
  });
}

/**
 * Goes to another page of the app without loading it again, at its top. `replace` swaps the
 * current history entry instead of adding one, and keeps the scroll, as does a change of only the
 * query or the hash, such as the Apps page's filters or a metric on the Metrics page.
 */
export function navigate(to: string, options: { readonly replace?: boolean } = {}): void {
  follow(to, () => {
    move(to, options);
  });
}

function move(to: string, options: { readonly replace?: boolean }): void {
  const from = window.location.pathname;
  if (options.replace === true) {
    window.history.replaceState(null, "", to);
  } else {
    window.history.pushState(null, "", to);
  }
  // History writes don't fire browser events. Tell only the router's subscribers.
  notify();
  if (options.replace !== true && window.location.pathname !== from) {
    window.scrollTo(0, 0);
  }
}

/** A click the browser should handle itself: a new tab, a new window, a download or another site. */
function leftToBrowser(event: MouseEvent<HTMLAnchorElement>): boolean {
  const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
  const { target, origin } = event.currentTarget;
  return (
    modified ||
    event.button !== 0 ||
    (target !== "" && target !== "_self") ||
    origin !== window.location.origin
  );
}

/** A link to another page of the app. It is a real <a>, so opening in a new tab still works. */
export function Link({
  href,
  onClick,
  ...props
}: ComponentProps<"a"> & { href: string }): ReactNode {
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || leftToBrowser(event)) {
          return;
        }
        event.preventDefault();
        navigate(href);
      }}
    />
  );
}
