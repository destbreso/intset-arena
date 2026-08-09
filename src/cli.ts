#!/usr/bin/env node
import { realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { renderMemoryChart } from "./chart.js";
import { PANEL_IDS, type PanelSpec } from "./panel-entry.js";
import { renderReport } from "./report.js";
import { DEFAULT_PANEL, run, specLabel } from "./run.js";
import { type OpName } from "./types.js";
import {
  clustered,
  defaultWorkloads,
  dense,
  solidRun,
  thinlySpread,
  uniform,
  type Workload,
} from "./workloads.js";

/**
 * The command line.
 *
 * One property is worth defending: a subject named on the command line is
 * written exactly the way the report prints it, `roaring/range-aware` or
 * `roaring/bulk+runOptimize`, so a row that surprises you can be pasted straight
 * back in to run it alone. A tool whose output cannot be fed back into its input
 * makes you translate between two notations for the same thing, and that is
 * where a rerun stops being the same run.
 */

const OPS: OpName[] = ["and", "or", "andNot", "xor", "cardinality", "checksum"];

const USAGE = `intset-arena: measure JavaScript integer sets, with the counter named in every cell

  intset-arena [options]

Options
  -w, --workload <spec>    Workload, repeatable. Default: the seven-shape panel.
  -p, --panel <spec>       Subject, repeatable, written as the report prints it.
  -o, --op <name>          Operation to time, repeatable. Default: and, or.
      --memory-only        Skip the throughput axis, which is much the slower one.
      --replicates <n>     Separate processes behind each timing. Default: 5.
                           Two subjects are ordered only when every replicate
                           agrees, so one process prints medians and ranks
                           nothing.
      --out <file>         Write the markdown report here instead of stdout.
      --svg <file>         Also write the memory chart here, one panel per counter.
      --timeout <ms>       Give up on one measurement. Default: 120000.
      --max-old-space <mb> Cap the child's heap, so an OOM is a cell and not a crash.
                           Bounds js-heap subjects only: ArrayBuffers live outside
                           the old space and sail straight past it.
      --list               Print the workload and subject vocabulary, then exit.
  -h, --help               This.

Workload specs
  uniform/<n>/<universe>[/<seed>]         no structure, so the floor is meaningful
  clustered/<count>/<size>/<universe>[/<seed>]   contiguous blocks, run containers
  solid-run/<n>/<universe>                the degenerate best case
  dense/<fraction>/<universe>[/<seed>]    where compressed representations lose
  thin/<n>/<universe>[/<seed>]            about one member per container

  Numbers accept underscores and exponents: 1_000_000 and 1e9 both work.

Subject specs
  <id>[/bulk|/range-aware][+runOptimize]

Examples
  intset-arena --workload thin/1000/1e9 --memory-only
  intset-arena -p 'roaring/bulk' -p 'roaring/range-aware' -w solid-run/1e6/1e7
`;

/** Underscores and exponents both read naturally in a size, and `Number` takes neither whole. */
function count(text: string, what: string): number {
  const value = Number(text.replace(/_/g, ""));
  if (!Number.isFinite(value) || value < 0) throw new Error(`${what} must be a non-negative number, got "${text}"`);
  return value;
}

function parseWorkload(spec: string): Workload {
  const [kind, ...rest] = spec.split("/");
  const at = (index: number, what: string): number => {
    const part = rest[index];
    if (part === undefined) throw new Error(`workload "${spec}" is missing ${what}`);
    return count(part, what);
  };
  switch (kind) {
    case "uniform":
      return uniform(at(0, "n"), at(1, "universe"), rest[2] === undefined ? 1 : at(2, "seed"));
    case "clustered":
      return clustered(
        at(0, "cluster count"),
        at(1, "cluster size"),
        at(2, "universe"),
        rest[3] === undefined ? 1 : at(3, "seed"),
      );
    case "solid-run":
      return solidRun(at(0, "n"), at(1, "universe"));
    case "dense":
      return dense(at(0, "fraction"), at(1, "universe"), rest[2] === undefined ? 1 : at(2, "seed"));
    case "thin":
      return thinlySpread(at(0, "n"), at(1, "universe"), rest[2] === undefined ? 1 : at(2, "seed"));
    default:
      throw new Error(
        `unknown workload "${kind}". Known: uniform, clustered, solid-run, dense, thin. ` +
          `Run with --list for the full vocabulary.`,
      );
  }
}

/**
 * Read back exactly what `specLabel` writes, so a row from the report is a valid
 * argument without editing.
 */
function parsePanel(spec: string): PanelSpec {
  const runOptimize = spec.endsWith("+runOptimize");
  const base = runOptimize ? spec.slice(0, -"+runOptimize".length) : spec;
  const [id, insertion] = base.split("/");
  if (id === undefined || !PANEL_IDS.includes(id)) {
    throw new Error(`unknown subject "${id ?? spec}". Known: ${PANEL_IDS.join(", ")}`);
  }
  if (insertion !== undefined && insertion !== "bulk" && insertion !== "range-aware") {
    throw new Error(`unknown insertion path "${insertion}" for ${id}. Known: bulk, range-aware`);
  }
  return { id, insertion, runOptimize: runOptimize ? true : undefined };
}

interface Parsed {
  workloads: Workload[];
  panel: PanelSpec[];
  ops: OpName[];
  memoryOnly: boolean;
  out?: string;
  svg?: string;
  timeoutMs?: number;
  maxOldSpaceMb?: number;
  replicates?: number;
  mode: "run" | "help" | "list";
}

export function parseArgs(argv: readonly string[]): Parsed {
  const parsed: Parsed = { workloads: [], panel: [], ops: [], memoryOnly: false, mode: "run" };
  const next = (index: number, flag: string): string => {
    const value = argv[index + 1];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    return value;
  };

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    switch (flag) {
      case "-h":
      case "--help":
        parsed.mode = "help";
        return parsed;
      case "--list":
        parsed.mode = "list";
        return parsed;
      case "-w":
      case "--workload":
        parsed.workloads.push(parseWorkload(next(i, flag)));
        i++;
        break;
      case "-p":
      case "--panel":
        parsed.panel.push(parsePanel(next(i, flag)));
        i++;
        break;
      case "-o":
      case "--op": {
        const op = next(i, flag) as OpName;
        if (!OPS.includes(op)) throw new Error(`unknown operation "${op}". Known: ${OPS.join(", ")}`);
        parsed.ops.push(op);
        i++;
        break;
      }
      case "--memory-only":
        parsed.memoryOnly = true;
        break;
      case "--out":
        parsed.out = next(i, flag);
        i++;
        break;
      case "--svg":
        parsed.svg = next(i, flag);
        i++;
        break;
      case "--timeout":
        parsed.timeoutMs = count(next(i, flag), "--timeout");
        i++;
        break;
      case "--replicates":
        parsed.replicates = count(next(i, flag), "--replicates");
        i++;
        break;
      case "--max-old-space":
        parsed.maxOldSpaceMb = count(next(i, flag), "--max-old-space");
        i++;
        break;
      default:
        throw new Error(`unknown option "${flag}". Run with --help.`);
    }
  }
  return parsed;
}

