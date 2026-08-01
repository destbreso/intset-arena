import { describe, expect, it } from "vitest";

import {
  abbreviateBytes,
  compactCount,
  PALETTE,
  renderMemoryChart,
  shortWorkloadName,
  spreadLabels,
} from "../src/chart.js";
import { type WorkloadReport } from "../src/report.js";
import { defaultWorkloads, dense, thinlySpread, uniform } from "../src/workloads.js";

/**
 * WCAG relative luminance and contrast, written out rather than eyeballed.
 * A palette that looks fine on my display is not evidence about anyone else's.
 */
const luminance = (hex: string): number => {
  const channel = (value: number): number => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const int = Number.parseInt(hex.slice(1), 16);
  return (
    0.2126 * channel((int >> 16) & 255) +
    0.7152 * channel((int >> 8) & 255) +
    0.0722 * channel(int & 255)
  );
};

const contrast = (a: string, b: string): number => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
};

const reportsFor = (): WorkloadReport[] => [
  {
    workload: thinlySpread(1_000, 1_000_000_000),
    memory: [
      { subject: "sorted-array", reading: { bytes: 4_000, counter: "array-buffers", settled: true } },
      { subject: "typedfastbitset", reading: { bytes: 189_646_168, counter: "array-buffers", settled: true } },
      { subject: "set", reading: { bytes: 31_216, counter: "heap-used", settled: true } },
      { subject: "roaring/bulk", reading: { bytes: 43_360, counter: "own-counter", settled: true } },
      { subject: "roaring-wasm/bulk", reading: { bytes: 9_992, counter: "serialized-size", settled: true } },
    ],
  },
  {
    workload: uniform(100_000, 10_000_000),
    memory: [
      { subject: "sorted-array", reading: { bytes: 397_996, counter: "array-buffers", settled: true } },
      { subject: "typedfastbitset", reading: { bytes: 1_376_248, counter: "array-buffers", settled: true } },
      { subject: "set", reading: { bytes: 2_098_000, counter: "heap-used", settled: true } },
      // Deliberately absent: the subject did not complete on this shape.
      { subject: "roaring-wasm/bulk", reading: { bytes: 200_230, counter: "serialized-size", settled: true } },
    ],
  },
  {
    workload: dense(0.5, 1_000_000),
    memory: [
      { subject: "sorted-array", reading: { bytes: 2_000_040, counter: "array-buffers", settled: true } },
      { subject: "typedfastbitset", reading: { bytes: 163_832, counter: "array-buffers", settled: true } },
      { subject: "set", reading: { bytes: 10_496_496, counter: "heap-used", settled: true } },
      { subject: "roaring/bulk", reading: { bytes: 131_824, counter: "own-counter", settled: true } },
      { subject: "roaring-wasm/bulk", reading: { bytes: 131_208, counter: "serialized-size", settled: true } },
    ],
  },
];

