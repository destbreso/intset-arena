import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { measureIsolated, siblingPath } from "../src/isolate.js";
import { createSubject, type PanelSpec } from "../src/panel-entry.js";
import { counterDescription, isExact, measuresLiveBytes } from "../src/types.js";

const FIXTURE = fileURLToPath(new URL("./fixtures/split.ts", import.meta.url));
const PANEL_ENTRY = siblingPath("panel-entry", new URL("../src/run.ts", import.meta.url).href);
const TSX = ["--import", "tsx"];

/** Values spread thinly enough that every one of them lands in its own block. */
const thin = (n: number, stride: number): number[] => Array.from({ length: n }, (_, i) => i * stride);

const measure = (spec: Record<string, unknown>, values: number[]): ReturnType<typeof measureIsolated> =>
  measureIsolated({
    module: PANEL_ENTRY,
    exportName: "createSubject",
    spec,
    values,
    timeoutMs: 60_000,
    execArgv: TSX,
  });

describe("a subject whose bytes live in two places", () => {
  it("labels the sum as its own counter, not as either half", () => {
    expect(measuresLiveBytes("heap-and-buffers")).toBe(true);
    // Not exact, and for a stated reason: a sum is only as resolvable as its
    // coarsest term, and the heap half is not byte-exact.
    expect(isExact("heap-and-buffers")).toBe(false);
    expect(counterDescription("heap-and-buffers")).toContain("disjoint regions");
  });

  /**
   * The measurement that forced the class to exist.
   *
   * One subject, identical bytes, two filings. Filed as `typed-array` it reports
   * essentially nothing, because V8 keeps a small typed array's 216-byte wrapper
   * on the heap and allocates no external backing store worth counting. That is
   * not a number with a wide error bar, it is a number with the wrong sign of
   * usefulness: it says a set costs nothing.
   *
   * A benchmark that printed it would have handed the crown to whichever subject
   * happened to allocate in the region its assigned counter cannot see.
   */
  it("reads megabytes as mixed and almost zero as typed-array, for the same set", async () => {
    const values = thin(10_000, 100_003);

    const asMixed = await measure({ id: "split", module: FIXTURE, storage: "mixed" }, values);
    const asTyped = await measure({ id: "split", module: FIXTURE, storage: "typed-array" }, values);

    expect(asMixed.status).toBe("ok");
    expect(asTyped.status).toBe("ok");
    if (asMixed.status !== "ok" || asTyped.status !== "ok") return;

    expect(asMixed.reading.counter).toBe("heap-and-buffers");
    expect(asMixed.reading.settled).toBe(true);
    expect(asMixed.reading.bytes).toBeGreaterThan(1_000_000);

    expect(asTyped.reading.counter).toBe("array-buffers");
    // The whole finding in one assertion: the counter that cannot see these
    // bytes reports under a hundredth of what holding them costs.
    expect(asTyped.reading.bytes).toBeLessThan(asMixed.reading.bytes / 100);
  });

  it("prints the split in the cell rather than only the total", async () => {
    const outcome = await measure({ id: "split", module: FIXTURE, storage: "mixed" }, thin(5_000, 100_003));
    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") return;
    expect(outcome.reading.caveat).toContain("typed arrays");
    expect(outcome.reading.caveat).toContain("V8 heap");
    expect(outcome.reading.caveat).toContain("disjoint regions");
  });
});

describe("subjects the arena has never heard of", () => {
  /**
   * The panel is the field as it stood, not a claim that the field is closed. A
   * benchmark only its author can add subjects to is a leaderboard, and it is
   * also the only honest way for me to weigh my own libraries in here: the door
   * has to be the same width for everyone.
   */
  it("loads one from a module path and measures it under the same protocol", async () => {
    const outcome = await measure({ id: "split", module: FIXTURE }, thin(2_000, 100_003));
    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") return;
    expect(outcome.reading.counter).toBe("heap-and-buffers");
    expect(outcome.size).toBe(2_000);
  });

  it("accepts a named export that is a subject rather than a factory", async () => {
    const spec: PanelSpec = { id: "split", module: FIXTURE, exportName: "subject" };
    const subject = await createSubject(spec);
    expect(subject.storage).toBe("mixed");
    expect(subject.size(subject.build(Uint32Array.from([1, 2, 3])))).toBe(3);
  });

  it("says which export it looked for when the module has no such thing", async () => {
    await expect(
      createSubject({ id: "split", module: FIXTURE, exportName: "notThere" }),
    ).rejects.toThrow(/no export "notThere"/);
  });

  it("reports an unreachable module as an absent subject, not a crashed run", async () => {
    const outcome = await measure({ id: "ghost", module: "./no-such-package-anywhere.js" }, [1, 2, 3]);
    expect(outcome.status).toBe("threw");
  });
});
