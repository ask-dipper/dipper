// Reuse the published component, including custom code, tooltips, comparisons and retries.
// Restrict the page to that component before planning reads, so other cards never query Cube.
import {
  inputLabel,
  placedComponents,
  type App,
  type Component,
  type HomeBinding,
  type HomeComponent,
} from "@dipper/core/browser";
import { SlidersHorizontalIcon } from "lucide-react";
import { memo, useCallback, useMemo, type CSSProperties, type ReactNode } from "react";
import { useAppPage, type AppViewProps } from "../../app-view/app-view.tsx";
import { DrawnProvider } from "../../components/draw-in.tsx";
import { ComponentView } from "../../components/kinds/component.tsx";
import { CustomCardsProvider } from "../../components/kinds/custom/context.ts";
import { useLoad } from "../../data/load.ts";
import type { ChangeInput } from "../../data/use-inputs.ts";
import { summary } from "../../inputs/filter-state.ts";
import { PageProvider } from "../../page.ts";
import { Loaded } from "../../states/loaded.tsx";
import { LoadingLine } from "../../states/skeleton.tsx";
import { TileError } from "../../states/tile-states.tsx";
import { useDark } from "../../theme/mode.ts";
import { useDesk } from "./desk.ts";
import { TILE_TITLE, Why } from "./home-metrics.tsx";

interface CardProps extends AppViewProps {
  readonly component: Component;
  readonly binding: HomeBinding;
  readonly change: ChangeInput;
}

function alone(source: App, component: Component): App {
  const { document, ...app } = source;
  return { ...app, layout: { fill: component } };
}

const Card = memo(function Card(props: CardProps): ReactNode {
  const { app, component, binding, theme, change } = props;
  const tile = useMemo(() => alone(app, component), [app, component]);
  const page = useAppPage({ ...props, app: tile }, binding.values);
  const dark = useDark();
  const chart = dark ? theme.chart.dark : theme.chart.light;
  const colors: CSSProperties = chart;
  const cards = useMemo(() => ({ change, chart }), [change, chart]);
  return (
    <div data-interactive="" className="min-h-0 min-w-0 flex-1 cursor-auto" style={colors}>
      <PageProvider value={{ ...page, embedded: true }}>
        <CustomCardsProvider value={cards}>
          <DrawnProvider>
            <ComponentView component={component} />
          </DrawnProvider>
        </CustomCardsProvider>
      </PageProvider>
    </div>
  );
});

function question({ title, inputs, values }: HomeBinding, app: App): string {
  const filters = Object.entries(inputs).map(([name, input]) => {
    const value = Object.hasOwn(values, name)
      ? values[name]
      : (input.rule ?? input.default ?? null);
    return `${inputLabel(name, input)} is ${summary(input, value)}`;
  });
  return `What explains ${title} in ${app.title} (${app.id})? ${filters.join(". ")}`;
}

function Heading({
  binding,
  item,
  app,
}: {
  readonly binding: HomeBinding;
  readonly item: HomeComponent;
  readonly app: App;
}): ReactNode {
  const { desktop, show, launch } = useDesk();
  const own = Object.keys(item.inputs ?? {}).length > 0;
  const filters = Object.keys(binding.inputs).length > 0;
  const title = binding.title;
  return (
    <div className="flex min-h-6 shrink-0 items-center gap-1.5 pr-6">
      <button
        type="button"
        className={TILE_TITLE}
        title={`Open ${app.title} with these filters`}
        onClick={() => {
          launch({ kind: "app", target: item.app, id: item.id }, binding.values);
        }}
      >
        {title}
      </button>
      <span className="ml-auto" />
      <Why question={question(binding, app)} />
      {desktop.canSave && filters ? (
        <button
          type="button"
          className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center gap-1 rounded-chip px-1 text-caption text-fg-2 hover:bg-hover"
          aria-label={`Filters for ${title}`}
          title={own ? "Uses its own filters" : "Widget filters"}
          onClick={() => {
            show({ kind: "inputs", id: item.id });
          }}
        >
          <SlidersHorizontalIcon className="size-3.5" aria-hidden="true" />
          {own ? <span className="desk-own">Custom</span> : null}
        </button>
      ) : null}
    </div>
  );
}

interface WidgetProps {
  readonly item: HomeComponent;
}
function WidgetBody({
  item,
  app,
  binding,
}: {
  readonly item: HomeComponent;
  readonly app: App;
  readonly binding: HomeBinding;
}): ReactNode {
  const { api, calendar, desktop, edit, theme } = useDesk();
  const component = useMemo(
    () => placedComponents(app).find((row) => row.component.id === item.component)?.component,
    [app, item.component],
  );
  if (!component) {
    return <TileError compact message="This widget is no longer in the app." />;
  }
  const change: ChangeInput = (name, value) => {
    if (desktop.canSave && Object.hasOwn(binding.inputs, name)) {
      edit({ op: "filter", id: item.id, inputs: { ...item.inputs, [name]: value } });
    }
  };
  return (
    <>
      <Heading binding={binding} item={item} app={app} />
      {binding.problem !== undefined ? (
        <TileError compact message={binding.problem} />
      ) : (
        <Loaded load={calendar} tile={{ skeleton: <LoadingLine />, compact: true }}>
          {(clock) => (
            <Loaded load={theme} tile={{ skeleton: <LoadingLine />, compact: true }}>
              {(colors) => (
                <Card
                  {...clock}
                  app={app}
                  component={component}
                  binding={binding}
                  change={change}
                  api={api}
                  theme={colors}
                />
              )}
            </Loaded>
          )}
        </Loaded>
      )}
    </>
  );
}

export default function AppWidget({ item }: WidgetProps): ReactNode {
  const { api, desktop, revision } = useDesk();
  const { app, component, id } = item;
  const binding = desktop.bindings.find((each) => each.id === id);
  const load = useLoad(
    useCallback(async () => api.getHomeWidget(app, component), [api, app, component]),
    { again: revision },
  );
  return (
    <Loaded load={load} tile={{ skeleton: <LoadingLine />, compact: true }}>
      {(source) =>
        binding === undefined ? (
          <p className="text-body text-fg-2">Waiting for widget settings…</p>
        ) : (
          <WidgetBody item={item} app={source} binding={binding} />
        )
      }
    </Loaded>
  );
}
