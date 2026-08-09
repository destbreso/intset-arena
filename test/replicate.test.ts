// The clock's second axis: not how fast, but how sure.
//
// Every test here is about a claim the report makes ABOUT its own numbers, so
// they are written against the properties rather than against sample values. A
// test that pinned a nanosecond figure would fail on somebody else's laptop and
// tell them nothing.

import { describe, expect, it } from "vitest";

import { type OpTiming } from "../src/bench.js";
import {
  fingerprint,
  loadPlanWorkload,
  pairwise,
  poolReplicates,
  separate,
  timeAcrossProcesses,
  type TimingPlan,
} from "../src/replicate.js";
import { uniform } from "../src/workloads.js";

const TSX = ["--import", "tsx"];

/** One replicate's worth of `raceOp` output, with only the fields under test real. */
const timing = (subject: string, nsPerOp: number, samples = [nsPerOp]): OpTiming => ({
  subject,
  op: "and",
  nsPerOp,
  minNsPerOp: Math.min(...samples),
  maxNsPerOp: Math.max(...samples),
  rounds: samples.length,
  samples,
  floorNsPerOp: 1,
});

describe("pooling replicates", () => {
  it("keeps the slots aligned when a subject is missing from one of them", () => {
    const pooled = poolReplicates([
      [timing("a", 10), timing("b", 20)],
      [timing("a", 12)],
      [timing("a", 11), timing("b", 22)],
    ]);
    const a = pooled.find((c) => c.subject === "a")!;
    const b = pooled.find((c) => c.subject === "b")!;

    expect(a.perReplicate).toEqual([10, 12, 11]);
    // The hole keeps its slot. Compacting it would pair replicate 2 of `a`
    // against replicate 3 of `b`, which is not a pairing of anything.
    expect(b.perReplicate).toEqual([20, null, 22]);
    expect(b.replicates).toBe(2);
  });

  it("reports the median of the replicates, not of every round pooled together", () => {
    const pooled = poolReplicates([[timing("a", 10)], [timing("a", 100)], [timing("a", 12)]]);
    expect(pooled[0]!.nsPerOp).toBe(12);
  });

  it("prints a run-to-run spread that is absent, rather than zero, with one process", () => {
    const one = poolReplicates([[timing("a", 10, [9, 10, 11, 12])]]);
    // A spread that was never measured is not a measured zero, and a table that
    // prints 0.0% for it is claiming an instrument it does not have.
    expect(one[0]!.runToRun).toBeUndefined();
    expect(one[0]!.withinRun).toBeGreaterThan(0);
  });

  it("separates the two dispersions, and the within-run one is the smaller", () => {
    // Tight inside each process, far apart between them: the shape the whole
    // apparatus exists for.
    const pooled = poolReplicates([
      [timing("a", 100, [99, 100, 100, 101])],
      [timing("a", 200, [199, 200, 200, 201])],
    ]);
    expect(pooled[0]!.withinRun!).toBeLessThan(0.05);
    expect(pooled[0]!.runToRun!).toBeGreaterThan(0.3);
  });
});

