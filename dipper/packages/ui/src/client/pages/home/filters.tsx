// Shared controls use the same input schema, permissions and option source as the app.
// Overrides stay on the one widget until that person chooses to follow Home again.
import {
  inputLabel,
  listed,
  startValue,
  type HomeBinding,
  type HomeComponent,
  type Input,
} from "@dipper/core/browser";
import { SlidersHorizontalIcon, XIcon } from "lucide-react";
import { useCallback, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { useLoad } from "../../data/load.ts";
import { summary } from "../../inputs/filter-state.ts";
import { PageProvider } from "../../page.ts";
import { Loaded } from "../../states/loaded.tsx";
import { LoadingLine } from "../../states/skeleton.tsx";
import { BAR } from "./attention.tsx";
import { useDesk, type Desk } from "./desk.ts";

interface Control {
  readonly name: string;
  readonly input: Input;
  readonly item: HomeComponent;
  readonly binding: HomeBinding;
  readonly shared: boolean;
}

function controls(desk: Desk, only?: string): Control[] {
  const found = new Map<string, Control>();
  for (const binding of desk.desktop.bindings) {
    if (only !== undefined && binding.id !== only) {
      continue;
    }
    const item = desk.desktop.layout.items.find((row) => row.id === binding.id);
    if (item?.kind !== "component") {
      continue;
    }
    for (const [name, input] of Object.entries(binding.inputs)) {
      if (only !== undefined || binding.shared.includes(name)) {
        found.set(name, { name, input, item, binding, shared: only === undefined });
      }
    }
  }
  return [...found.values()];
}

function unaffected(desk: Desk, name: string): string[] {
  const {
    desktop: { bindings, layout },
  } = desk;
  const skipped = bindings.filter((each) => {
    const item = layout.items.find((row) => row.id === each.id);
    return (
      !each.shared.includes(name) ||
      (item?.kind === "component" && Object.hasOwn(item.inputs ?? {}, name))
    );
  });
  return [
    ...(layout.items.some((tile) => tile.kind === "number") ? ["number widgets"] : []),
    ...skipped.map((each) => each.title),
  ];
}

function useField({ name, input, item, binding, shared }: Control) {
  const { app, component, id } = item;
  const { api, edit, desktop } = useDesk();
  // Open the app controls, including the calendar, alongside the widget data on first use.
  const source = useLoad(
    useCallback(
      async () =>
        Promise.all([api.getHomeWidget(app, component), import("../../inputs/filter-control.tsx")]),
      [api, app, component],
    ),
  );
  const chosen = shared ? desktop.layout.filters : (item.inputs ?? {});
  const custom = Object.hasOwn(chosen, name);
  const values = shared ? chosen : binding.values;
  const value = Object.hasOwn(values, name) ? values[name] : shared ? null : startValue(input);
  const change = (next: unknown): void => {
    const inputs =
      next === undefined
        ? Object.fromEntries(Object.entries(chosen).filter(([key]) => key !== name))
        : { ...chosen, [name]: next };
    edit({ op: "filter", inputs, ...(shared ? {} : { id }) });
  };
  return { change, source, values, value, custom };
}
function Field(props: Control): ReactNode {
  const { name, input, shared } = props;
  const desk = useDesk();
  const { api, calendar } = desk;
  const { change, source, values, value, custom } = useField(props);
  const ignored = shared ? unaffected(desk, name) : [];
  if (calendar.state !== "loaded") {
    return <LoadingLine />;
  }
  const label = inputLabel(name, input);
  return (
    <div className="flex flex-col items-start gap-1.5">
      <Loaded load={source} tile={{ skeleton: <LoadingLine />, compact: true }}>
        {([loaded, { FilterControl }]) => (
          <PageProvider
            value={{
              ...calendar.value,
              api,
              app: loaded,
              inputs: values,
              slotMap: {},
              datasets: new Map(),
            }}
          >
            <div className="flex flex-wrap items-center gap-2">
              <FilterControl
                name={name}
                input={input}
                value={value}
                resettable={false}
                beside
                onChange={(_name, next) => {
                  change(next);
                }}
              />
              {custom ? (
                <button
                  type="button"
                  className="rounded-control px-1 py-1 text-caption text-fg-2 hover:bg-hover"
                  aria-label={`Reset ${label}`}
                  onClick={() => {
                    change(undefined);
                  }}
                >
                  {shared ? "App defaults" : "Follow Home"}
                </button>
              ) : null}
            </div>
          </PageProvider>
        )}
      </Loaded>
      {ignored.length ? (
        <p className="text-caption text-fg-3">Doesn’t change {listed(ignored)}.</p>
      ) : null}
    </div>
  );
}

function FilterPanel({ fields }: { readonly fields: Control[] }): ReactNode {
  const { desktop, edit } = useDesk();
  return (
    <PopoverContent
      aria-label="App filters"
      side="top"
      sideOffset={12}
      align="start"
      className="flex max-h-[65vh] w-84 max-w-[calc(100vw-1rem)] flex-col gap-4 overflow-y-auto"
    >
      <h2 className="text-body font-semibold">App filters</h2>
      {fields.map((field) => (
        <Field {...field} key={field.name} />
      ))}
      {Object.keys(desktop.layout.filters).length > 0 ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            edit({ op: "filter", inputs: {} });
          }}
        >
          Use app defaults
        </Button>
      ) : null}
    </PopoverContent>
  );
}

export function HomeFilters(): ReactNode {
  const desk = useDesk();
  const fields = controls(desk);
  if (!fields.length) {
    return null;
  }
  const saved = desk.desktop.layout.filters;
  const active = fields.filter(({ name }) => Object.hasOwn(saved, name));
  const [first] = active;
  const label =
    first === undefined
      ? "App filters"
      : `${inputLabel(first.name, first.input)} · ${summary(first.input, saved[first.name])}`;
  return (
    <Popover>
      <PopoverTrigger className={`${BAR} max-w-[min(45%,16rem)] border`}>
        <SlidersHorizontalIcon aria-hidden="true" />
        <span className="truncate">{label}</span>
        {active.length > 1 ? ` +${String(active.length - 1)}` : null}
      </PopoverTrigger>
      <FilterPanel fields={fields} />
    </Popover>
  );
}

export function WidgetFilters({ id }: { readonly id: string }): ReactNode {
  const desk = useDesk();
  const fields = controls(desk, id);
  const binding = desk.desktop.bindings.find((each) => each.id === id);
  const labels = new Map(controls(desk).map(({ name, input }) => [name, inputLabel(name, input)]));
  return (
    <div className="flex flex-col items-start gap-4">
      <p className="text-label text-fg-2">
        Changes here apply only to {binding?.title ?? "this widget"}.
      </p>
      {!fields.length ? <p className="text-body">This widget has no adjustable filters.</p> : null}
      {fields.map((field) => (
        <Field {...field} key={field.name} />
      ))}
      {binding !== undefined && binding.ignored.length > 0 ? (
        <p className="text-label text-fg-2">
          Doesn’t follow {listed(binding.ignored.map((name) => labels.get(name) ?? name))}.
        </p>
      ) : null}
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          desk.edit({ op: "filter", id, inputs: {} });
        }}
      >
        <XIcon />
        Clear widget overrides
      </Button>
    </div>
  );
}
