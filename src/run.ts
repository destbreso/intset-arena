import { fileURLToPath } from "node:url";

import { raceOp } from "./bench.js";
import { measureIsolated } from "./isolate.js";
import { type PanelSpec } from "./panel-entry.js";
import { type MemoryCell, type WorkloadReport } from "./report.js";
import { type OpName, type Subject } from "./types.js";
import { defaultWorkloads, type Workload } from "./workloads.js";

/**
 * The driver.
 *
 * Memory and throughput are gathered by different mechanisms on purpose, and the
 * split is forced by what each one needs rather than by taste.
 *
 * Memory needs a process to itself. The counters are process-wide, so anything
 * else running lands in the reading: inside a test runner the same measurement
 * came out 169 bytes over, and that is with the runner idle.
 *
 * Throughput needs the opposite. The arms have to alternate inside one process
 * so they share a JIT state and a heap, because timing each in its own process,
 * like timing each in its own loop, hands the comparison to whichever one warmed
 * up luckier.
 */

const PANEL_ENTRY = fileURLToPath(new URL("./panel-entry.js", import.meta.url));

export interface RunOptions {
  workloads?: readonly Workload[];
  panel?: readonly PanelSpec[];
  ops?: readonly OpName[];
  /** Passed through to the measurement child. */
  execArgv?: readonly string[];
  maxOldSpaceMb?: number;
  timeoutMs?: number;
  /** Skip the throughput axis, which is much slower than the memory axis. */
  memoryOnly?: boolean;
}

export const DEFAULT_PANEL: PanelSpec[] = [
  { id: "sorted-array" },
  { id: "set" },
  { id: "typedfastbitset" },
  { id: "sparse-typedfastbitset" },
  { id: "bitset" },
  { id: "roaring", insertion: "bulk" },
  { id: "roaring", insertion: "bulk", runOptimize: true },
  { id: "roaring", insertion: "range-aware" },
  { id: "roaring-wasm", insertion: "bulk" },
];

export const specLabel = (spec: PanelSpec): string =>
  spec.id +
  (spec.insertion === undefined ? "" : `/${spec.insertion}`) +
  (spec.runOptimize === true ? "+runOptimize" : "");

async function memoryFor(
  workload: Workload,
  panel: readonly PanelSpec[],
  options: RunOptions,
): Promise<MemoryCell[]> {
  const values = Array.from(workload.values);
  const cells: MemoryCell[] = [];
  for (const spec of panel) {
    const outcome = await measureIsolated({
      module: PANEL_ENTRY,
      exportName: "createSubject",
      spec,
      values,
      execArgv: options.execArgv,
      maxOldSpaceMb: options.maxOldSpaceMb,
      timeoutMs: options.timeoutMs ?? 120_000,
    });
    if (outcome.status === "ok") {
      cells.push({ subject: specLabel(spec), reading: outcome.reading });
    } else if (outcome.status === "threw") {
      cells.push({ subject: specLabel(spec), outcome: "threw", detail: outcome.message });
    } else if (outcome.status === "timeout") {
      cells.push({ subject: specLabel(spec), outcome: "timeout", detail: `${outcome.ms} ms` });
    } else {
      cells.push({
        subject: specLabel(spec),
        outcome: "died",
        detail: outcome.signal ?? `exit ${outcome.code ?? "?"}`,
      });
    }
  }
  return cells;
}

async function timingsFor(
  workload: Workload,
  panel: readonly PanelSpec[],
  ops: readonly OpName[],
): Promise<WorkloadReport["timings"]> {
  const { createSubject } = await import("./panel-entry.js");
  const other = Uint32Array.from(workload.values.map((value) => (value + 1) % workload.universe)).sort(
    (a, b) => a - b,
  );

  const arms: Array<{ subject: Subject; left: unknown; right: unknown; bytesTouched: number }> = [];
  for (const spec of panel) {
    let subject: Subject;
    try {
      subject = await createSubject(spec);
    } catch {
      continue; // absent subjects are already reported in the memory table
    }
    try {
      arms.push({
        subject,
        left: subject.build(workload.values),
        right: subject.build(other),
        // A lower bound on what the call must read: two sorted member lists.
        bytesTouched: workload.values.length * 8,
      });
    } catch {
      continue;
    }
  }

  const timings = [];
  for (const op of ops) timings.push(...raceOp(op, arms as never, { rounds: 7, iterations: 20 }));
  return timings;
}

export async function run(options: RunOptions = {}): Promise<WorkloadReport[]> {
  const workloads = options.workloads ?? defaultWorkloads();
  const panel = options.panel ?? DEFAULT_PANEL;
  const ops = options.ops ?? (["and", "or"] as OpName[]);

  const reports: WorkloadReport[] = [];
  for (const workload of workloads) {
    const memory = await memoryFor(workload, panel, options);
    const timings = options.memoryOnly === true ? undefined : await timingsFor(workload, panel, ops);
    reports.push({ workload, memory, timings });
  }
  return reports;
}
