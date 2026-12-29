import { acceptsSegments, type App, type FilterPicker } from "@dipper/core/browser";
import { PlusIcon } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import { useEdit, type SendOp } from "../data/app-edit.ts";
import { useLoad } from "../data/load.ts";
import { usePage } from "../page.ts";
import { useWording } from "../wording/level.tsx";
import { COMPONENTS } from "../wording/components.ts";

export function AddSegments(): ReactNode {
  const { app, api } = usePage();
  const edit = useEdit();
  const [open, setOpen] = useState(false);
  const load = useCallback(async () => {
    if (api.filters) {
      return api.filters(app.id);
    }
    return { cubes: (await api.listCubes?.())?.cubes ?? [] };
  }, [api, app.id]);
  if (!edit || !(api.filters || api.listCubes) || !app.datasets) {
    return null;
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button data-export-hidden size="sm" variant="ghost">
          <PlusIcon />
          Add segment filter
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-96 space-y-3 overflow-y-auto text-body">
        <p className="font-medium">Choose segments from one cube</p>
        <p className="text-caption text-fg-3">
          After adding the filter, choose which cards it filters.
        </p>
        <Choices
          app={app}
          load={load}
          edit={edit}
          close={() => {
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

interface Props {
  app: App;
  load: () => Promise<Pick<FilterPicker, "cubes">>;
  edit: SendOp;
  close: () => void;
}
function Choices({ app, load, edit, close }: Props) {
  const say = useWording(COMPONENTS);
  const result = useLoad(load);
  if (result.state !== "loaded") {
    return <p>{result.state === "failed" ? result.message : "Loading…"}</p>;
  }
  const datasets = Object.values(app.datasets ?? {});
  const cubes = result.value.cubes.filter((cube) =>
    cube.segments.some((segment) =>
      datasets.some((dataset) => acceptsSegments(dataset, segment.name)),
    ),
  );
  if (cubes.length === 0) {
    return <p>{say("noSegments")}</p>;
  }
  return cubes.map((cube, index) => (
    <div key={cube.name}>
      {cube.section !== cubes[index - 1]?.section ? (
        <h3 className="mb-1 text-caption font-medium text-fg-3">{cube.section}</h3>
      ) : null}
      <SegmentChoices cube={cube} app={app} edit={edit} close={close} />
    </div>
  ));
}

function SegmentChoices({
  app,
  cube,
  edit,
  close,
}: Omit<Props, "load"> & { cube: FilterPicker["cubes"][number] }) {
  const [options, setOptions] = useState<string[]>([]);
  function add() {
    let name = "segments";
    for (let i = 2; Object.hasOwn(app.inputs ?? {}, name); i++) {
      name = `segments_${String(i)}`;
    }
    void edit({
      op: "input.add",
      name,
      input: {
        type: "select",
        multiple: true,
        segments: true,
        label: `${cube.title} segments`,
        options,
      },
    });
    close();
  }
  return (
    <fieldset className="space-y-2 border-t pt-2">
      <legend className="font-medium">{cube.title}</legend>
      {cube.segments.map(({ name, title }) => (
        <label className="flex items-center gap-2" key={name}>
          <input
            type="checkbox"
            checked={options.includes(name)}
            onChange={(event) => {
              setOptions(
                event.currentTarget.checked
                  ? [...options, name]
                  : options.filter((item) => item !== name),
              );
            }}
          />
          {title}
        </label>
      ))}
      <Button size="sm" disabled={options.length === 0} onClick={add}>
        Add filter
      </Button>
    </fieldset>
  );
}
