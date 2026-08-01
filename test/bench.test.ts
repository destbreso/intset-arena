import { describe, expect, it } from "vitest";

import { checkAgainstSet, ELIMINATION_MARGIN, raceOp, readSink } from "../src/bench.js";
import { portableSerializedBytes, profileContainers } from "../src/container-model.js";
import { bestOfPanelReference, combinatorialReference, referenceFor } from "../src/optimality.js";
import { nativeSet, sortedArray, toRanges } from "../src/adapters.js";
import { type Subject } from "../src/types.js";
import { solidRun, uniform } from "../src/workloads.js";

const setSubject = (nativeSet() as { subject: Subject }).subject;
const arraySubject = (sortedArray() as { subject: Subject }).subject;

const arm = (subject: Subject, left: Uint32Array, right: Uint32Array) => ({
  subject,
  left: subject.build(left),
  right: subject.build(right),
});

describe("racing an operation", () => {
  const a = uniform(2_000, 100_000, 1).values;
  const b = uniform(2_000, 100_000, 2).values;

  it("times every arm inside each round rather than one arm at a time", () => {
    const rows = raceOp("and", [arm(arraySubject, a, b), arm(setSubject, a, b)], {
      rounds: 5,
      iterations: 10,
    });
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.rounds).toBe(5);
      expect(row.nsPerOp).toBeGreaterThan(0);
      // The spread travels with the figure, so an unstable row reads as unstable.
      expect(row.maxNsPerOp).toBeGreaterThanOrEqual(row.minNsPerOp);
    }
  });

  it("consumes every result, so the calls cannot be eliminated", () => {
    const before = readSink();
    raceOp("or", [arm(arraySubject, a, b)], { rounds: 3, iterations: 5, warmup: 1 });
    expect(readSink()).not.toBe(before);
  });

  /**
   * A subject names itself, and that is not always enough to tell two arms
   * apart. Racing two builds of one package against each other is the case that
   * found this: both call themselves the same thing, so the table came back
   * with two rows under one label, which still looks like a result.
   */
  it("keeps two arms distinguishable when the subject names them identically", () => {
    const rows = raceOp(
      "and",
      [
        { ...arm(arraySubject, a, b), label: "before/bulk" },
        { ...arm(arraySubject, a, b), label: "after/bulk" },
      ],
      { rounds: 3, iterations: 5, warmup: 1 },
    );
    expect(rows.map((row) => row.subject).sort()).toEqual(["after/bulk", "before/bulk"]);
  });

  it("falls back to the subject's own name when no label is given", () => {
    const rows = raceOp("and", [arm(arraySubject, a, b)], { rounds: 3, iterations: 5, warmup: 1 });
    expect(rows[0]!.subject).toBe("sorted Uint32Array");
  });

  it("skips a subject that does not implement the operation instead of crediting it", () => {
    const opless: Subject<Uint32Array> = {
      name: "no-ops",
      storage: "typed-array",
      build: (values) => Uint32Array.from(values),
      has: () => true,
      size: (set) => set.length,
    };
    const rows = raceOp("and", [arm(opless as Subject, a, b), arm(arraySubject, a, b)], {
      rounds: 3,
      iterations: 5,
      warmup: 1,
    });
    expect(rows.map((row) => row.subject)).toEqual(["sorted Uint32Array"]);
  });

  /**
   * The guard exists because typedfastbitset's own published suite reported all
   * seven of its contestants between 244 and 277 million operations per second
   * on the query workload, plain `Set` at 274 million among them, which is what
   * an eliminated call looks like rather than seven fast libraries. A benchmark
   * that cannot notice that is not measuring anything.
   */
  it("flags a call that is not distinguishable from doing nothing", () => {
    const pretend: Subject<Uint32Array> = {
      name: "pretend",
      storage: "typed-array",
      build: (values) => Uint32Array.from(values),
      has: () => true,
      size: (set) => set.length,
      ops: {
        // Returns immediately without looking at either operand.
        and: (left) => left,
        cardinality: () => 1,
      },
    };
    // Raced against a real arm, which is how the arena always uses this: a lone
    // arm keeps the call site monomorphic and the engine inlines the harness
    // around it, which shifts the floor rather than the verdict.
    const rows = raceOp("and", [arm(pretend as Subject, a, b), arm(arraySubject, a, b)], {
      rounds: 5,
      iterations: 50,
      warmup: 2,
    });
    const fake = rows.find((row) => row.subject === "pretend");
    const real = rows.find((row) => row.subject === "sorted Uint32Array");
    expect(fake?.suspectedElimination).toBeDefined();
    expect(fake?.suspectedElimination).toContain("not having happened");
    expect(real?.suspectedElimination).toBeUndefined();
    // The margin the verdict rests on, measured rather than asserted: the fake
    // call sits under the line and the real one is two orders of magnitude past
    // it, which is the whole reason a chosen threshold is safe here.
    expect(fake!.nsPerOp / fake!.floorNsPerOp).toBeLessThan(ELIMINATION_MARGIN);
    expect(real!.nsPerOp / real!.floorNsPerOp).toBeGreaterThan(ELIMINATION_MARGIN * 20);
  });

  it("does not flag an operation that really does the work", () => {
    const rows = raceOp("and", [arm(arraySubject, a, b)], { rounds: 3, iterations: 10, warmup: 1 });
    expect(rows[0]?.suspectedElimination).toBeUndefined();
    expect(rows[0]?.floorNsPerOp).toBeGreaterThan(0);
    // Real work, so the row sits far above the cost of doing nothing.
    expect(rows[0]!.nsPerOp).toBeGreaterThan(rows[0]!.floorNsPerOp * 10);
  });

  /**
   * The regression that matters, because three earlier versions of this guard
   * fired on true results and on none of the fake ones.
   *
   * All three bounded the call by bytes. The last of them took what the subject
   * HOLDS as what it must READ, which a compressed representation contradicts by
   * design: roaring compares container keys and skips whole containers, so on a
   * solid run of a million integers it came out at an implied 3,779 GB/s and was
   * called eliminated for having intersected two run containers in two
   * microseconds. Being small and therefore fast has to read as passing.
   */
  it("does not flag a compressed subject for being small and therefore fast", () => {
    const run = solidRun(1_000_000, 10_000_000);
    const shifted = Uint32Array.from(run.values.map((value) => value + 1));
    // What the format really stores for a solid run: a handful of run containers,
    // and the model is byte-exact against roaring itself on this shape.
    expect(portableSerializedBytes(profileContainers(run.values))).toBeLessThan(1_000);

    const compressed: Subject<Array<[number, number]>> = {
      name: "run-encoded",
      storage: "typed-array",
      build: (values) => toRanges(values),
      has: () => true,
      size: (set) => set.reduce((total, [from, to]) => total + (to - from), 0),
      ops: {
        // A real intersection, over runs instead of over members.
        and: (left, right) => {
          const out: Array<[number, number]> = [];
          let i = 0;
          let j = 0;
          while (i < left.length && j < right.length) {
            const from = Math.max(left[i]![0], right[j]![0]);
            const to = Math.min(left[i]![1], right[j]![1]);
            if (from < to) out.push([from, to]);
            if (left[i]![1] < right[j]![1]) i++;
            else j++;
          }
          return out;
        },
        cardinality: (set) => set.reduce((total, [from, to]) => total + (to - from), 0),
      },
    };

    const [row] = raceOp("and", [arm(compressed as Subject, run.values, shifted)], {
      rounds: 5,
      iterations: 20,
      warmup: 2,
    });
    expect(row?.suspectedElimination).toBeUndefined();
  });

  it("measures the floor in the same rounds rather than assuming one", () => {
    const rows = raceOp("and", [arm(arraySubject, a, b), arm(setSubject, a, b)], {
      rounds: 5,
      iterations: 10,
    });
    // One floor for the race, so the rows are judged against the same thing.
    expect(new Set(rows.map((row) => row.floorNsPerOp)).size).toBe(1);
    // And the floor is a real per-call cost, not zero and not a wild number.
    expect(rows[0]!.floorNsPerOp).toBeGreaterThan(0);
    expect(rows[0]!.floorNsPerOp).toBeLessThan(1_000);
  });
});

