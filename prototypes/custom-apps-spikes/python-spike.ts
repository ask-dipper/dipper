// Phase 0 Spike 2: Benchmark on-demand Python function execution against the real
// `dipper-sandbox:local` Docker image:
//   A) Cold per-call container using Dipper's existing `dockerSandbox` + `converse`
//   B) Warm pre-booted container (NumPy/pandas pre-imported, isolated exec per JSON-line call)
//   C) AbortSignal cancellation + container teardown latency
//   D) Outbound network isolation verification (--network=none)
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { createInterface } from "node:readline";
import { dockerSandbox } from "../../packages/core/src/sandbox/docker.ts";
import { converse } from "../../packages/core/src/sandbox/converse.ts";

const IMAGE = "dipper-sandbox:local";

const MONTE_CARLO_SCRIPT = `
import json, time
import numpy as np
import dipper

t0 = time.perf_counter()
rng = np.random.default_rng(42)
trials = 10_000
discount = 0.22
base_orders = 4200
elasticity = rng.normal(2.35, 0.22, trials)
media_roas = rng.normal(1.15, 0.14, trials)
orders = base_orders * np.clip(1 + elasticity * discount, 0.5, 3.0) * np.clip(media_roas, 0.5, 2.0)
net_rev = orders * 78.0 * (1 - discount)
profit = net_rev - orders * 78.0 * 0.34 - orders * 6.2 - 44_200
p10, p50, p90 = np.percentile(profit, [10, 50, 90])
counts, edges = np.histogram(profit, bins=15)
compute_ms = round((time.perf_counter() - t0) * 1000, 1)

dipper.answer(json.dumps({
    "p10": round(float(p10)),
    "p50": round(float(p50)),
    "p90": round(float(p90)),
    "bins": [int(c) for c in counts],
    "compute_ms": compute_ms,
}))
`;

const NETWORK_PROBE_SCRIPT = `
import urllib.request, dipper
try:
    urllib.request.urlopen("https://example.com", timeout=2)
    dipper.answer("FAIL_NETWORK_REACHED")
except Exception as exc:
    dipper.answer(f"blocked:{type(exc).__name__}")
`;

const SLOW_SCRIPT = `
import time, dipper
for i in range(100):
    time.sleep(0.1)
dipper.answer("finished")
`;

const WARM_WORKER_PY = `
import json, sys, time
import numpy as np
import pandas as pd

sys.stdout.write(json.dumps({"ready": True}) + "\\n")
sys.stdout.flush()

for raw in sys.stdin:
    req = json.loads(raw)
    t0 = time.perf_counter()
    ns = {"np": np, "pd": pd, "json": json, "params": req["params"]}
    exec(req["code"], ns, ns)
    result = ns["run"](req["params"])
    compute_ms = round((time.perf_counter() - t0) * 1000, 1)
    sys.stdout.write(json.dumps({"id": req["id"], "ok": True, "result": result, "compute_ms": compute_ms}) + "\\n")
    sys.stdout.flush()
`;

const WARM_FN_CODE = `
def run(params):
    rng = np.random.default_rng(42)
    trials = int(params["trials"])
    discount = float(params["discount"])
    orders = 4200 * np.clip(1 + rng.normal(2.35, 0.22, trials) * discount, 0.5, 3.0)
    net_rev = orders * 78.0 * (1 - discount)
    profit = net_rev - orders * 78.0 * 0.34 - orders * 6.2 - 44_200
    p10, p50, p90 = np.percentile(profit, [10, 50, 90])
    counts, _ = np.histogram(profit, bins=15)
    return {"p10": round(float(p10)), "p50": round(float(p50)), "p90": round(float(p90)), "bins": [int(c) for c in counts]}
`;

const noopCall = async () => ({ ok: false as const, error: { code: "forbidden" as const, message: "none" } });

async function benchmarkCold() {
  const sandbox = dockerSandbox({ image: IMAGE, allowNoRuntime: true });
  const times: number[] = [];
  let lastResult = "";
  for (let i = 0; i < 3; i += 1) {
    const start = performance.now();
    const finished = await converse(sandbox, {
      code: MONTE_CARLO_SCRIPT,
      call: noopCall,
    });
    const elapsed = performance.now() - start;
    times.push(Math.round(elapsed));
    lastResult = finished.done.answer ?? finished.done.error ?? "";
  }
  return { times, lastResult };
}

