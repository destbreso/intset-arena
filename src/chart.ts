import { type WorkloadReport } from "./report.js";
import { counterDescription, type Counter } from "./types.js";

/**
 * SVG for a README, which is a hostile rendering target and worth stating why.
 *
 * Three rules, each learned by shipping a chart that broke:
 *
 * `prefers-color-scheme` is useless here. An `<img>` resolves it against the
 * viewer's operating system, not against the page it sits on, so a dark-mode
 * reader on npm's permanently white page gets light text on white.
 *
 * CSS custom properties render black. librsvg, which is what GitHub and npm put
 * in front of an SVG, does not resolve `var()`, so every fill collapses.
 *
 * So: one fixed palette, every color literal, and the background painted rather
 * than assumed. The contrast ratios are asserted in the tests against WCAG AA,
 * because a palette that looks fine on my display is not evidence.
 *
 * The fourth rule is this package's own. A chart is a ranking whether it admits
 * it or not: put an allocator delta and a serialized size on one axis and the
 * reader has compared them, whatever the caption says. So the panels are split
 * by counter, each labeled with what it measures, and nothing is drawn that
 * implies an ordering across a panel boundary.
 */

export const PALETTE = {
  background: "#fbfbfa",
  ink: "#1a1a1a",
  muted: "#55524d",
  grid: "#dedbd5",
  axis: "#8a857d",
  series: ["#1f4e79", "#a03000", "#2d6a2d", "#6b3fa0", "#8a6d00", "#a01050", "#00666e", "#7a2020", "#3d3d3d"],
} as const;

export interface ChartOptions {
  width?: number;
  /** Height of one counter panel's plotting area. */
  panelHeight?: number;
  title?: string;
}

interface Series {
  subject: string;
  counter: Counter;
  /** Bytes per workload index, or null where the subject did not complete. */
  points: Array<number | null>;
}

const escape = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Short axis labels, since a byte count in full does not fit a tick. */
export function abbreviateBytes(value: number): string {
  if (value >= 1e9) return `${(value / 1e9).toFixed(value >= 1e10 ? 0 : 1)} GB`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(value >= 1e7 ? 0 : 1)} MB`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(value >= 1e4 ? 0 : 1)} kB`;
  return `${Math.round(value)} B`;
}

