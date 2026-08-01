import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { measureIsolated, siblingPath } from "../src/isolate.js";
import { createSubject, type PanelSpec } from "../src/panel-entry.js";
import { settleCounter } from "../src/memory.js";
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

describe("the heap counter cannot tell a set from the code that builds it", () => {
  /**
   * The finding, reproduced rather than described.
   *
   * Both children measure the same subject holding the same set. One builds it
   * once and throws that away first; the other does not, and pays for compiling
   * the build path inside its measurement window. The gap is compiled code,
   * inline caches and hidden classes, all of which live on the heap and survive
   * a collection, and all of which the counter hands to the subject.
   *
   * This one hid for a long time because it is invisible exactly where nobody
   * is looking: on a subject holding megabytes it is under one percent. It only
   * becomes visible on the subjects that are doing well, where it can be most
   * of the cell.
   */
  it("adds a fixed cost that does not scale with the set, so it only misleads about the winners", async () => {
    const spec = { id: "split", module: FIXTURE, storage: "mixed" };
    const cold = async (n: number): Promise<number> => {
      const outcome = await measureIsolated({
        module: PANEL_ENTRY,
        exportName: "createSubject",
        spec,
        values: thin(n, 100_003),
        skipWarmUp: true,
        timeoutMs: 60_000,
        execArgv: TSX,
      });
      return outcome.status === "ok" ? outcome.reading.bytes : -1;
    };
    const warm = async (n: number): Promise<number> => {
      const outcome = await measure(spec, thin(n, 100_003));
      return outcome.status === "ok" ? outcome.reading.bytes : -1;
    };

    const [coldSmall, warmSmall, coldLarge, warmLarge] = await Promise.all([
      cold(40),
      warm(40),
      cold(400),
      warm(400),
    ]);

    const offsetSmall = coldSmall - warmSmall;
    const offsetLarge = coldLarge - warmLarge;

    // A real cost, in both cases.
    expect(offsetSmall).toBeGreaterThan(4_000);
    expect(offsetLarge).toBeGreaterThan(4_000);

    // And the same cost: it is the compiled code, which does not get bigger
    // because the set did. Measured at 11,928 bytes for this fixture at 40, 100
    // and 400 blocks alike.
    expect(offsetSmall).toBeGreaterThan(offsetLarge / 2);
    expect(offsetSmall).toBeLessThan(offsetLarge * 2);

    // Which is exactly why it hid. A fixed offset is most of a small reading and
    // a rounding error on a large one, so the subjects it slanders are the ones
    // holding the least, which are the ones a compressed-set benchmark is for.
    expect(coldSmall / warmSmall).toBeGreaterThan((coldLarge / warmLarge) * 1.3);
  });

  it("says on the cell whether the build path had been run before", async () => {
    const spec = { id: "split", module: FIXTURE, storage: "mixed" };
    const values = thin(400, 100_003);
    const cold = await measureIsolated({
      module: PANEL_ENTRY,
      exportName: "createSubject",
      spec,
      values,
      skipWarmUp: true,
      timeoutMs: 60_000,
      execArgv: TSX,
    });
    const warm = await measure(spec, values);
    expect(cold.status).toBe("ok");
    expect(warm.status).toBe("ok");
    if (cold.status !== "ok" || warm.status !== "ok") return;
    expect(cold.reading.caveat).toContain("NOT WARMED");
    expect(warm.reading.caveat).toContain("built once and discarded");
  });

  /**
   * And where the figure is small enough to be confusable with the instrument,
   * the cell says so instead of printing a precise-looking number. The drift is
   * measured in the same process rather than assumed, which is the move the
   * throughput axis already makes with its harness floor arm.
   */
  it("refuses to pass off its own drift as a measurement", async () => {
    const outcome = await measure({ id: "split", module: FIXTURE, storage: "js-heap" }, [1, 2, 3]);
    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") return;
    expect(outcome.reading.caveat).toContain("NOT RESOLVABLE");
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

describe("the window has to be quiet before it opens", () => {
  /**
   * The warm-up introduced a failure the warm-up was not supposed to have.
   *
   * Building once and discarding leaves that build's bytes on the heap until the
   * collector takes them, and three fixed passes did not always take 131,072
   * bytes of external backing store. The collection then landed inside the
   * measurement window and freed exactly as much as the measured build had just
   * allocated, so the counter read a net ZERO for sixteen bitmap containers: the
   * cell printed 2,304 bytes for a set that occupies 131,072, with the same
   * subject on two other insertion paths printing 131,072 correctly in the rows
   * beside it. Three answers, one protocol, which is a window that is not
   * quiescent rather than a subject that varies.
   *
   * The pre-measurement settle is now a fixed point on the counter being read.
   */
  it("keeps the reading stable across repeats of the same measurement", async () => {
    const spec = { id: "split", module: FIXTURE, storage: "mixed" };
    const values = thin(3_000, 100_003);
    const readings: number[] = [];
    for (let i = 0; i < 3; i++) {
      const outcome = await measure(spec, values);
      expect(outcome.status).toBe("ok");
      if (outcome.status === "ok") readings.push(outcome.reading.bytes);
    }
    // Three isolated children measuring the same set must not disagree by more
    // than the drift they each report. A cancelled window shows up here as one
    // reading near zero beside two full ones.
    const smallest = Math.min(...readings);
    const largest = Math.max(...readings);
    expect(smallest).toBeGreaterThan(largest * 0.5);
  });

  it("settles the counter itself to a fixed point, not a fixed number of passes", async () => {
    // Allocate and drop a large backing store, then ask for quiet on the counter
    // that would see it. The point is the return value: it says whether the
    // process actually went quiet, rather than assuming three passes did it.
    const churn = (): number => {
      const buffers = Array.from({ length: 32 }, () => new Uint32Array(2_048));
      return buffers.length;
    };
    expect(churn()).toBe(32);
    expect(await settleCounter("array-buffers")).toBe(true);
    const before = process.memoryUsage().arrayBuffers;
    expect(await settleCounter("array-buffers")).toBe(true);
    expect(process.memoryUsage().arrayBuffers).toBe(before);
  });
});
