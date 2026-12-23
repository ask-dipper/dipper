import { useEffect, useRef } from "react";
import { holdReady, setInput, type ComponentProps } from "@dipper/component-sdk";
import { EmptyState, resolveColor, useDarkMode } from "@dipper/kit";
import * as echarts from "echarts";

const CHANNEL = "visits.marketing_channel";
export default function TrafficSunburst({
  data,
  inputs,
  size,
  format,
  seriesColor,
}: ComponentProps) {
  const box = useRef<HTMLDivElement>(null);
  const dark = useDarkMode();
  const rows = data?.rows ?? [];
  useEffect(() => {
    if (box.current === null || rows.length === 0) return undefined;
    const ready = holdReady();
    const chart = echarts.init(box.current);
    const channels = new Map<string, { name: string; value: number }[]>();
    for (const row of rows) {
      const name = String(row[CHANNEL] ?? "Unknown");
      channels.set(name, [
        ...(channels.get(name) ?? []),
        {
          name: String(row["visits.device_type"] ?? "Unknown"),
          value: Number(row["visits.sessions"] ?? 0),
        },
      ]);
    }
    const total = rows.reduce((sum, row) => sum + Number(row["visits.sessions"] ?? 0), 0);
    const chosen = inputs["marketing"];
    chart.on("finished", ready);
    chart.on("click", (event) => {
      if (event.name !== "" && channels.has(event.name))
        void setInput("marketing", chosen === event.name ? null : event.name);
    });
    chart.setOption({
      animation: false,
      textStyle: { fontFamily: getComputedStyle(document.body).fontFamily },
      tooltip: {
        backgroundColor: resolveColor("var(--theme-card)"),
        borderColor: resolveColor("var(--theme-border-faint)"),
        textStyle: { color: resolveColor("var(--theme-text)") },
        valueFormatter: (value: unknown) => `${format.number(Number(value))} sessions`,
      },
      title: {
        text: format.number(total, { compact: true }),
        subtext: "sessions",
        left: "center",
        top: "43%",
        itemGap: 2,
        textStyle: { color: resolveColor("var(--theme-text)"), fontSize: 20, fontWeight: 500 },
        subtextStyle: { color: resolveColor("var(--theme-text-3)") },
      },
      series: [
        {
          type: "sunburst",
          radius: ["28%", "96%"],
          nodeClick: false,
          sort: "desc",
          itemStyle: {
            borderColor: resolveColor("var(--theme-card)"),
            borderWidth: 2,
            borderRadius: 4,
          },
          label: { minAngle: 12, color: "#fff", fontSize: 11 },
          levels: [{}, { r0: "28%", r: "74%" }, { r0: "75%", r: "96%", label: { show: false } }],
          data: [...channels].map(([name, children]) => {
            const color = resolveColor(seriesColor(name, CHANNEL));
            const on = chosen === undefined || chosen === null || chosen === name;
            return {
              name,
              label: { color: on ? "#fff" : resolveColor("var(--theme-text-3)") },
              itemStyle: { color, opacity: on ? 1 : 0.3 },
              children: children.map((child) => ({
                ...child,
                itemStyle: { color, opacity: on ? 0.55 : 0.15 },
              })),
            };
          }),
        },
      ],
    });
    return () => chart.dispose();
  }, [data, dark, size.width, size.height, inputs]);
  if (rows.length === 0) return <EmptyState />;
  return <div ref={box} data-sunburst className="h-full w-full" />;
}
