import {
  sectionTitles,
  type CubeList,
  type ListedCube,
  type ListedDraft,
} from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import type { Api } from "../../api.ts";
import { CubeIcon } from "../../components/cube-icon.tsx";
import { Restricted } from "./browse-card.tsx";
import { cubeDraftRows } from "./cube-drafts.ts";
import { GroupedPicker, type Groups } from "./grouped-picker.tsx";
import { OrganizeCubes } from "./organize-cubes.tsx";
import { cubePath, matching } from "./view.ts";

const cubeGroups =
  (list: CubeList, drafts: readonly ListedDraft[]): Groups =>
  (words) => {
    const sections = list.sections ?? [];
    const headings = sectionTitles(sections);
    const groups = new Map<string, ListedCube[]>();
    for (const cube of matching(list.cubes, words)) {
      const title = headings.get(cube.name) ?? "Other";
      const group = groups.get(title) ?? [];
      group.push(cube);
      groups.set(title, group);
    }
    return [...groups].map(([label, cubes]) => ({
      ...(sections.length ? { label } : {}),
      items: cubes.map((each) => ({
        name: each.title,
        href: cubePath(each.name),
        icon: <CubeIcon name={each.icon} className="size-4 shrink-0 text-fg-3" />,
        note: String(each.columns.length),
        draft: cubeDraftRows(each, drafts).length > 0,
      })),
    }));
  };

interface Props {
  cube: ListedCube;
  list: CubeList;
  drafts: readonly ListedDraft[];
  viewer: string;
  api: Pick<Api, "organizeCubes"> | undefined;
  refresh: () => void;
}

export function CubePicker({ cube, list, drafts, viewer, api, refresh }: Props): ReactNode {
  const [editing, setEditing] = useState(false);
  return (
    <>
      <GroupedPicker
        title={cube.title}
        current={cubePath(cube.name)}
        groups={cubeGroups(list, drafts)}
        words={{ list: "Cubes", find: "Find a cube or a column", choose: "Choose another cube" }}
        viewer={viewer}
        footer={<Restricted count={list.restrictedCubes} noun="cube" />}
        organize={
          api &&
          (() => {
            setEditing(true);
          })
        }
      />
      {editing && api ? (
        <OrganizeCubes
          list={list}
          api={api}
          refresh={refresh}
          onClose={() => {
            setEditing(false);
          }}
        />
      ) : null}
    </>
  );
}
