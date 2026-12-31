// Static HTML: the index, section links and articles work even without the search script.
import type { GuidePage } from "@dipper/core";
import { Moon, Search, Sun, TriangleAlert, Users } from "lucide-react";
import { useId, type ReactNode } from "react";
import Markdown, { defaultUrlTransform, type Components, type ExtraProps } from "react-markdown";
import { Bird } from "../client/brand/bird.tsx";
import { DiagramFigure, diagramIdOf } from "./diagrams/index.tsx";

export const navigation = [
  {
    title: "Get started",
    names: ["welcome", "sign-in", "ask-a-question", "home", "phone", "chat-settings"],
  },
  {
    title: "Explore your data",
    names: ["metrics", "charts", "us-maps", "investigate-a-change", "notebooks", "freshness"],
  },
  {
    title: "Apps and spreadsheets",
    names: [
      "use-an-app",
      "build-an-app",
      "custom-components",
      "custom-component-sdk",
      "custom-apps",
      "custom-app-sdk",
      "custom-code-packages",
      "hubs",
      "share-an-app",
      "spreadsheets",
      "slides",
    ],
  },
  {
    title: "Automate and connect",
    names: ["inbox", "alerts", "routines", "skills", "mcp-servers", "external-chat", "terminal"],
  },
  {
    title: "Notes and lineage",
    names: ["what-dipper-knows", "events", "notes", "sources"],
  },
  {
    title: "Your workspace",
    names: ["access", "workspace-settings", "how-dipper-builds-a-pipeline", "runs-and-the-queue"],
  },
  {
    title: "For developers",
    names: [
      "browse-data",
      "connect-a-tool",
      "google-sheets",
      "build-a-connector",
      "load-data",
      "load-history",
      "schedules",
      "shape-tables",
      "snapshots",
      "seeds",
      "make-it-chartable",
      "when-something-goes-wrong",
      "adopt-copied-history",
      "trim-history",
      "remove-a-source",
    ],
  },
];

const order = navigation.flatMap((section) => section.names);
const urlFor = (name: string): string => (name === "welcome" ? "index.html" : `${name}.html`);

/** Only these fields leave the build machine, including in the search index. */
export function publicArticles(pages: readonly GuidePage[]): Article[] {
  return pages
    .map(({ name, title, text, for: audience }) => ({
      name,
      title,
      text,
      for: audience,
      url: urlFor(name),
    }))
    .sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
}

export type Article = Omit<GuidePage, "commands"> & { readonly url: string };

