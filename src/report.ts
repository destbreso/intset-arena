import { describeProfile, portableSerializedBytes, profileContainers } from "./container-model.js";
import { combinatorialReference, rankByCounter, type Reference } from "./optimality.js";
import { pairwise, type ClockSummary, type ReplicatedTiming } from "./replicate.js";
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
  timings?: ReplicatedTiming[];
  /** What the replicates could and could not order. Absent below two of them. */
  clock?: ClockSummary;
  /** Replicates that produced nothing, with why. A silent loss is a smaller k. */
  lostReplicates?: string[];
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
export function renderTimings(timings: readonly ReplicatedTiming[], clock?: ClockSummary): string {
  if (timings.length === 0) return "";
  const byOp = new Map<string, ReplicatedTiming[]>();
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
      "Each workload's races now run in their own processes, which removes a bias this report " +
        "used to carry and describe. When every workload was timed in one process, one measured " +
        "late inherited the heap the earlier ones left, and that did not fall equally on every " +
        "subject: on identical code, a pure-JavaScript arm read 75.6 us with its workload placed " +
        "first and 191.0 us placed third, while the native arm beside it moved from 10.3 to 11.4. " +
        "Settling the collector between workloads did not recover it. A replicate is a fresh " +
        "process that times one workload and exits, so position in the panel no longer buys a " +
        "subject anything.",
    );
  }
  for (const [op, rows] of byOp) {
    const sorted = [...rows].sort((a, b) => a.nsPerOp - b.nsPerOp);
    const best = sorted[0]!.nsPerOp;
    const k = sorted[0]!.replicates;
    out.push("");
    out.push(
      `**${op}**, median of ${sorted[0]!.rounds} interleaved rounds in each of ${k} ` +
        `separate process${k === 1 ? "" : "es"}, against a measured harness floor of ` +
        `${sorted[0]!.floorNsPerOp.toFixed(1)} ns per call`,
    );
    out.push("");
    // Two dispersion columns, because they answer different questions and this
    // table used to print only one of them. `within` varies only what a single
    // process can vary; `run to run` is what a reader gets by running the
    // command again. Neither bounds the other: on the panel's own output a
    // subject read 11.9% within and 9.2% across while its neighbour read 6.4%
    // and 2.8%, so the two are not one quantity measured twice.
    out.push("| subject | us per call | vs best | within | run to run | vs floor |");
    out.push("|---|---|---|---|---|---|");
    for (const row of sorted) {
      const within = row.withinRun === undefined ? "n/a" : `${(row.withinRun * 100).toFixed(1)}%`;
      const across = row.runToRun === undefined ? "not measured" : `${(row.runToRun * 100).toFixed(1)}%`;
      // How much headroom the row had over doing nothing at all, so a reader can
      // judge a fast cell instead of trusting the flag.
      const headroom =
        row.suspectedElimination === undefined
          ? `${(row.nsPerOp / row.floorNsPerOp).toFixed(0)}x`
          : "**suspect**";
      // A sorted table is read by comparing neighbours, so the pair that has to
      // carry a warning is the one immediately above. Two of these rows have
      // come out in opposite orders on consecutive runs of the same command
      // while the sign test declined to order them both times, and a reader
      // scanning the column would have read a ranking out of that twice.
      const above = sorted[sorted.indexOf(row) - 1];
      const verdict = above === undefined ? undefined : pairwise(above, row);
      const ratio =
        verdict !== undefined && !verdict.established
          ? `${(row.nsPerOp / best).toFixed(2)}x, not ordered against ${above!.subject}`
          : `${(row.nsPerOp / best).toFixed(2)}x`;
      out.push(
        `| ${row.subject} | ${(row.nsPerOp / 1000).toFixed(1)} | ` +
          `${ratio} | ${within} | ${across} | ${headroom} |`,
      );
    }
    for (const row of sorted) {
      if (row.suspectedElimination !== undefined) {
        out.push(`> ${row.subject}: ${row.suspectedElimination}`);
      }
    }
  }

  if (clock !== undefined) {
    out.push("");
    if (clock.replicates < 2) {
      out.push(
        "> One process, so nothing above has a measured uncertainty and no two rows have been " +
          "ordered. Raise the replicate count before quoting a ranking.",
      );
    } else {
      // `expectedSpurious` is the count under the COMPLETE null: if no pair in
      // the table actually differed. Most of them do differ, so it is a ceiling
      // and not a forecast, and "expects N by chance" stated flatly overstates
      // it. The k that would push that ceiling under one goes beside it,
      // because on a wide panel the honest answer to a close pair is more
      // processes rather than a closer reading of the medians.
      const needed = clock.pairs > 1 ? Math.ceil(1 + Math.log2(clock.pairs)) : 2;
      out.push(
        `> The replicates order **${clock.separated} of ${clock.pairs}** pairs. Two subjects are ` +
          `called apart only when every one of the ${clock.replicates} replicates agreed on the ` +
          `direction, which is p = ${clock.alpha.toFixed(4)} per pair under the null that they are ` +
          `equally fast. If NO pair here actually differed, that rule would still separate about ` +
          `${clock.expectedSpurious.toFixed(1)} of them, so read that as the ceiling on how many of ` +
          `the ${clock.separated} are noise` +
          (needed > clock.replicates
            ? `; ${needed} replicates would put the ceiling under one.`
            : ", which is already under one.") +
          " The rest are unordered, which is a result and not a gap.",
      );
      for (const pair of clock.unresolved.slice(0, 5)) {
        out.push(
          `> unordered on **${pair.op}**: ${pair.faster} against ${pair.slower}, ` +
            `${pair.wins} of ${pair.replicates} replicates one way, median ratio ${pair.ratio.toFixed(2)}x`,
        );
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
    // `timings === undefined` is the caller declining the axis. An empty array
    // is the axis running and producing nothing, which is a failure and must
    // not read as a decision. A build once shipped without the replicate entry
    // point and every child died on startup; the report printed no throughput
    // section and no reason, and looked exactly like `--memory-only`.
    if (report.timings !== undefined) {
      out.push("");
      out.push("### throughput");
      if (report.timings.length === 0) {
        out.push("");
        out.push("> Nothing was timed. Every replicate failed, and here is each one:");
      } else {
        out.push(renderTimings(report.timings, report.clock));
      }
      // A replicate that died is a smaller k than the header claims, so it is
      // named rather than absorbed.
      for (const lost of report.lostReplicates ?? []) out.push(`> ${lost}`);
    }
  }

  return out.join("\n") + "\n";
}