describe("checking a subject against a plain Set", () => {
  const a = uniform(1_000, 50_000, 3).values;
  const b = uniform(1_000, 50_000, 4).values;

  it.each(["and", "or", "andNot", "xor"] as const)("agrees on %s", (op) => {
    expect(checkAgainstSet(arraySubject, op, a, b).agrees).toBe(true);
    expect(checkAgainstSet(setSubject, op, a, b).agrees).toBe(true);
  });

  it("catches a subject that returns the wrong members", () => {
    const wrong: Subject<Uint32Array> = {
      name: "wrong",
      storage: "typed-array",
      build: (values) => Uint32Array.from(values),
      has: () => true,
      size: (set) => set.length,
      ops: {
        and: (left) => left, // returns the left operand instead of the intersection
        cardinality: (set) => set.length,
        checksum: (set) => {
          let total = 0;
          for (const value of set) total += value;
          return total;
        },
      },
    };
    const result = checkAgainstSet(wrong as Subject, "and", a, b);
    expect(result.agrees).toBe(false);
    expect(result.detail).toContain("a Set gives");
  });
});

describe("optimality references", () => {
  it("uses the combinatorial floor for a uniform draw", () => {
    const workload = uniform(1_000, 1_000_000_000, 7);
    const reference = combinatorialReference(workload);
    expect(reference.meaningful).toBe(true);
    expect(reference.bytes).toBeGreaterThan(0);
    // Roughly log2(1e9 choose 1000) / 8, which is a few kilobytes.
    expect(reference.bytes).toBeGreaterThan(2_000);
    expect(reference.bytes).toBeLessThan(5_000);
  });

  /**
   * A solid run is combinatorially indistinguishable from any other subset of
   * the same size, so the bound stays in the megabytes while a run container
   * stores the set in bytes. Reporting that ratio would be arithmetic about the
   * wrong quantity.
   */
  it("refuses the combinatorial floor on structured data and falls back", () => {
    const workload = solidRun(1_000_000, 10_000_000);
    const reference = combinatorialReference(workload);
    expect(reference.meaningful).toBe(false);
    expect(reference.validity).toContain("not applicable");

    const measured = new Map([["roaring", 96], ["sorted Uint32Array", 4_000_000]]);
    const chosen = referenceFor(workload, measured);
    expect(chosen.kind).toBe("best-of-panel");
    expect(chosen.bytes).toBe(96);
  });

  it("says out loud that best-of-panel is a comparison and not a bound", () => {
    const reference = bestOfPanelReference(new Map([["a", 100], ["b", 250]]));
    expect(reference.bytes).toBe(100);
    expect(reference.validity).toContain("rather than a bound");
  });
});