function Header() {
  return (
    <header>
      <div>
        <a className="brand" href={urlFor("welcome")} aria-label="Dipper Docs">
          <Bird size={35} />
          Dipper<span>Docs</span>
        </a>
        <search hidden>
          <Search size={17} aria-hidden="true" />
          <input
            aria-label="Search docs"
            placeholder="Search docs"
            aria-keyshortcuts="Meta+K Control+K"
            type="search"
            autoComplete="off"
          />
          <kbd aria-hidden="true" />
          <div role="status" className="sr-only" />
          <div className="results" hidden />
        </search>
        <div className="actions">
          <a href="https://github.com/ask-dipper/dipper">GitHub</a>
          <button type="button" hidden aria-label="Dark mode" aria-pressed="false">
            <Moon size={17} aria-hidden="true" />
            <Sun size={17} aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}

function Index({ current, articles }: { current: string; articles: Map<string, Article> }) {
  return (
    <details>
      <summary>Browse docs</summary>
      <nav aria-label="All articles">
        {navigation.map(({ title, names }) => (
          <section key={title}>
            <h2>{title}</h2>
            {names.map((name) => (
              <a
                key={name}
                href={urlFor(name)}
                aria-current={name === current ? "page" : undefined}
              >
                {articles.get(name)?.title}
              </a>
            ))}
          </section>
        ))}
      </nav>
    </details>
  );
}

function anchor(title: ReactNode): string {
  if (typeof title !== "string") {
    throw new Error("Docs section headings need plain text for their links.");
  }
  return title.toLowerCase().replaceAll(" ", "-").replaceAll("?", "");
}
/** A paragraph that starts with one of these bold labels is drawn as a card (concept/guide.md). */
const CALLOUTS = [
  { label: "Who can do this:", kind: "who", Icon: Users },
  { label: "Warning:", kind: "warning", Icon: TriangleAlert },
];

function diagramOf(node: ExtraProps["node"]) {
  const children = node?.children ?? [];
  const [only] = children.length === 1 ? children : [];
  if (only?.type !== "element" || only.tagName !== "img") {
    return undefined;
  }
  const id = typeof only.properties.src === "string" ? diagramIdOf(only.properties.src) : undefined;
  if (id === undefined) {
    return undefined;
  }
  const caption = typeof only.properties.alt === "string" ? only.properties.alt : "";
  return { id, caption };
}

const paragraph: Components["p"] = ({ children, node }) => {
  const diagram = diagramOf(node);
  if (diagram !== undefined) {
    return <DiagramFigure id={diagram.id} caption={diagram.caption} />;
  }
  const [first] = node?.children ?? [];
  const [label] = first?.type === "element" && first.tagName === "strong" ? first.children : [];
  const callout = CALLOUTS.find(
    ({ label: text }) => label?.type === "text" && label.value === text,
  );
  if (callout === undefined) {
    return <p>{children}</p>;
  }
  return (
    <p className={`callout ${callout.kind}`}>
      <callout.Icon aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
};

const components = (audience: Article["for"]): Components => ({
  p: paragraph,
  h1: ({ children }) => (
    <>
      <h1>{children}</h1>
      {audience === "developers" && <p className="audience">For developers</p>}
    </>
  ),
  h2: ({ children }) => <h2 id={anchor(children)}>{children}</h2>,
  h3: ({ children }) => <h3 id={anchor(children)}>{children}</h3>,
  a: ({ children, href }) => (
    <a href={href?.replace(/^([a-z0-9-]+)\.md(?=#|$)/u, (_, name: string) => urlFor(name))}>
      {children}
    </a>
  ),
});

function Outline({ text }: { text: string }) {
  const headings = [...text.matchAll(/^(#{2,3}) (.+)$/gmu)];
  return (
    <nav className="article-outline" aria-label="On this page">
      <h2>On this page</h2>
      {headings.map(([, level, title = ""]) => (
        <a key={title} href={`#${anchor(title)}`} className={level === "###" ? "sub" : undefined}>
          {title}
        </a>
      ))}
    </nav>
  );
}

export function Site({
  articles,
  name,
}: {
  articles: readonly Article[];
  name: string;
}): ReactNode {
  const id = useId();
  const byName = new Map(articles.map((article) => [article.name, article]));
  const article = byName.get(name);
  if (article === undefined) {
    throw new Error(`Unknown article: ${name}`);
  }
  const index = order.indexOf(name);
  const next = byName.get(order[index + 1] ?? "");
  const previous = byName.get(order[index - 1] ?? "");
  return (
    <>
      <a className="skip" href={`#${id}`}>
        Skip to article
      </a>
      <Header />
      <div className="layout">
        <Index current={name} articles={byName} />
        <main id={id} tabIndex={-1}>
          <article>
            <Markdown
              skipHtml
              urlTransform={(url) =>
                diagramIdOf(url) !== undefined ? url : defaultUrlTransform(url)
              }
              components={components(article.for)}
            >
              {article.text}
            </Markdown>
          </article>
          <nav className="related" aria-label="More articles">
            {previous && (
              <a rel="prev" href={previous.url}>
                <span>Previous</span>
                {previous.title}
              </a>
            )}
            {next && (
              <a rel="next" href={next.url}>
                <span>Next</span>
                {next.title}
              </a>
            )}
          </nav>
        </main>
        <Outline text={article.text} />
      </div>
    </>
  );
}
