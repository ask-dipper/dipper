import { isDerived, type App, type Component } from "@dipper/contracts";

export function friendlyName(name: string): string {
  const words = name.replaceAll(/[_-]+/gu, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
function fields(app: App, card: Component): string[] {
  if (card.type === "kpi" && "field" in card) {
    return [card.field];
  }
  if ("y" in card && Array.isArray(card.y)) {
    return card.y;
  }
  if (!("dataset" in card)) {
    return [];
  }
  const data = app.datasets?.[card.dataset];
  return data !== undefined && !isDerived(data) ? (data.measures ?? []) : [];
}
function kind(card: Component): string {
  if (card.type === "kpi") {
    return "KPI";
  }
  if (card.type === "markdown") {
    return "Text";
  }
  return friendlyName(card.type) + ("y" in card ? " chart" : "");
}
function timeGroup(app: App, card: Component): string {
  if (!("dataset" in card)) {
    return "";
  }
  const data = app.datasets?.[card.dataset];
  if (data === undefined || isDerived(data)) {
    return "";
  }
  const period = data.timeDimension?.granularity;
  return (
    (period === undefined ? "" : ` by ${period}`) +
    (data.compare === true ? " with a comparison period" : "")
  );
}

/** Only the measures this person can query supply titles, even for an app shared more widely. */
export function cardText(
  app: App,
  card: Component,
  metrics: ReadonlyMap<string, string>,
): { title: string; definition: string } {
  const named = fields(app, card).flatMap((field) => metrics.get(`metric:${field}`) ?? []);
  const label = new Intl.ListFormat("en").format(named);
  const title = card.title ?? (label === "" ? friendlyName(card.id) : label);
  const description =
    label === "" ? kind(card) : `${kind(card)} showing ${label}${timeGroup(app, card)}`;
  return { title, definition: `${description} in ${app.title}.` };
}