async function benchmarkWarm() {
  const name = `dipper-warm-spike-${randomUUID()}`;
  const bootStart = performance.now();
  const child = spawn(
    "docker",
    [
      "run",
      "--rm",
      "--interactive",
      `--name=${name}`,
      "--network=none",
      "--read-only",
      "--tmpfs=/tmp:rw,noexec,nosuid,size=64m",
      "--user=65534:65534",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      "--cpus=2",
      "--memory=2g",
      "--pids-limit=128",
      "--",
      IMAGE,
      "python",
      "-I",
      "-u",
      "-c",
      WARM_WORKER_PY,
    ],
    { stdio: "pipe" },
  );

  const lines = createInterface({ input: child.stdout });
  const nextLine = (): Promise<string> =>
    new Promise((resolveLine, rejectLine) => {
      lines.once("line", resolveLine);
      child.once("exit", (code) => rejectLine(new Error(`Worker exited (${String(code)})`)));
    });

  try {
    const readyLine = await nextLine();
    const bootMs = Math.round(performance.now() - bootStart);
    const ready = JSON.parse(readyLine) as { ready?: boolean };
    if (!ready.ready) throw new Error(`Unexpected ready line: ${readyLine}`);

    const callTimes: number[] = [];
    let lastComputeMs = 0;
    for (let i = 0; i < 5; i += 1) {
      const t0 = performance.now();
      child.stdin.write(
        `${JSON.stringify({ id: i, code: WARM_FN_CODE, params: { trials: 10_000, discount: 0.15 + i * 0.03 } })}\n`,
      );
      const replyLine = await nextLine();
      const elapsed = performance.now() - t0;
      const parsed = JSON.parse(replyLine) as { compute_ms: number };
      callTimes.push(Math.round(elapsed * 10) / 10);
      lastComputeMs = parsed.compute_ms;
    }
    return { bootMs, callTimes, lastComputeMs };
  } finally {
    child.stdin.end();
    spawn("docker", ["kill", name], { stdio: "ignore" });
  }
}

async function testCancellation() {
  const sandbox = dockerSandbox({ image: IMAGE, allowNoRuntime: true });
  const controller = new AbortController();
  const start = performance.now();
  const timer = setTimeout(() => controller.abort(), 300);
  let errorMsg = "";
  try {
    await converse(sandbox, {
      code: SLOW_SCRIPT,
      signal: controller.signal,
      call: noopCall,
    });
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : String(err);
  } finally {
    clearTimeout(timer);
  }
  const elapsed = Math.round(performance.now() - start);
  return { elapsed, errorMsg };
}

async function testNetworkBlock() {
  const sandbox = dockerSandbox({ image: IMAGE, allowNoRuntime: true });
  const finished = await converse(sandbox, {
    code: NETWORK_PROBE_SCRIPT,
    call: noopCall,
  });
  return finished.done.answer ?? finished.done.error ?? "";
}

async function main() {
  console.log(`Testing against Docker image: ${IMAGE}`);

  const cold = await benchmarkCold();
  console.log("1. Cold per-call container (10,000-trial NumPy Monte Carlo):", {
    wallClockMs: cold.times,
    sample: JSON.parse(cold.lastResult),
  });

  const warm = await benchmarkWarm();
  console.log("2. Warm pooled container (NumPy+pandas pre-imported, 5 calls):", warm);

  const cancel = await testCancellation();
  console.log("3. AbortSignal cancellation (aborted at 300ms):", cancel);

  const net = await testNetworkBlock();
  console.log("4. Outbound network probe (--network=none):", net);

  const ok = net.startsWith("blocked:") && cancel.elapsed < 2000 && warm.callTimes.length === 5;
  console.log("5. OVERALL PYTHON SPIKE RESULT:", ok ? "PASS" : "FAIL");
  if (!ok) process.exitCode = 1;
}

void main();
