// A deck's PowerPoint file, read back as the parts PowerPoint opens.
import { expect, it } from "bun:test";
import type {
  DatasetResult,
  ImageElement,
  ShapeElement,
  Slide,
  SlideComponent,
  SlideTheme,
} from "@dipper/contracts";
import { buildSlidesPptx, type DeckReads } from "./deck.ts";

const at = { x: 100, y: 100, w: 400, h: 200 };

const RESULT: DatasetResult = {
  columns: [
    { name: "orders.status", title: "Status", type: "string" },
    { name: "orders.count", title: "Orders", type: "number", aggType: "count" },
    { name: "orders.refunds", title: "Refunds", type: "number", aggType: "count" },
    { name: "orders.average", title: "Average", type: "number", aggType: "avg" },
  ],
  current: {
    rows: [
      { "orders.status": "paid", "orders.count": 9, "orders.refunds": 2, "orders.average": 4 },
      { "orders.status": "open", "orders.count": 5, "orders.refunds": -1, "orders.average": 3 },
    ],
    dates: null,
    truncated: false,
  },
  comparison: null,
  note: null,
};

/** The file's text. Its parts aren't compressed, so each is readable as it is. */
function fileOf(elements: Slide["elements"], reads: Partial<DeckReads> = {}): string {
  const deck = { version: 1 as const, slides: [{ id: "s1", elements }] };
  const bytes = buildSlidesPptx(deck, { results: { orders: RESULT }, ...reads });
  return Buffer.from(bytes).toString("utf8");
}

const BY_STATUS = { dataset: "orders", x: "orders.status" };
const chart = (component: SlideComponent): string =>
  fileOf([{ id: "chart", kind: "component", at, component }]);

const image = (set: Partial<ImageElement>, dataUrl?: string): string =>
  fileOf([{ id: "logo", kind: "image", at, alt: "Logo", ...set }], {
    ...(dataUrl === undefined ? {} : { images: { logo: { id: "logo", name: "logo", dataUrl } } }),
  });

const shape = (set: Partial<ShapeElement>): string =>
  fileOf([{ id: "mark", kind: "shape", at, shape: "rect", ...set }]);

/** The start of a PNG, which says its size. */
function png(width: number, height: number): string {
  const head = Buffer.from("89504e470d0a1a0a0000000d49484452000000000000000008060000", "hex");
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  return `data:image/png;base64,${head.toString("base64")}`;
}

it("stacks only what adds up, and takes shares only of values above zero, as the page does", () => {
  const y = ["orders.count", "orders.refunds"];
  expect(chart({ ...BY_STATUS, type: "stacked_bar", y })).toContain('<c:grouping val="stacked"/>');
  const averages = { y: ["orders.count", "orders.average"] };
  expect(chart({ ...BY_STATUS, type: "stacked_bar", ...averages })).toContain(
    '<c:grouping val="clustered"/>',
  );
  const area = chart({ ...BY_STATUS, type: "stacked_area", ...averages });
  expect(area).toContain("<c:lineChart>");
  expect(area).not.toContain("<c:areaChart>");
  const shares = chart({ ...BY_STATUS, type: "stacked_bar", percent: true, y });
  expect(shares).toContain('<c:grouping val="stacked"/>');
  expect(shares).not.toContain('formatCode="0%"');
});

it("puts a horizontal chart's first category at the top, and its values along the bottom", () => {
  const upright = chart({ ...BY_STATUS, type: "bar", y: ["orders.count"] });
  expect(upright).not.toContain('<c:orientation val="maxMin"/>');
  const [names = "", values = ""] = chart({
    ...BY_STATUS,
    type: "bar",
    horizontal: true,
    y: ["orders.count"],
  }).split("<c:valAx>");
  expect(names).toContain('<c:orientation val="maxMin"/>');
  expect(values).toContain('<c:crosses val="max"/>');
});

it("leaves out characters that no XML file can hold", () => {
  const text = fileOf([{ id: "say", kind: "text", at, content: "One\u000btwo\u0000\uD800 <3 😀" }]);
  expect(text).toContain("<a:t>One two   &lt;3 😀</a:t>");
});

it("fits a picture in its box without stretching it, or fills the box and crops it", () => {
  const square = png(50, 50);
  const contained = image({ asset: "logo" }, square);
  // 200 px square, in the middle of a box 400 px wide.
  expect(contained).toContain(
    '<a:off x="1524000" y="762000"/><a:ext cx="1524000" cy="1524000"/></a:xfrm><a:prstGeom',
  );
  const covered = image({ asset: "logo", fit: "cover" }, square);
  expect(covered).toContain('<a:srcRect l="0" t="25000" r="0" b="25000"/>');
  expect(covered).toContain('<a:ext cx="3048000" cy="1524000"/></a:xfrm><a:prstGeom');
});