describe("the paired sign test", () => {
  const across = (subject: string, values: number[]): OpTiming[][] =>
    values.map((v) => [timing(subject, v)]);

  const pool = (a: number[], b: number[]) =>
    poolReplicates(
      a.map((x, i) => [timing("a", x), timing("b", b[i]!)]),
    );

  it("establishes an order only when every replicate agrees", () => {
    const cells = pool([10, 11, 9, 10, 12], [20, 19, 21, 22, 20]);
    const verdict = pairwise(cells[0]!, cells[1]!)!;
    expect(verdict.faster).toBe("a");
    expect(verdict.wins).toBe(5);
    expect(verdict.established).toBe(true);
    expect(verdict.ratio).toBeCloseTo(2, 0);
  });

  it("refuses to order a pair that lost even once, however large the median gap", () => {
    // Four replicates say a is twice as fast and one says otherwise. The median
    // ratio still reads about 2x, and 2x is exactly the kind of number a
    // threshold would have published.
    const cells = pool([10, 10, 10, 10, 90], [20, 20, 20, 20, 20]);
    const verdict = pairwise(cells[0]!, cells[1]!)!;
    expect(verdict.wins).toBe(4);
    expect(verdict.established).toBe(false);
    expect(verdict.ratio).toBeGreaterThan(1.5);
  });

  it("says nothing at all from a single replicate", () => {
    const cells = pool([10], [20]);
    expect(pairwise(cells[0]!, cells[1]!)).toBeUndefined();
    expect(separate(cells)).toBeUndefined();
  });

  it("computes alpha from the SMALLEST count any pair was tested over", () => {
    // `a` and `b` have five replicates each; `c` has two. Quoting 2^(1-5) here
    // would advertise the best pair's confidence over the worst pair's test.
    const cells = poolReplicates([
      [timing("a", 10), timing("b", 20), timing("c", 30)],
      [timing("a", 10), timing("b", 20), timing("c", 30)],
      [timing("a", 10), timing("b", 20)],
      [timing("a", 10), timing("b", 20)],
      [timing("a", 10), timing("b", 20)],
    ]);
    const summary = separate(cells)!;
    expect(summary.replicates).toBe(2);
    expect(summary.alpha).toBeCloseTo(0.5, 10);
    expect(summary.pairs).toBe(3);
    expect(summary.expectedSpurious).toBeCloseTo(1.5, 10);
  });

  it("counts the pairs it could not order and keeps them, rather than dropping them", () => {
    const cells = poolReplicates([
      [timing("a", 10), timing("b", 20)],
      [timing("a", 30), timing("b", 20)],
      [timing("a", 10), timing("b", 20)],
    ]);
    const summary = separate(cells)!;
    expect(summary.separated).toBe(0);
    expect(summary.unresolved).toHaveLength(1);
    expect(summary.unresolved[0]!.wins).toBe(2);
  });

  void across;
});

describe("the plan a replicate is handed", () => {
  it("fingerprints the members, so two different sets are two different runs", () => {
    const a = uniform(500, 100_000, 1).values;
    const b = uniform(500, 100_000, 2).values;
    expect(fingerprint(a)).toBe(fingerprint(Uint32Array.from(a)));
    expect(fingerprint(a)).not.toBe(fingerprint(b));
  });

  it("refuses a plan whose checksum does not match the bytes on disk", () => {
    const plan: TimingPlan = {
      workload: { name: "x", universe: 100, seed: 1, intent: "", valuesFile: "/dev/null" },
      checksum: 12345,
      panel: [],
      ops: ["and"],
      rounds: 1,
      iterations: 1,
    };
    // `/dev/null` reads as zero members, whose fingerprint is not 12345.
    expect(() => loadPlanWorkload(plan)).toThrow(/different set/);
  });
});

describe("timing across real processes", () => {
  it("produces one figure per replicate, from processes that actually ran", async () => {
    const workload = uniform(2_000, 100_000, 7);
    const result = await timeAcrossProcesses(
      workload,
      [{ id: "sorted-array" }, { id: "set" }],
      ["and"],
      // Under vitest the parent's own loader is vite-node, which is not a node
      // flag a child can inherit, so the child is told how to read TypeScript
      // the same way the isolation tests do it.
      { replicates: 3, rounds: 3, iterations: 5, execArgv: TSX },
    );

    expect(result.lost).toEqual([]);
    expect(result.cells).toHaveLength(2);
    for (const cell of result.cells) {
      expect(cell.replicates).toBe(3);
      expect(cell.perReplicate).toHaveLength(3);
      for (const value of cell.perReplicate) expect(value).toBeGreaterThan(0);
      // Three separate processes have three separate answers. Identical figures
      // would mean the parent measured once and copied it.
      expect(new Set(cell.perReplicate).size).toBeGreaterThan(1);
      expect(cell.runToRun).toBeGreaterThan(0);
    }
    expect(result.clock!.replicates).toBe(3);
    expect(result.clock!.alpha).toBeCloseTo(0.25, 10);
  }, 120_000);

  it("names a replicate that produced nothing instead of quietly shrinking k", async () => {
    const workload = uniform(200, 10_000, 3);
    const result = await timeAcrossProcesses(workload, [{ id: "set" }], ["and"], {
      replicates: 2,
      rounds: 2,
      iterations: 2,
      // Far too little time for a child to start, load and measure.
      timeoutMs: 1,
    });
    expect(result.lost).toHaveLength(2);
    expect(result.lost[0]).toMatch(/replicate 1 of 2/);
    expect(result.cells).toEqual([]);
  }, 60_000);
});