/** 1000 -> 1k. Axis labels have about twelve characters to work with. */
export function compactCount(value: number): string {
  if (value >= 1e9) return `${+(value / 1e9).toFixed(1)}G`;
  if (value >= 1e6) return `${+(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `${+(value / 1e3).toFixed(1)}k`;
  return String(value);
}

/**
 * A tick label short enough to fit and specific enough to tell the shapes apart.
 *
 * The first version dropped everything after the shape name, which put three
 * ticks reading "uniform" on the same axis for three workloads that differ by
 * three orders of magnitude. A label that does not distinguish is worse than a
 * long one, because it looks like it did.
 */
export function shortWorkloadName(name: string): string {
  const thin = /^thinly spread n=(\d+) U=(\d+)$/.exec(name);
  if (thin !== null) return `thin ${compactCount(+thin[1]!)}/${compactCount(+thin[2]!)}`;
  const uniform = /^uniform n=(\d+) U=(\d+)$/.exec(name);
  if (uniform !== null) return `unif ${compactCount(+uniform[1]!)}/${compactCount(+uniform[2]!)}`;
  const clustered = /^clustered (\d+)x(\d+) U=(\d+)$/.exec(name);
  if (clustered !== null) return `clust ${compactCount(+clustered[1]!)}x${compactCount(+clustered[2]!)}`;
  const solid = /^solid run n=(\d+) U=(\d+)$/.exec(name);
  if (solid !== null) return `run ${compactCount(+solid[1]!)}`;
  const dense = /^dense (\d+)% U=(\d+)$/.exec(name);
  if (dense !== null) return `dense ${dense[1]!}%/${compactCount(+dense[2]!)}`;
  return name.length > 14 ? `${name.slice(0, 13)}...` : name;
}

/**
 * Push labels apart so none is written on top of another.
 *
 * Two subjects that land on the same byte count, which happens constantly here
 * because several of them agree exactly, would otherwise print their names in
 * the same place and produce an unreadable smear that still looks like a chart.
 */
export function spreadLabels(positions: readonly number[], minimumGap: number): number[] {
  const order = positions.map((y, index) => ({ y, index })).sort((a, b) => a.y - b.y);
  let previous = Number.NEGATIVE_INFINITY;
  const out = new Array<number>(positions.length);
  for (const entry of order) {
    const y = Math.max(entry.y, previous + minimumGap);
    out[entry.index] = y;
    previous = y;
  }
  return out;
}

function collectSeries(reports: readonly WorkloadReport[]): Series[] {
  const subjects: string[] = [];
  const counters = new Map<string, Counter>();
  for (const report of reports) {
    for (const cell of report.memory) {
      if (cell.reading === undefined) continue;
      if (!counters.has(cell.subject)) {
        counters.set(cell.subject, cell.reading.counter);
        subjects.push(cell.subject);
      }
    }
  }
  return subjects.map((subject) => ({
    subject,
    counter: counters.get(subject)!,
    points: reports.map((report) => {
      const cell = report.memory.find((entry) => entry.subject === subject);
      return cell?.reading?.bytes ?? null;
    }),
  }));
}

/**
 * Bytes held, across workloads, one panel per counter.
 *
 * A log scale is not decoration: the same nine subjects span 4,000 bytes to 343
 * megabytes on one workload, and on a linear axis eight of the nine are a flat
 * line along the bottom.
 */
export function renderMemoryChart(
  reports: readonly WorkloadReport[],
  options: ChartOptions = {},
): string {
  const width = options.width ?? 900;
  const panelHeight = options.panelHeight ?? 150;
  const series = collectSeries(reports);
  if (series.length === 0 || reports.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="40"><rect width="100%" height="100%" fill="${PALETTE.background}"/></svg>`;
  }

  // Panels in the report's order: live-bytes counters first.
  //
  // Anything not named here still gets a panel, appended in the order it was
  // met. A fixed list on its own was a bug waiting for the next counter: it
  // would have silently DROPPED those subjects from the picture, and a missing
  // line reads as "not measured", which is indistinguishable from "measured at
  // zero" and is the one thing a chart of memory must never be ambiguous about.
  const order: Counter[] = [
    "array-buffers",
    "heap-and-buffers",
    "heap-used",
    "own-counter",
    "reserved-upper-bound",
    "serialized-size",
  ];
  const seen = [...new Set(series.map((entry) => entry.counter))];
  const ranked = [
    ...order.filter((counter) => seen.includes(counter)),
    ...seen.filter((counter) => !order.includes(counter)),
  ];
  const panels = ranked
    .map((counter) => ({ counter, series: series.filter((entry) => entry.counter === counter) }))
    .filter((panel) => panel.series.length > 0);

  const values = series.flatMap((entry) => entry.points.filter((point): point is number => point !== null && point > 0));
  const minExp = Math.floor(Math.log10(Math.min(...values)));
  const maxExp = Math.ceil(Math.log10(Math.max(...values)));

  const padLeft = 74;
  const padRight = 210;
  // Room for the panel's own header, which is drawn above its plotting area, on
  // top of the chart title where the two would otherwise collide.
  const padTop = (options.title === undefined ? 0 : 34) + 26;
  const panelGap = 56;
  const plotWidth = width - padLeft - padRight;
  const height = padTop + panels.length * (panelHeight + panelGap);

  const x = (index: number): number =>
    reports.length === 1 ? padLeft + plotWidth / 2 : padLeft + (index / (reports.length - 1)) * plotWidth;

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">`,
    `<rect width="100%" height="100%" fill="${PALETTE.background}"/>`,
  ];

  if (options.title !== undefined) {
    parts.push(
      `<text x="${padLeft}" y="26" font-size="15" font-weight="600" fill="${PALETTE.ink}">${escape(options.title)}</text>`,
    );
  }

  let colorIndex = 0;
  panels.forEach((panel, panelIndex) => {
    const top = padTop + panelIndex * (panelHeight + panelGap);
    const bottom = top + panelHeight;
    const y = (bytes: number): number =>
      bottom - ((Math.log10(bytes) - minExp) / (maxExp - minExp)) * panelHeight;

    parts.push(
      `<text x="${padLeft}" y="${top - 8}" font-size="12" font-weight="600" fill="${PALETTE.ink}">` +
        `${escape(panel.counter)}</text>`,
      `<text x="${padLeft + panel.counter.length * 7.4 + 10}" y="${top - 8}" font-size="10.5" fill="${PALETTE.muted}">` +
        `${escape(counterDescription(panel.counter))}</text>`,
    );

    // Decade gridlines, labeled on the left.
    for (let exp = minExp; exp <= maxExp; exp++) {
      const gy = y(10 ** exp);
      parts.push(
        `<line x1="${padLeft}" y1="${gy.toFixed(1)}" x2="${padLeft + plotWidth}" y2="${gy.toFixed(1)}" stroke="${PALETTE.grid}" stroke-width="1"/>`,
        `<text x="${padLeft - 8}" y="${(gy + 3.5).toFixed(1)}" font-size="10.5" text-anchor="end" fill="${PALETTE.muted}">${abbreviateBytes(10 ** exp)}</text>`,
      );
    }

    // Endpoint labels are placed after every line in the panel is drawn, because
    // where one can go depends on where the others already are.
    const labels: Array<{ text: string; color: string; y: number }> = [];

    panel.series.forEach((entry) => {
      const color = PALETTE.series[colorIndex % PALETTE.series.length]!;
      colorIndex++;
      // A gap where a subject did not complete, rather than a line through it:
      // interpolating across a failure would draw a measurement that never
      // happened, and the failures are the interesting cells.
      let open = false;
      let path = "";
      entry.points.forEach((point, index) => {
        if (point === null || point <= 0) {
          open = false;
          return;
        }
        path += `${open ? "L" : "M"}${x(index).toFixed(1)} ${y(point).toFixed(1)} `;
        open = true;
      });
      parts.push(`<path d="${path.trim()}" fill="none" stroke="${color}" stroke-width="2.25" stroke-linejoin="round"/>`);
      entry.points.forEach((point, index) => {
        if (point === null || point <= 0) return;
        parts.push(
          `<circle cx="${x(index).toFixed(1)}" cy="${y(point).toFixed(1)}" r="3.4" fill="${color}" stroke="${PALETTE.background}" stroke-width="1"/>`,
        );
      });

      const last = [...entry.points]
        .map((point, index) => ({ point, index }))
        .reverse()
        .find((candidate) => candidate.point !== null && candidate.point > 0);
      if (last !== undefined) labels.push({ text: entry.subject, color, y: y(last.point!) + 3.5 });
    });

    for (const [index, at] of spreadLabels(labels.map((label) => label.y), 13).entries()) {
      const label = labels[index]!;
      parts.push(
        `<text x="${padLeft + plotWidth + 10}" y="${at.toFixed(1)}" font-size="11" fill="${label.color}">` +
          `${escape(label.text)}</text>`,
      );
    }

    // Workload ticks under each panel.
    parts.push(
      `<line x1="${padLeft}" y1="${bottom}" x2="${padLeft + plotWidth}" y2="${bottom}" stroke="${PALETTE.axis}" stroke-width="1"/>`,
    );
    reports.forEach((report, index) => {
      parts.push(
        `<text x="${x(index).toFixed(1)}" y="${bottom + 16}" font-size="10" text-anchor="middle" fill="${PALETTE.muted}">` +
          `${escape(shortWorkloadName(report.workload.name))}</text>`,
      );
    });
  });

  parts.push("</svg>");
  return parts.join("\n");
}
