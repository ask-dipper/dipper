import { useEffect, useMemo, useState } from "react";
import { holdReady, type ComponentProps } from "@dipper/component-sdk";
import { EmptyState, resolveColor, Slider, useDarkMode } from "@dipper/kit";
import { Canvas, useFrame, useThree } from "@react-three/fiber";

/** Keeps exports waiting until the scene has drawn once. */
function Ready() {
  const [release] = useState(() => holdReady());
  useEffect(() => release, [release]);
  useFrame(() => {
    requestAnimationFrame(release);
  });
  return null;
}

/** Looks at the middle of the scene, from further back when the card is narrow. */
function Aim() {
  const { camera, size, invalidate } = useThree();
  useEffect(() => {
    const back = Math.max(1, 1.25 / (size.width / size.height));
    camera.position.set(6 * back, 5 * back, 7 * back);
    camera.lookAt(0, 0.6, 0);
    invalidate();
  }, [camera, size, invalidate]);
  return null;
}

export default function ProductSkyline({ data, format, seriesColor }: ComponentProps) {
  const dark = useDarkMode();
  const [picked, setPicked] = useState(0);
  const [turn, setTurn] = useState(35);
  const revenue = data?.columns.find((column) => column.name === "sales.net_revenue");
  const rows = useMemo(
    () =>
      (data?.rows ?? [])
        .filter((row) => row["sales.product"] !== null)
        .slice(0, 25)
        .map((row) => ({
          product: String(row["sales.product"]),
          value: Number(row["sales.net_revenue"] ?? 0),
        })),
    [data],
  );
  const top = rows[0];
  if (top === undefined || top.value <= 0) return <EmptyState />;
  const shown = rows[picked] ?? top;
  const base = resolveColor(seriesColor("Net revenue"));
  const lit = resolveColor("var(--theme-warning)");
  return (
    <div className="flex h-full flex-col" data-skyline>
      <p className="font-medium">{shown.product}</p>
      <p className="text-fg-2 tabular-nums">{format(shown.value, revenue)}</p>
      <div
        className="min-h-40 flex-1"
        role="img"
        aria-label={`The ${rows.length} products that sold most, as boxes. ${top.product} is the tallest.`}
      >
        <Canvas
          key={String(dark)}
          frameloop="demand"
          camera={{ fov: 38 }}
          fallback={<p>This browser can’t draw 3D.</p>}
          onPointerMissed={() => setPicked(0)}
        >
          <Ready />
          <Aim />
          <ambientLight intensity={1.4} />
          <directionalLight position={[4, 8, 3]} intensity={2.2} />
          <group rotation={[0, (turn * Math.PI) / 180, 0]}>
            {rows.map((row, i) => {
              const height = Math.max(0.04, (row.value / top.value) * 3.4);
              return (
                <mesh
                  key={row.product}
                  position={[(i % 5) * 1.1 - 2.2, height / 2 - 0.6, Math.floor(i / 5) * 1.1 - 2.2]}
                  onClick={(event) => {
                    event.stopPropagation();
                    setPicked(i);
                  }}
                  onPointerOver={(event) => {
                    event.stopPropagation();
                    setPicked(i);
                  }}
                  onPointerOut={(event) => {
                    // A finger leaves the box as soon as it lifts, so a tap keeps its choice.
                    if (event.pointerType !== "touch") setPicked(0);
                  }}
                >
                  <boxGeometry args={[0.8, height, 0.8]} />
                  <meshStandardMaterial color={shown === row ? lit : base} />
                </mesh>
              );
            })}
          </group>
        </Canvas>
      </div>
      <div className="w-40">
        <Slider
          label="Turn"
          value={turn}
          min={-180}
          max={180}
          valueText={`${turn}°`}
          onChange={setTurn}
        />
      </div>
    </div>
  );
}
