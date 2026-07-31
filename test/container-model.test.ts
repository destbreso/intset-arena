import { createRequire } from "node:module";

import { describe, expect, it } from "vitest";

import {
  ARRAY_TO_BITMAP,
  chooseKind,
  containerCosts,
  describeProfile,
  portableSerializedBytes,
  profileContainers,
} from "../src/container-model.js";
import { combinatorialReference } from "../src/optimality.js";
import {
  clustered,
  combinatorialBoundBytes,
  dense,
  solidRun,
  thinlySpread,
  uniform,
} from "../src/workloads.js";

const require = createRequire(import.meta.url);

interface RoaringCtor {
  new (): {
    addMany: (values: number[]) => void;
    runOptimize: () => boolean;
    getSerializationSizeInBytes: (portable: boolean) => number;
    statistics: () => {
      arrayContainers: number;
      bitsetContainers: number;
      runContainers: number;
      bytesInArrayContainers: number;
      bytesInBitsetContainers: number;
      bytesInRunContainers: number;
    };
  };
}

let RoaringBitmap32: RoaringCtor | null = null;
try {
  ({ RoaringBitmap32 } = require("roaring") as { RoaringBitmap32: RoaringCtor });
} catch {
  RoaringBitmap32 = null;
}

const WORKLOADS = [
  thinlySpread(1_000, 1_000_000_000),
  uniform(1_000, 1_000_000_000),
  uniform(100_000, 10_000_000),
  uniform(1_000_000, 10_000_000),
  clustered(1_000, 1_000, 10_000_000),
  clustered(3, 10, 1_000_000),
  solidRun(1_000_000, 10_000_000),
  dense(0.5, 1_000_000),
  uniform(4_096, 65_536),
  uniform(4_097, 65_536),
];

describe("the container cost model is derived, not guessed", () => {
  it("puts the array-to-bitmap threshold exactly where the format does", () => {
    // 2n < 8192 is the whole derivation, and it lands on the format's 4096.
    expect(ARRAY_TO_BITMAP).toBe(4_096);
    expect(containerCosts(4_095, 4_095).array).toBeLessThan(containerCosts(4_095, 4_095).bitmap);
    expect(containerCosts(4_097, 4_097).array).toBeGreaterThan(containerCosts(4_097, 4_097).bitmap);
  });

  it("prefers runs exactly while 4r + 2 beats the alternative", () => {
    // Against an array: 4r + 2 < 2n.
    expect(chooseKind(100, 49)).toBe("run"); // 198 < 200
    expect(chooseKind(100, 50)).toBe("array"); // 202 > 200
    // Against a bitmap: 4r + 2 <= 8192, so r <= 2047.
    expect(chooseKind(60_000, 2_047)).toBe("run"); // 8190 < 8192
    expect(chooseKind(60_000, 2_048)).toBe("bitmap"); // 8194 > 8192
  });

  it("refuses unsorted input instead of computing a meaningless run count", () => {
    expect(() => profileContainers(Uint32Array.from([5, 3, 9]))).toThrow(/sorted/);
    expect(() => profileContainers(Uint32Array.from([1, 1, 2]))).toThrow(/deduplicated/);
  });

  /**
   * A mean cannot choose a representation, because the choice is per container.
   * This workload is deliberately bimodal: no container holds anything near the
   * mean, so a classifier reading the mean would describe a container that does
   * not exist.
   */
  it("describes a bimodal workload as mixed rather than by its mean", () => {
    const values: number[] = [];
    for (let i = 0; i < 8_000; i++) values.push(i); // one very full container
    for (let c = 1; c <= 20; c++) values.push(c * 65_536 * 3 + 7); // twenty with one member
    const profile = profileContainers(Uint32Array.from(values.sort((a, b) => a - b)), false);

    expect(profile.homogeneous).toBe(false);
    expect(profile.counts.bitmap).toBe(1);
    expect(profile.counts.array).toBe(20);
    // The mean sits at roughly 382, in the array regime, and describes nothing:
    // no container holds 382 members.
    expect(profile.meanMembersPerContainer).toBeGreaterThan(300);
    for (const container of profile.containers) {
      expect(container.members === 8_000 || container.members === 1).toBe(true);
    }
    expect(describeProfile(profile)).toContain("mixed");
  });
});

describe.skipIf(RoaringBitmap32 === null)("validated against roaring itself", () => {
  const build = (values: Uint32Array) => {
    const bitmap = new RoaringBitmap32!();
    bitmap.addMany(Array.from(values));
    bitmap.runOptimize();
    return bitmap;
  };

  it.each(WORKLOADS.map((w) => [w.name, w] as const))("picks the same containers as roaring on %s", (_name, workload) => {
    const profile = profileContainers(workload.values, true);
    const stats = build(workload.values).statistics();
    expect([profile.counts.array, profile.counts.bitmap, profile.counts.run]).toEqual([
      stats.arrayContainers,
      stats.bitsetContainers,
      stats.runContainers,
    ]);
  });

  it.each(WORKLOADS.map((w) => [w.name, w] as const))("predicts payload bytes exactly on %s", (_name, workload) => {
    const profile = profileContainers(workload.values, true);
    const stats = build(workload.values).statistics();
    const actual =
      stats.bytesInArrayContainers + stats.bytesInBitsetContainers + stats.bytesInRunContainers;
    expect(profile.predictedBytes).toBe(actual);
  });

  it.each(WORKLOADS.map((w) => [w.name, w] as const))("predicts the portable size exactly on %s", (_name, workload) => {
    const profile = profileContainers(workload.values, true);
    expect(portableSerializedBytes(profile)).toBe(build(workload.values).getSerializationSizeInBytes(true));
  });
});

describe("the information bound is used only where it binds", () => {
  /**
   * A counting argument: there are C(u, n) subsets, so no encoding can be
   * shorter than log2 of that on average, and a uniform draw is the average
   * case. A representation that came in under it would be impossible, so any
   * such result means the two quantities being compared are not the same object.
   *
   * They were not, once. Comparing container payload against the bound had a
   * uniform draw of 1,000 from a billion at 2,000 bytes against a 2,671-byte
   * floor, because the payload omits the container keys and so is not a
   * self-describing encoding. The complete portable size is 9,992.
   */
  it.each([
    [1_000, 1_000_000_000],
    [10_000, 1_000_000_000],
    [100_000, 10_000_000],
    [1_000_000, 10_000_000],
  ])("never has a uniform draw of %i over %i beating the floor", (n, universe) => {
    const workload = uniform(n, universe, 5);
    const encoded = portableSerializedBytes(profileContainers(workload.values));
    const floor = combinatorialBoundBytes(workload.values.length, workload.universe);
    expect(encoded).toBeGreaterThan(floor);
  });

  it("keeps the bound for an unstructured draw", () => {
    expect(combinatorialReference(uniform(100_000, 10_000_000, 6)).meaningful).toBe(true);
  });

  it("drops the bound when a real representation beats it", () => {
    const reference = combinatorialReference(solidRun(1_000_000, 10_000_000));
    expect(reference.meaningful).toBe(false);
    expect(reference.validity).toContain("not applicable");
  });
});