function listing(): string {
  const shapes = defaultWorkloads()
    .map((workload) => `  ${workload.name}\n      ${workload.intent}`)
    .join("\n");
  const subjects = DEFAULT_PANEL.map((spec) => `  ${specLabel(spec)}`).join("\n");
  return (
    `Default workloads\n${shapes}\n\n` +
    `Default panel\n${subjects}\n\n` +
    `Subject ids\n  ${PANEL_IDS.join(", ")}\n\n` +
    `Operations\n  ${OPS.join(", ")}\n`
  );
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  let parsed: Parsed;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }

  if (parsed.mode === "help") {
    process.stdout.write(USAGE);
    return 0;
  }
  if (parsed.mode === "list") {
    process.stdout.write(listing());
    return 0;
  }

  const reports = await run({
    workloads: parsed.workloads.length > 0 ? parsed.workloads : undefined,
    panel: parsed.panel.length > 0 ? parsed.panel : undefined,
    ops: parsed.ops.length > 0 ? parsed.ops : undefined,
    memoryOnly: parsed.memoryOnly,
    timeoutMs: parsed.timeoutMs,
    maxOldSpaceMb: parsed.maxOldSpaceMb,
    replicates: parsed.replicates,
  });

  if (parsed.svg !== undefined) {
    writeFileSync(parsed.svg, renderMemoryChart(reports, { title: "bytes held, by counter" }), "utf8");
    process.stderr.write(`wrote ${parsed.svg}\n`);
  }

  const markdown = renderReport(reports);
  if (parsed.out === undefined) process.stdout.write(markdown);
  else {
    writeFileSync(parsed.out, markdown, "utf8");
    process.stderr.write(`wrote ${parsed.out}\n`);
  }

  // A subject that could not finish is a result and the report says so, so it
  // does not fail the run. A subject that finished with an unsettled collector
  // is different: that number cannot be compared to anything, and exiting zero
  // on it would let a scripted run treat it as a measurement.
  const unsettled = reports.flatMap((report) =>
    report.memory.filter((cell) => cell.reading !== undefined && !cell.reading.settled),
  );
  if (unsettled.length > 0) {
    process.stderr.write(
      `${unsettled.length} reading(s) were taken without a settled collector and must not be ` +
        `compared to anything. The error has no sign.\n`,
    );
    return 1;
  }
  return 0;
}

/**
 * True when this file is the program, false when a test imported it.
 *
 * Compared through `realpath` on both sides because the installed entry point is
 * a symlink in `node_modules/.bin`, so the raw paths never match.
 */
const invokedDirectly = (): boolean => {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};

if (invokedDirectly()) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
      process.exitCode = 1;
    },
  );
}
