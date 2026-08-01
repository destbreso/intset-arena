import { describeProfile, portableSerializedBytes, profileContainers } from "./container-model.js";
import { combinatorialReference, rankByCounter, type Reference } from "./optimality.js";
import { type OpTiming } from "./bench.js";
import { counterDescription, type MemoryReading } from "./types.js";
import { combinatorialBoundBytes, type Workload } from "./workloads.js";

/**
 * Rendering, held to the same rule as the measurement: a number appears with
 * what produced it or it does not appear.
 *
 * Three things this deliberately will not do, each because doing it would state
 * something untrue with a straight face.
 *
 * It will not put figures from different counters in one ranked column. An
 * allocator delta and a serialized size are answers to different questions, and
 * on one workload sorting them together makes roaring-wasm look four times
 * leaner than the roaring build it wraps.
 *
 * It will not print a ratio against the combinatorial bound on a workload where
 * that bound does not bind. The bound is the average code length over all
 * subsets of a size, not a floor for any particular one, so on structured data a
 * real encoding goes under it and the ratio becomes arithmetic about the wrong
 * quantity.
 *
 * It will not silently drop a cell that failed. A dense subject exhausting
 * memory on a billion-wide universe is the result, and a table that cannot say
 * so has quietly deleted the evidence for its own conclusion.
 */

export interface MemoryCell {
  subject: string;
  reading?: MemoryReading;
  /** Why there is no reading, when there is none. */
  outcome?: "threw" | "timeout" | "died" | "unavailable";
  detail?: string;
}

export interface WorkloadReport {
  workload: Workload;
  memory: MemoryCell[];
  timings?: OpTiming[];
}

const bytes = (value: number): string => value.toLocaleString("en-US");

/** A workload's own facts, before any subject is mentioned. */
export function renderWorkloadShape(workload: Workload): string {
  const profile = profileContainers(workload.values);
  const encoded = portableSerializedBytes(profile);
  const bound = combinatorialBoundBytes(workload.values.length, workload.universe);
  const reference = combinatorialReference(workload);

  const lines = [
    `- members: ${bytes(workload.values.length)} over a universe of ${bytes(workload.universe)}`,
    `- containers: ${describeProfile(profile)}`,
    `- mean members per container: ${profile.meanMembersPerContainer.toFixed(1)}` +
      (profile.homogeneous ? "" : " (a summary only: the representation is chosen per container)"),
    `- portable encoding: ${bytes(encoded)} bytes`,
  ];

  if (reference.meaningful) {
    lines.push(
      `- information floor: ${bytes(Math.round(bound))} bytes, ` +
        `and the encoding lands at ${(encoded / bound).toFixed(2)}x of it`,
    );
  } else {
    lines.push(
      `- information floor: ${bytes(Math.round(bound))} bytes, NOT APPLICABLE here. ` +
        `A real encoding of this set takes ${bytes(encoded)} bytes, below the floor, ` +
        `which is possible because the floor bounds the average over all subsets of ` +
        `this size and not this one. Ratios against it are omitted.`,
    );
  }

  return lines.join("\n");
}

/**
 * Memory, grouped by counter and ranked only inside a group.
 *
 * The groups are ordered with the exact counters first, and every group states
 * what its counter measures, so a reader who skims still cannot accidentally
 * compare across them.
 */
export function renderMemory(cells: readonly MemoryCell[], reference?: Reference): string {
  const readings = new Map<string, MemoryReading>();
  const failures: MemoryCell[] = [];
  for (const cell of cells) {
    if (cell.reading !== undefined) readings.set(cell.subject, cell.reading);
    else failures.push(cell);
  }

  const out: string[] = [];
  for (const group of rankByCounter(readings)) {
    out.push("");
    out.push(
      `**${group.counter}**: ${counterDescription(group.counter)}. ` +
        `Comparable within this group only.`,
    );
    out.push("");
    // A ratio against the information floor is only meaningful when the figure
    // is about the same thing the floor is: bytes actually held for the set.
    const useRatio = reference?.meaningful === true && group.live;
    out.push(useRatio ? "| subject | bytes | vs floor |" : "| subject | bytes |");
    out.push(useRatio ? "|---|---|---|" : "|---|---|");
    for (const { subject, reading } of group.entries) {
      const ratio = useRatio ? ` | ${(reading.bytes / reference!.bytes).toFixed(2)}x` : "";
      const flag = reading.settled ? "" : " UNSETTLED";
      out.push(`| ${subject}${flag} | ${bytes(reading.bytes)}${ratio} |`);
    }
    const caveats = new Set(
      group.entries.map(({ reading }) => reading.caveat).filter((c): c is string => c !== undefined),
    );
    for (const caveat of caveats) out.push(`> ${caveat}`);
  }

  if (failures.length > 0) {
    out.push("");
    out.push("**did not complete**");
    out.push("");
    out.push("| subject | outcome | detail |");
    out.push("|---|---|---|");
    for (const cell of failures) {
      out.push(`| ${cell.subject} | ${cell.outcome ?? "unknown"} | ${cell.detail ?? ""} |`);
    }
    out.push(
      "> A subject that cannot finish is a result. These are the universes where a " +
        "compressed representation is the point, so dropping these rows would delete " +
        "the evidence for the conclusion.",
    );
  }

  return out.join("\n");
}