describe("the chart survives a README", () => {
  const svg = renderMemoryChart(reportsFor(), { title: "bytes held" });

  it("never asks the viewer's operating system what color the page is", () => {
    // An <img> resolves prefers-color-scheme against the OS, not the page, so a
    // dark-mode reader on npm's white page would get light text on white.
    expect(svg).not.toContain("prefers-color-scheme");
    expect(svg).not.toContain("@media");
  });

  it("uses no CSS variables, which librsvg renders as black", () => {
    expect(svg).not.toContain("var(--");
    expect(svg).not.toContain("currentColor");
  });

  it("paints its own background instead of inheriting one", () => {
    expect(svg).toContain(`fill="${PALETTE.background}"`);
    expect(svg.indexOf("<rect")).toBeLessThan(svg.indexOf("<text"));
  });

  it("meets WCAG AA against the background it paints", () => {
    // 4.5:1 for text, which the ink and muted grey are used for.
    expect(contrast(PALETTE.ink, PALETTE.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(PALETTE.muted, PALETTE.background)).toBeGreaterThanOrEqual(4.5);
    // Series colors label their own line, so they are text too.
    for (const color of PALETTE.series) {
      expect(contrast(color, PALETTE.background)).toBeGreaterThanOrEqual(4.5);
    }
  });

  /**
   * Color is not the only channel that identifies a line.
   *
   * The first version of this test asserted a contrast ratio between adjacent
   * series colors, which is the wrong instrument: contrast ratio is a function
   * of luminance alone, so it calls a dark blue and a dark rust indistinguishable
   * when they are obvious, and would call a red and a green identical. The
   * property that actually matters is WCAG 1.4.1, which is about not encoding
   * information in color by itself.
   */
  it("labels every line, so color is not the only channel", () => {
    const svg2 = renderMemoryChart(reportsFor());
    const subjects = new Set(reportsFor().flatMap((report) => report.memory.map((cell) => cell.subject)));
    for (const subject of subjects) {
      expect(svg2).toContain(`>${subject}</text>`);
    }
    // And the colors are at least all distinct from one another.
    expect(new Set(PALETTE.series).size).toBe(PALETTE.series.length);
  });

  it("splits the panels by counter and labels what each one measures", () => {
    for (const counter of ["array-buffers", "heap-used", "own-counter", "serialized-size"]) {
      expect(svg).toContain(counter);
    }
    expect(svg).toContain("integer-exact");
    expect(svg).toContain("different quantity");
  });

  /**
   * The failure cells are the interesting ones, so a line must break at a gap
   * rather than run straight through it. A path drawn across a missing point
   * would draw a measurement that never happened.
   */
  it("breaks the line where a subject did not complete", () => {
    const roaring = svg.split("\n").filter((line) => line.includes("#6b3fa0") || line.includes("path"));
    const paths = roaring.filter((line) => line.startsWith("<path"));
    // At least one path restarts with a second M, which is the gap.
    expect(paths.some((path) => (path.match(/M/g) ?? []).length > 1)).toBe(true);
  });

  it("is well formed and self contained", () => {
    expect(svg.startsWith("<svg xmlns=")).toBe(true);
    expect(svg.trimEnd().endsWith("</svg>")).toBe(true);
    // Nothing is fetched at render time. The xmlns URI is an identifier rather
    // than a request, so the check is for references, not for the string http.
    expect(svg).not.toMatch(/\shref=|xlink:href|<image|url\(/);
    // Balanced tags, checked crudely but enough to catch a truncated render.
    expect((svg.match(/<svg/g) ?? []).length).toBe(1);
    expect((svg.match(/<\/svg>/g) ?? []).length).toBe(1);
  });

  it("does not fall over on an empty run", () => {
    expect(renderMemoryChart([])).toContain("<svg");
  });
});

describe("chart labels", () => {
  it("abbreviates bytes without inventing precision", () => {
    expect(abbreviateBytes(4_000)).toBe("4.0 kB");
    expect(abbreviateBytes(343_721_048)).toBe("344 MB");
    expect(abbreviateBytes(999)).toBe("999 B");
    expect(abbreviateBytes(1e9)).toBe("1.0 GB");
  });

  it("abbreviates counts", () => {
    expect(compactCount(1_000)).toBe("1k");
    expect(compactCount(1_000_000_000)).toBe("1G");
    expect(compactCount(999)).toBe("999");
  });

  /**
   * The tick has to distinguish, not merely be short. Dropping the parameters
   * put three ticks reading "uniform" on one axis for three workloads three
   * orders of magnitude apart.
   */
  it("gives every default workload a distinct tick label", () => {
    const names = defaultWorkloads().map((workload) => shortWorkloadName(workload.name));
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name.length).toBeLessThanOrEqual(14);
    expect(names).toContain("thin 1k/1G");
    expect(names).toContain("unif 100k/10M");
    expect(names).toContain("dense 50%/1M");
  });

  it("pushes colliding labels apart without reordering them", () => {
    // Three subjects reading the same bytes, which happens constantly here.
    const spread = spreadLabels([100, 100, 100], 13);
    expect(spread).toEqual([100, 113, 126]);
    // An already separated set is left where it is.
    expect(spreadLabels([10, 40, 80], 13)).toEqual([10, 40, 80]);
    // Order is preserved even when the input is not sorted.
    const mixed = spreadLabels([50, 10, 51], 13);
    expect(mixed[1]).toBeLessThan(mixed[0]!);
    expect(mixed[0]).toBeLessThan(mixed[2]!);
  });
});
