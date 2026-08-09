// Every memory figure the README prints, checked against the committed report.
//
//   npm run verify:claims
//
// This exists because two of them were wrong. The README said `Set` held 31,216
// bytes on the thin workload and the tool reads 20,640, a 51% overstatement, and
// it said bitset held 378,752 on the dense one against a real 349,504. Nobody
// noticed, because the tables were transcribed by hand from a run that was never
// committed, so there was nothing to disagree with them.
//
// So the run is committed now, at docs/REPORT.md, and this walks every
// `| subject | bytes |` row in the README and demands the report agree. It does
// not re-run the benchmark: regenerating and comparing are different jobs, and
// only one of them has to be cheap enough to do before every publish.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const readme = readFileSync(join(root, "README.md"), "utf8");
const report = readFileSync(join(root, "docs/REPORT.md"), "utf8");

// The report names subjects as the panel does (sorted-array, set, roaring/bulk),
// the README as prose does. One map, in one place, so a rename shows up here.
const ALIAS = new Map([
  ["sorted `uint32array`", "sorted-array"],
  ["`set`", "set"],
  ["sparsetypedfastbitset", "sparse-typedfastbitset"],
  ["typedfastbitset", "typedfastbitset"],
  ["bitset", "bitset"],
  ["roaring", "roaring/bulk"],
  ["roaring-wasm", "roaring-wasm/bulk"],
]);

/** Every "| subject | 12,345 |" row in a markdown table, as {subject, bytes}. */
function rows(markdown) {
  const out = [];
  for (const line of markdown.split("\n")) {
    const m = /^\|\s*([^|]+?)\s*\|\s*([\d,]+)\s*\|/.exec(line);
    if (!m) continue;
    const subject = m[1].trim().toLowerCase();
    if (subject === "subject" || /^-+$/.test(subject)) continue;
    out.push({ subject, bytes: Number(m[2].replace(/,/g, "")) });
  }
  return out;
}

const reported = new Set(rows(report).map((r) => `${r.subject}\u0000${r.bytes}`));
const known = new Set(rows(report).map((r) => r.subject));

let checked = 0;
const problems = [];

for (const { subject, bytes } of rows(readme)) {
  const canonical = ALIAS.get(subject);
  if (!canonical) continue; // a table that is not the memory panel
  if (!known.has(canonical)) {
    problems.push(`${subject} is in the README and the report never measured it`);
    continue;
  }
  checked++;
  if (!reported.has(`${canonical}\u0000${bytes}`)) {
    const actual = rows(report)
      .filter((r) => r.subject === canonical)
      .map((r) => r.bytes.toLocaleString("en-US"))
      .join(" or ");
    problems.push(`${subject} is printed as ${bytes.toLocaleString("en-US")}, and the report says ${actual}`);
  }
}

if (checked === 0) {
  console.log("no memory rows matched, which means this script has stopped checking anything");
  process.exit(1);
}

// The two clock claims the README makes about the committed run.
//
// They were the first numbers on the page to come from a run nobody could point
// at: a pair of medians observed on an ad-hoc single-workload invocation and
// quoted as though they described the panel. Now they are read off the report
// or they fail, the same rule the memory rows above have had since 0.2.3.
{
  const unordered = [...report.matchAll(/^> unordered on .*median ratio ([\d.]+)x/gm)].map((m) => Number(m[1]));
  const claimedCount = Number(/\*\*(\d+) pairs unordered\*\*/.exec(readme)?.[1] ?? NaN);
  const claimedWidest = Number(
    /widest of them sits at a median ratio of \*\*([\d.]+)x\*\*/.exec(readme)?.[1] ?? NaN,
  );

  if (Number.isNaN(claimedCount) || Number.isNaN(claimedWidest)) {
    problems.push("the README no longer states an unordered count and a widest ratio, so nothing checks them");
  } else {
    checked += 2;
    if (unordered.length !== claimedCount) {
      problems.push(`the README says ${claimedCount} pairs unordered and the report has ${unordered.length}`);
    }
    const widest = unordered.length > 0 ? Math.max(...unordered) : 0;
    if (Math.abs(widest - claimedWidest) > 0.005) {
      problems.push(`the README says the widest unordered pair is ${claimedWidest}x and the report says ${widest}x`);
    }
  }
}

for (const p of problems) console.log(`  MISMATCH  ${p}`);
console.log(
  problems.length === 0
    ? `${checked} README figures all appear in docs/REPORT.md.`
    : `\n${problems.length} of ${checked} claims do not match the committed run. Regenerate the report or fix the README, and do not leave the number standing.`,
);
process.exit(problems.length === 0 ? 0 : 1);
