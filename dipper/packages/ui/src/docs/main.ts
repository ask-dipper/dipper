// Only enhancements run in the browser. The article and links are plain HTML.
import "@fontsource-variable/plus-jakarta-sans";
import { searchDocs } from "@dipper/core/browser";
import { isShortcut, searchKeys } from "../client/navigation/keys.ts";
import { setMode, startMode } from "../client/theme/mode.ts";
import type { Article } from "./site.tsx";
import "./styles.css";

declare const __ARTICLES__: Article[];
declare const __START__: { title: string; names: string[] };
const articles = __ARTICLES__;
const start = __START__;

function setupMode(button: HTMLButtonElement): void {
  startMode();
  const dark = () => document.documentElement.classList.contains("dark");
  const sync = () => {
    button.setAttribute("aria-pressed", String(dark()));
  };
  new MutationObserver(sync).observe(document.documentElement, { attributeFilter: ["class"] });
  sync();
  button.hidden = false;
  button.addEventListener("click", () => {
    setMode(dark() ? "light" : "dark");
  });
}

function setupMenu(menu: HTMLDetailsElement): void {
  const toggle = menu.querySelector("summary");
  if (!toggle) {
    return;
  }
  let compact: boolean | undefined;
  const resize = () => {
    // The same container query that unpins the index makes it a disclosure.
    const next = getComputedStyle(menu).position !== "sticky";
    if (compact === next) {
      return;
    }
    compact = next;
    menu.open = !compact;
    const current = menu.querySelector<HTMLElement>('[aria-current="page"]');
    if (menu.open && current) {
      // Leave room for nearby links and for labels to wrap as the font loads.
      // Scroll only the index, so a deep link keeps its position in the article.
      menu.scrollTop = current.offsetTop - menu.clientHeight / 2;
    }
  };
  resize();
  new ResizeObserver(resize).observe(menu);
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && compact === true) {
      menu.open = false;
      toggle.focus();
    }
  });
}

function activeSection(headings: Element[]): number {
  // The browser aligns links with this inset, which scales with the reader’s text size.
  const top = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
  if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1) {
    // Several headings can share the last scroll position. Keep the one the
    // reader chose, unless they've scrolled past it. Allow for pixel rounding.
    const target = headings.findIndex(
      (heading) => heading.matches(":target") && heading.getBoundingClientRect().top >= top - 1,
    );
    if (target !== -1) {
      return target;
    }
    if (window.scrollY > 0) {
      return headings.length - 1;
    }
  }
  return Math.max(
    0,
    headings.findLastIndex((heading) => heading.getBoundingClientRect().top <= top + 1),
  );
}

function setupOutline(): void {
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>(".article-outline a"));
  const headings = Array.from(document.querySelectorAll("article h2, article h3"));
  function highlight(): void {
    const current = links[activeSection(headings)];
    for (const link of links) {
      if (link === current) {
        link.setAttribute("aria-current", "location");
      } else {
        link.removeAttribute("aria-current");
      }
    }
  }
  highlight();
  window.addEventListener("hashchange", highlight);
  window.addEventListener("scroll", highlight, { passive: true });
  window.addEventListener("resize", highlight);
}

function searchLink({ url, title, for: audience }: Article): HTMLAnchorElement {
  const link = document.createElement("a");
  link.href = url;
  link.textContent = title;
  if (audience === "developers") {
    const label = document.createElement("small");
    label.textContent = "For developers";
    link.append(label);
  }
  return link;
}

function navigateResults(
  event: KeyboardEvent,
  input: HTMLInputElement,
  results: HTMLElement,
): void {
  const links = Array.from(results.querySelectorAll("a"));
  const current = links.findIndex((link) => link === event.target);
  if (event.key === "Enter" && event.target === input && results.hidden === false) {
    links[0]?.click();
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const next = current + (event.key === "ArrowDown" ? 1 : -1);
    (links[next] ?? input).focus();
  }
}

function showResults(query: string, results: HTMLElement): string {
  const matches =
    query === "" ? articles.slice(0, start.names.length) : searchDocs(articles, query).slice(0, 8);
  const label = document.createElement("p");
  label.textContent = query === "" ? start.title : "Search results";
  const count = matches.length;
  if (count === 0) {
    label.textContent = "No articles found. Try a different word.";
  }
  results.replaceChildren(label, ...matches.map(searchLink));
  return count === 0
    ? label.textContent
    : `${String(count)} ${count === 1 ? "result" : "results"} shown.`;
}

function setupSearch(search: HTMLElement): void {
  const input = search.querySelector("input");
  const results = search.querySelector<HTMLElement>(".results");
  const status = search.querySelector('[role="status"]');
  const shortcut = search.querySelector("kbd");
  if (!input || !results || !status || !shortcut) {
    return;
  }
  shortcut.textContent = searchKeys();
  search.hidden = false;
  const close = () => {
    results.hidden = true;
    status.textContent = "";
  };
  const update = () => {
    status.textContent = showResults(input.value.trim(), results);
    results.hidden = false;
  };
  input.addEventListener("input", update);
  input.addEventListener("focus", update);
  input.addEventListener("click", update);
  search.addEventListener("focusout", (event) => {
    if (!(event.relatedTarget instanceof Node) || !search.contains(event.relatedTarget)) {
      close();
    }
  });
  search.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      input.value = "";
      input.focus();
      close();
    } else {
      navigateResults(event, input, results);
    }
  });
  document.addEventListener("keydown", (event) => {
    if (isShortcut(event, "k")) {
      event.preventDefault();
      if (event.target === input) {
        update();
      } else {
        input.focus();
      }
    }
  });
}

const menu = document.querySelector("details");
const search = document.querySelector("search");
const mode = document.querySelector("header button");
if (menu && search && mode instanceof HTMLButtonElement) {
  setupMenu(menu);
  setupMode(mode);
  setupSearch(search);
  setupOutline();
}
