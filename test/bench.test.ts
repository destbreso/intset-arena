import { describe, expect, it } from "vitest";

import { checkAgainstSet, raceOp, readSink } from "../src/bench.js";
import { bestOfPanelReference, combinatorialReference, referenceFor } from "../src/optimality.js";
import { nativeSet, sortedArray } from "../src/adapters.js";
import { type Subject } from "../src/types.js";
import { solidRun, uniform } from "../src/workloads.js";

const setSubject = (nativeSet() as { subject: Subject }).subject;
const arraySubject = (sortedArray() as { subject: Subject }).subject;

const arm = (subject: Subject, left: Uint32Array, right: Uint32Array, bytesTouched = 0) => ({
  subject,
  left: subject.build(left),
  right: subject.build(right),
  bytesTouched,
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
   * The guard exists because the incumbent's own suite reported all seven of its
   * contestants between 230 and 282 million operations per second on the query
   * workload, plain `Set` included, which is what an eliminated call looks like.
   * A benchmark that cannot notice that is not measuring anything.
   */
  it("flags a timing too fast for the bytes it claims to have touched", () => {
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
    const [row] = raceOp("and", [arm(pretend as Subject, a, b, 1_000_000_000)], {
      rounds: 3,
      iterations: 20,
      warmup: 1,
    });
    expect(row?.suspectedElimination).toBeDefined();
    expect(row?.suspectedElimination).toContain("eliminated");
  });

  it("does not flag an operation that really does the work", () => {
    const rows = raceOp("and", [arm(arraySubject, a, b, a.length * 8)], {
      rounds: 3,
      iterations: 10,
      warmup: 1,
    });
    expect(rows[0]?.suspectedElimination).toBeUndefined();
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