it("reads the size of a JPEG and of an SVG", () => {
  const jpeg = Buffer.from("ffd8ffe000040000ffc0000b080064003201011100", "hex");
  const narrow = '<a:ext cx="762000" cy="1524000"/></a:xfrm><a:prstGeom';
  expect(image({ asset: "logo" }, `data:image/jpeg;base64,${jpeg.toString("base64")}`)).toContain(
    narrow,
  );
  const svg = Buffer.from('<svg viewBox="0 0 50 100"></svg>').toString("base64");
  expect(image({ asset: "logo" }, `data:image/svg+xml;base64,${svg}`)).toContain(narrow);
});

it("reads an SVG written out in its address, with a percent sign of its own", () => {
  const svg = "<svg width='100%' viewBox='0 0 9 9'/>";
  for (const type of [";utf8", ";charset=utf-8", ""]) {
    expect(image({ src: `data:image/svg+xml${type},${svg}` })).toContain(svg);
  }
  const text = "<svg width='100%'><text>Über — 日本</text></svg>";
  const encoded = text.replace("<svg", "%3Csvg").replace("Ü", "%C3%9C");
  expect(image({ src: `data:image/svg+xml,${encoded}` })).toContain(text);
});

it("draws a line as thin as the page does, and keeps a shape's transparency", () => {
  const line = shape({ shape: "line", stroke: "#112233", strokeWidth: 4 });
  // 4 px tall, halfway down its box.
  expect(line).toContain('<a:off x="762000" y="1508760"/><a:ext cx="3048000" cy="30480"/>');
  expect(line).toContain('<a:solidFill><a:srgbClr val="112233"/></a:solidFill><a:ln><a:noFill/>');
  expect(shape({ fill: "#112233", opacity: 0.4 })).toContain(
    '<a:srgbClr val="112233"><a:alpha val="40000"/></a:srgbClr>',
  );
});

it("writes a text in the font of its own", () => {
  const words = { id: "say", kind: "text", at, content: "Hello" } as const;
  expect(fileOf([{ ...words, font: "Georgia" }])).toContain('<a:latin typeface="Georgia"/>');
  expect(fileOf([words])).not.toContain("Georgia");
});

it("writes a KPI's value, a table and an axis in the deck's number font, when it names one", () => {
  const kpi: SlideComponent = { type: "kpi", dataset: "orders", field: "orders.count" };
  const table: SlideComponent = { type: "table", dataset: "orders" };
  const bars: SlideComponent = { ...BY_STATUS, type: "bar", y: ["orders.count"] };
  for (const component of [kpi, table, bars]) {
    const slides = [
      { id: "s1", elements: [{ id: "c", kind: "component" as const, at, component }] },
    ];
    const write = (theme: SlideTheme): string =>
      Buffer.from(
        buildSlidesPptx({ version: 1, theme, slides }, { results: { orders: RESULT } }),
      ).toString("utf8");
    expect(write({ numberFont: "JetBrains Mono:wght@400" })).toContain('typeface="JetBrains Mono"');
    expect(write({})).not.toContain("JetBrains Mono");
  }
});

it("writes a title bold unless it says otherwise, and keeps other text as it was", () => {
  const words = { id: "say", kind: "text", at, content: "Hello" } as const;
  expect(fileOf([{ ...words, role: "title" }])).toContain(' b="1"');
  expect(fileOf([{ ...words, role: "title", bold: false }])).not.toContain(' b="1"');
  expect(fileOf([{ ...words, role: "heading" }])).toContain(' b="1"');
  expect(fileOf([{ ...words, role: "body" }])).not.toContain(' b="1"');
});

it("writes the footer and slide numbers in the theme's size and color", () => {
  const slides = ["s1", "s2"].map((id) => ({ id, elements: [] }));
  const write = (theme: SlideTheme): string =>
    Buffer.from(
      buildSlidesPptx(
        { version: 1, slides, theme: { footer: "Acme", showSlideNumbers: true, ...theme } },
        { results: {} },
      ),
    ).toString("utf8");
  const styled = write({ footerSize: 20, footerColor: "#123456" });
  expect(styled.match(/sz="1200"[^>]*><a:solidFill><a:srgbClr val="123456"/gu)).toHaveLength(2);
  const plain = write({ muted: "#545b69" });
  expect(plain.match(/sz="950"[^>]*><a:solidFill><a:srgbClr val="545B69"/giu)).toHaveLength(2);
});