/** Throughput, ranked against the fastest arm, with any suspect cell called out. */
export function renderTimings(timings: readonly OpTiming[]): string {
  if (timings.length === 0) return "";
  const byOp = new Map<string, OpTiming[]>();
  for (const timing of timings) {
    const list = byOp.get(timing.op) ?? [];
    list.push(timing);
    byOp.set(timing.op, list);
  }

  const out: string[] = [];
  // The same rule the memory tables enforce across counters, enforced here
  // across races, and for a reason found the hard way: two operations timed one
  // after another in one process are not comparable, because the later race
  // inherits the heap the earlier one left and its results are a different
  // size. Read across these tables and a subject whose four operations cost the
  // same when interleaved looks 4x apart.
  if (byOp.size > 1) {
    out.push("");
    out.push(
      "Arms are interleaved within a race and not across races, so a figure is comparable to the " +
        "others **in its own table** and to nothing else. Reading one operation as cheaper than " +
        "another across these tables is not a comparison this harness made.",
    );
    out.push("");
    out.push(
      "KNOWN DEFECT, stated because it is not fixed yet: every workload's races run in ONE " +
        "process, so a workload measured late inherits the heap the earlier ones left, and that " +
        "does not fall equally on every subject. Measured on identical code, the same subject and " +
        "the same workload: a pure-JavaScript arm read 75.6 us with its workload placed first and " +
        "191.0 us placed third, while the native arm beside it moved from 10.3 to 11.4. Settling " +
        "the collector between workloads does not recover it. Until each workload's race gets its " +
        "own process, a multi-workload run is biased toward subjects that allocate outside the V8 " +
        "heap, and a single-workload run is the only unbiased throughput figure this tool produces.",
    );
  }
  for (const [op, rows] of byOp) {
    const sorted = [...rows].sort((a, b) => a.nsPerOp - b.nsPerOp);
    const best = sorted[0]!.nsPerOp;
    out.push("");
    out.push(
      `**${op}**, median of ${sorted[0]!.rounds} interleaved rounds, ` +
        `against a measured harness floor of ${sorted[0]!.floorNsPerOp.toFixed(1)} ns per call`,
    );
    out.push("");
    out.push("| subject | us per call | vs best | spread | vs floor |");
    out.push("|---|---|---|---|---|");
    for (const row of sorted) {
      const spread = `${(row.minNsPerOp / 1000).toFixed(1)} to ${(row.maxNsPerOp / 1000).toFixed(1)}`;
      // How much headroom the row had over doing nothing at all, so a reader can
      // judge a fast cell instead of trusting the flag.
      const headroom =
        row.suspectedElimination === undefined
          ? `${(row.nsPerOp / row.floorNsPerOp).toFixed(0)}x`
          : "**suspect**";
      out.push(
        `| ${row.subject} | ${(row.nsPerOp / 1000).toFixed(1)} | ` +
          `${(row.nsPerOp / best).toFixed(2)}x | ${spread} | ${headroom} |`,
      );
    }
    for (const row of sorted) {
      if (row.suspectedElimination !== undefined) {
        out.push(`> ${row.subject}: ${row.suspectedElimination}`);
      }
    }
  }
  return out.join("\n");
}

export function renderReport(reports: readonly WorkloadReport[]): string {
  const out: string[] = ["# intset-arena", ""];
  out.push(
    "Every memory figure carries the counter that produced it. Figures from different " +
      "counters measure different quantities and are never ranked against each other.",
  );

  for (const report of reports) {
    const reference = combinatorialReference(report.workload);
    out.push("");
    out.push(`## ${report.workload.name}`);
    out.push("");
    out.push(report.workload.intent);
    out.push("");
    out.push(renderWorkloadShape(report.workload));
    out.push("");
    out.push("### memory");
    out.push(renderMemory(report.memory, reference));
    if (report.timings !== undefined && report.timings.length > 0) {
      out.push("");
      out.push("### throughput");
      out.push(renderTimings(report.timings));
    }
  }

  return out.join("\n") + "\n";
}
