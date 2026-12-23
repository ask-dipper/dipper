import { useEffect, useMemo, useState } from "react";
import { holdReady, type ComponentProps } from "@dipper/component-sdk";
import { EmptyState, resolveColor, useDarkMode } from "@dipper/kit";
import { Canvas, useFrame, useThree } from "@react-three/fiber";

function Ready() {
  const [release] = useState(() => holdReady());
  useFrame(() => {
    requestAnimationFrame(release);
  });
  return null;
}
function Aim() {
  const { camera, invalidate } = useThree();
  useEffect(() => {
    camera.lookAt(0, 0.6, 0);
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, invalidate]);
  return null;
}
export default function ProductSkyline({
  data,
  format,
  seriesColor,
}: ComponentProps<{ turn: number }>) {
  const dark = useDarkMode();
  const [hover, setHover] = useState<number>();
  const [turn, setTurn] = useState(0.6);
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
  if (top === undefined) return <EmptyState />;
  const on = rows[hover ?? 0] ?? top;
  const base = resolveColor(seriesColor("Net revenue"));
  const lit = resolveColor("var(--theme-warning)");
  return (
    <div className="relative h-full" data-skyline>
      <Canvas
        key={String(dark)}
        frameloop="demand"
        camera={{ position: [6, 5, 7], fov: 38 }}
        gl={{ preserveDrawingBuffer: true }}
        fallback={<p>This browser can’t draw 3D.</p>}
        onPointerMissed={() => setHover(undefined)}
      >
        <Ready />
        <Aim />
        <ambientLight intensity={1.4} />
        <directionalLight position={[4, 8, 3]} intensity={2.2} />
        <group rotation={[0, turn, 0]}>
          {rows.map((row, i) => {
            const height = Math.max(0.04, (row.value / top.value) * 3.4);
            return (
              <mesh
                key={row.product}
                position={[(i % 5) * 1.1 - 2.2, height / 2 - 0.6, Math.floor(i / 5) * 1.1 - 2.2]}
                onPointerOver={(event) => {
                  event.stopPropagation();
                  setHover(i);
                }}
                onPointerOut={() => setHover(undefined)}
              >
                <boxGeometry args={[0.8, height, 0.8]} />
                <meshStandardMaterial color={(hover ?? 0) === i ? lit : base} />
              </mesh>
            );
          })}
        </group>
      </Canvas>
      <div className="pointer-events-none absolute left-0 top-0 text-sm">
        <p className="font-medium">{on.product}</p>
        <p className="text-fg-2">{format(on.value, revenue)}</p>
      </div>
      <input
        type="range"
        aria-label="Turn the scene"
        className="absolute bottom-0 left-0 w-32"
        min={-3.14}
        max={3.14}
        step={0.01}
        value={turn}
        onChange={(event) => setTurn(Number(event.target.value))}
      />
    </div>
  );
}
