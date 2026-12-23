import { useEffect, useMemo, useRef, useState } from "react";
import { holdReady, setInput, type ComponentProps } from "@dipper/component-sdk";
import { EmptyState, resolveColor, textOn, Tooltip, useDarkMode } from "@dipper/kit";
import * as echarts from "echarts";

const CHANNEL = "visits.marketing_channel";

interface Channel {
  name: string;
  /** False for sessions with no channel: there is no value to filter to. */
  known: boolean;
  sessions: number;
  devices: { name: string; value: number }[];
}

/** The channels and their devices, the largest first. */
function byChannel(rows: NonNullable<ComponentProps["data"]>["rows"]): Channel[] {
  const channels = new Map<string, Channel>();
  for (const row of rows) {
    const value = Number(row["visits.sessions"] ?? 0);
    const name = String(row[CHANNEL] ?? "Unknown");
    const channel = channels.get(name) ?? {
      name,
      known: row[CHANNEL] !== null,
      sessions: 0,
      devices: [],
    };
    channel.sessions += value;
    channel.devices.push({ name: String(row["visits.device_type"] ?? "Unknown"), value });
    channels.set(name, channel);
  }
  return [...channels.values()].toSorted((a, b) => b.sessions - a.sessions);
}

export default function TrafficSunburst(props: ComponentProps) {
  const { data, inputs, size, format, seriesColor } = props;
  const box = useRef<HTMLDivElement>(null);
  const dark = useDarkMode();
  const [tip, setTip] = useState<{ x: number; y: number; title: string; sessions: number }>();
  const [problem, setProblem] = useState("");
  const channels = useMemo(() => byChannel(data?.rows ?? []), [data]);
  const total = channels.reduce((sum, { sessions }) => sum + sessions, 0);
  const chosen = channels.find(({ name, known }) => known && name === inputs["marketing"]);
  const share = (sessions: number) =>
    format.number(sessions / total, { style: "percent", decimals: 1 });

  const choose = (channel: Channel) => {
    if (!channel.known) return;
    setInput("marketing", channel === chosen ? null : channel.name).then(
      () => setProblem(""),
      (error) => setProblem(error.message),
    );
  };

  useEffect(() => {
    if (box.current === null) return undefined;
    const ready = holdReady();
    const side = Math.min(box.current.clientWidth, box.current.clientHeight);
    const chart = echarts.init(box.current);
    const card = resolveColor("var(--theme-card)");
    chart.on("finished", ready);
    // The path to a slice: the whole, then the channel, then the device.
    chart.on("click", ({ treePathInfo: [, slice] }) => {
      const channel = channels.find(({ name }) => name === slice?.name);
      if (channel !== undefined) choose(channel);
    });
    chart.on("mouseout", () => setTip(undefined));
    chart.on("mousemove", ({ treePathInfo: [, ...path], value, event }) => {
      const title = path.map((step: { name: string }) => step.name).join(", ");
      setTip({ x: event?.offsetX ?? 0, y: event?.offsetY ?? 0, title, sessions: Number(value) });
    });
    chart.setOption({
      animation: false,
      textStyle: { fontFamily: getComputedStyle(document.body).fontFamily },
      title: {
        text: format.number(chosen?.sessions ?? total, { compact: true }),
        subtext: chosen?.name ?? "sessions",
        left: "center",
        top: "middle",
        itemGap: 2,
        textStyle: { color: resolveColor("var(--theme-text)"), fontSize: 20, fontWeight: 500 },
        subtextStyle: { color: resolveColor("var(--theme-text-2)"), fontSize: 12 },
      },
      series: {
        type: "sunburst",
        radius: ["30%", "98%"],
        nodeClick: false,
        emphasis: { focus: "none" },
        itemStyle: { borderColor: card, borderWidth: 2, borderRadius: 4 },
        // The buttons below name the channels when the names don’t fit their slices.
        label: { show: side >= 260, minAngle: 16, fontSize: 12 },
        levels: [
          {},
          { r0: "30%", r: "76%" },
          { r0: "77%", r: "98%", label: { show: false }, emphasis: { label: { show: false } } },
        ],
        data: channels.map((channel) => {
          const color = resolveColor(seriesColor(channel.name, CHANNEL));
          const on = chosen === undefined || chosen === channel;
          return {
            name: channel.name,
            value: channel.sessions,
            label: { color: resolveColor(on ? textOn(color) : "var(--theme-text-3)") },
            itemStyle: { color, opacity: on ? 1 : 0.3 },
            children: channel.devices.map((device) => ({
              ...device,
              itemStyle: { color, opacity: on ? 0.55 : 0.15 },
            })),
          };
        }),
      },
    });
    return () => {
      ready();
      chart.dispose();
    };
  }, [channels, chosen, dark, size.width, size.height]);

  if (channels.length === 0) return <EmptyState />;
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="relative min-h-60 flex-1">
        <div
          ref={box}
          data-sunburst
          className="h-full w-full"
          role="img"
          aria-label={`${format.number(total)} sessions by channel, then by device.`}
        />
        {tip === undefined ? null : (
          <Tooltip
            x={tip.x}
            y={tip.y}
            title={tip.title}
            rows={[
              { label: "Sessions", value: format.number(tip.sessions) },
              { label: "Share", value: share(tip.sessions) },
            ]}
          />
        )}
      </div>
      <div className="flex flex-wrap justify-center gap-1 text-xs" data-channels>
        {channels.map((channel) => (
          <button
            key={channel.name}
            type="button"
            disabled={!channel.known}
            aria-pressed={channel === chosen}
            className="flex cursor-pointer items-center gap-1.5 rounded-control px-2 py-1 text-fg-2 hover:bg-hover disabled:cursor-default disabled:hover:bg-transparent aria-pressed:bg-hover aria-pressed:text-foreground"
            onClick={() => choose(channel)}
          >
            <span
              className="size-2.5 rounded-[3px]"
              style={{ background: seriesColor(channel.name, CHANNEL) }}
            />
            {channel.name}
            <span className="text-fg-3 tabular-nums">{share(channel.sessions)}</span>
          </button>
        ))}
      </div>
      {problem === "" ? null : <p className="text-center text-xs text-fg-2">{problem}</p>}
    </div>
  );
}
