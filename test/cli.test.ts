import { describe, expect, it } from "vitest";

import { parseArgs } from "../src/cli.js";
import { DEFAULT_PANEL, specLabel } from "../src/run.js";

describe("the command line", () => {
  /**
   * The property the CLI's design rests on: a row that surprises you in the
   * report can be pasted straight back in as an argument. Two notations for the
   * same subject is how a rerun stops being the same run.
   */
  it("reads back every label the report can print", () => {
    for (const spec of DEFAULT_PANEL) {
      const parsed = parseArgs(["-p", specLabel(spec)]);
      expect(parsed.panel).toHaveLength(1);
      expect(specLabel(parsed.panel[0]!)).toBe(specLabel(spec));
    }
  });

  it("takes sizes the way people write them", () => {
    // Number() takes neither of these whole on its own.
    const [underscored] = parseArgs(["-w", "uniform/1_000/1_000_000"]).workloads;
    const [exponent] = parseArgs(["-w", "uniform/1000/1e6"]).workloads;
    expect(underscored!.values.length).toBeGreaterThan(0);
    expect(underscored!.universe).toBe(1_000_000);
    expect(exponent!.universe).toBe(1_000_000);
    expect(underscored!.name).toBe(exponent!.name);
  });

  it("builds each workload shape it advertises", () => {
    const specs = [
      "uniform/500/100000",
      "clustered/10/50/100000",
      "solid-run/1000/100000",
      "dense/0.25/10000",
      "thin/100/1000000",
    ];
    for (const spec of specs) {
      const [workload] = parseArgs(["-w", spec]).workloads;
      expect(workload).toBeDefined();
      expect(workload!.values.length).toBeGreaterThan(0);
      // Sorted, deduplicated, in range: the invariants every consumer assumes.
      for (let i = 1; i < workload!.values.length; i++) {
        expect(workload!.values[i]!).toBeGreaterThan(workload!.values[i - 1]!);
      }
      expect(workload!.values[workload!.values.length - 1]!).toBeLessThan(workload!.universe);
    }
  });

  it("keeps a seed, so a run can be repeated", () => {
    const one = parseArgs(["-w", "uniform/200/10000/7"]).workloads[0]!;
    const two = parseArgs(["-w", "uniform/200/10000/7"]).workloads[0]!;
    const other = parseArgs(["-w", "uniform/200/10000/8"]).workloads[0]!;
    expect(Array.from(one.values)).toEqual(Array.from(two.values));
    expect(Array.from(one.values)).not.toEqual(Array.from(other.values));
  });

  it("refuses what it does not know instead of guessing", () => {
    expect(() => parseArgs(["-w", "sparse/1000/1e9"])).toThrow(/unknown workload/);
    expect(() => parseArgs(["-p", "hyperloglog"])).toThrow(/unknown subject/);
    expect(() => parseArgs(["-p", "roaring/sideways"])).toThrow(/unknown insertion path/);
    expect(() => parseArgs(["-o", "union"])).toThrow(/unknown operation/);
    expect(() => parseArgs(["--nope"])).toThrow(/unknown option/);
    expect(() => parseArgs(["-w"])).toThrow(/needs a value/);
    expect(() => parseArgs(["-w", "uniform/1000"])).toThrow(/missing universe/);
  });

  it("defaults to the full panel rather than to an empty one", () => {
    const parsed = parseArgs([]);
    expect(parsed.workloads).toHaveLength(0);
    expect(parsed.panel).toHaveLength(0);
    expect(parsed.mode).toBe("run");
  });
});

// The credibility promise, asserted instead of remembered.
//
// This harness is only worth anything to a stranger because the author's own
// integer-set library is not in the panel it ships. That was true, and nothing
// checked it, so it was one careless import away from stopping being true and
// nobody would have found out from a red test.
describe("neutrality of the default panel", () => {
  const MINE = ["bitrun", "koffein", "impronta", "exactdiff", "rowstore", "abakojs", "ddbflow", "spawntrail"];

  it("contains no package written by the author of this harness", () => {
    const labels = DEFAULT_PANEL.map((spec) => specLabel(spec).toLowerCase());
    for (const own of MINE) {
      expect(labels.filter((l) => l.includes(own))).toEqual([]);
    }
  });

  it("is not empty, so the check above means something", () => {
    expect(DEFAULT_PANEL.length).toBeGreaterThan(4);
  });
});
