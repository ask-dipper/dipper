import { expect, it } from "bun:test";
import { guidePages } from "@dipper/core";
import { renderToStaticMarkup } from "react-dom/server";
import { Site, navigation, publicArticles } from "./site.tsx";

it("puts every article in the index once and keeps command annotations out of the site and search", async () => {
  const pages = await guidePages();
  const articles = publicArticles(pages);
  const expected = pages.map(({ name }) => name).toSorted();
  expect(articles.map(({ name }) => name).toSorted()).toEqual(expected);
  expect(navigation.flatMap((section) => section.names).toSorted()).toEqual(expected);
  expect(
    navigation.find((section) => section.title === "For developers")?.names.toSorted(),
  ).toEqual(
    pages
      .filter((page) => page.for === "developers")
      .map((page) => page.name)
      .toSorted(),
  );
  expect(JSON.stringify(articles)).not.toContain("app.add_answer");
  const html = renderToStaticMarkup(<Site articles={articles} name="build-an-app" />);
  expect(html).not.toContain("app.add_answer");
  expect(html).toContain("Add to app");
});

const OVERVIEW_PAGES = new Set([
  "welcome",
  "how-dipper-builds-a-pipeline",
  "access",
  "when-something-goes-wrong",
]);

it("opens each article with a paragraph and draws callouts as cards with an icon", async () => {
  const articles = publicArticles(await guidePages());
  for (const { name } of articles) {
    const doc = new DOMParser().parseFromString(
      renderToStaticMarkup(<Site articles={articles} name={name} />),
      "text/html",
    );
    expect(doc.querySelector("article h1 ~ :not(.audience)")?.tagName, name).toBe("P");
    const who = doc.querySelector("article .callout.who");
    expect(who?.textContent.startsWith("Who can do this:") ?? false, name).toBe(
      !OVERVIEW_PAGES.has(name),
    );
  }
  const html = renderToStaticMarkup(<Site articles={articles} name="trim-history" />);
  expect(html).toMatch(/<p class="callout warning"><svg[^>]*aria-hidden="true"/u);
  for (const [page, diagram] of [
    ["welcome", "vocabulary"],
    ["access", "access-gates"],
    ["charts", "chart-types"],
    ["freshness", "freshness"],
    ["build-an-app", "draft-lifecycle"],
    ["alerts", "alerts-vs-routines"],
    ["routines", "alerts-vs-routines"],
    ["how-dipper-builds-a-pipeline", "pipeline-stages"],
    ["spreadsheets", "workbook-flow"],
  ] as const) {
    const doc = new DOMParser().parseFromString(
      renderToStaticMarkup(<Site articles={articles} name={page} />),
      "text/html",
    );
    const figure = doc.querySelector(`article figure.diagram[data-diagram="${diagram}"]`);
    expect(
      figure?.querySelector("figcaption")?.textContent.trim().length ?? 0,
      page,
    ).toBeGreaterThan(0);
    expect(figure?.closest("p"), page).toBeNull();
  }
});

it("builds navigable pages without JavaScript, with a current page, working headings and links", async () => {
  const articles = publicArticles(await guidePages());
  const docs = new Map(
    articles.map(({ name, url, for: audience }) => {
      const doc = new DOMParser().parseFromString(
        renderToStaticMarkup(<Site articles={articles} name={name} />),
        "text/html",
      );
      // A direct link must identify developer instructions even with the index closed.
      expect(doc.querySelector("article .audience")?.textContent, url).toBe(
        audience === "developers" ? "For developers" : undefined,
      );
      return [url, doc] as const;
    }),
  );
  for (const [url, doc] of docs) {
    // Without the enhancement script a long mobile index must not push
    // the article off screen. It can still be opened with the native summary.
    expect(doc.querySelector("details:not([open]) summary"), url).not.toBeNull();
    expect(doc.querySelectorAll("main h1"), url).toHaveLength(1);
    expect(doc.querySelector('nav [aria-current="page"]')?.getAttribute("href"), url).toBe(url);
    expect(doc.querySelectorAll("article h2").length, url).toBeGreaterThan(0);
    const ids = Array.from(doc.querySelectorAll("[id]"), (node) => node.id);
    expect(new Set(ids).size, url).toBe(ids.length);
    for (const link of doc.querySelectorAll("a[href]")) {
      const href = link.getAttribute("href") ?? "";
      if (href.startsWith("https://")) {
        continue;
      }
      const [page = "", anchor] = href.split("#");
      const target = docs.get(page === "" ? url : page);
      const works =
        target !== undefined && (anchor === undefined || target.getElementById(anchor) !== null);
      expect(works, `${url}: ${href}`).toBe(true);
    }
  }
});
