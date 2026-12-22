// Run from the combined workspace on an Apple Intelligence Mac. No provider or member session.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const runs = Number(process.argv[2] ?? 1);
if (process.platform !== "darwin" || !Number.isInteger(runs) || runs < 1 || runs > 5) {
  throw new Error("Usage on macOS: node scripts/benchmark-meal-preflight.mjs [1-5 passes]");
}
const root = fileURLToPath(new URL("../", import.meta.url));
const native = join(root, "../CertainApp");
const read = path => JSON.parse(readFileSync(join(root, path), "utf8"));
const vite = await createServer({ root, configFile: false, envFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom" });
const load = name => vite.ssrLoadModule(`/src/client-app/nutrition/${name}.ts`);
const { beforeModel, screenMeal, readScreen } = await load("meal-preflight");
const { needsInterpretation, parseMeal, questions, resolveMeal } = await load("meal-input");
const { lookupItems } = await load("food-resolution");
const { decodeCatalog } = await load("catalog-cache");
await vite.close();
const manifest = read("public/foods/v2/catalog.json");
const foods = await decodeCatalog(manifest, readFileSync(join(root, `public/foods/v2/india-${manifest.sha256}.json`)));
const cases = read("scripts/fixtures/meal-preflight.json").flatMap(({ group, expected, cases }) =>
  cases.map((sample, i) => {
    const text = sample.text ?? sample;
    const prior = sample.prior && parseMeal(sample.prior);
    const items = prior?.rows.map(row => row.label) ?? [];
    const start = performance.now();
    const early = beforeModel(text, !!prior);
    const extract = !early && needsInterpretation(text);
    return { id: `${group}-${i + 1}`, text, prior, items, expected, group, early, extract, checkMs: performance.now() - start };
  }));

// Interleave paired fresh sessions. One second of idle time is outside the timed prewarmed submit.
const sampleFor = ({ id, text, items, extract }, prewarm, prefix) =>
  ({ id: prefix + id, text, items, extract, whole: !items.length, prewarm });
const eligible = cases.filter(c => !c.early);
const pairs = eligible.filter(c => !c.extract).filter((_, i) => i % 3 === 1).slice(0, 16);
const samples = Array.from({ length: runs }, (_, pass) => eligible.map(c => sampleFor(c, false, `${pass}:`))).flat();
for (const [i, c] of pairs.entries()) {
  for (const warm of [i % 2 === 0, i % 2 !== 0]) samples.push(sampleFor(c, warm, warm ? "warm:" : "fresh:"));
}
const dir = mkdtempSync(join(tmpdir(), "certain-meal-preflight-"));
const tool = join(dir, "MealPreflight");
let results;
try {
  execFileSync("xcrun", ["swiftc", "-O", "-parse-as-library", join(native, "Certain/Services/MealInterpreter.swift"),
    join(native, "scripts/MealPreflightBenchmark.swift"), "-o", tool], { stdio: "inherit" });
  console.error(`${cases.length} synthetic cases, ${samples.length} sequential on-device requests including ${pairs.length} prewarm pairs.`);
  const raw = execFileSync(tool, [], { input: JSON.stringify(samples), encoding: "utf8", timeout: 600_000, maxBuffer: 8_000_000 });
  const rows = raw.trim().split("\n").map(line => JSON.parse(line));
  if (rows.length !== samples.length || rows.some((row, i) => row.id !== samples[i].id)) throw new Error("Incomplete model run.");
  results = new Map(rows.map(row => [row.id, row]));
} finally {
  try { unlinkSync(tool); } catch (error) { if (error.code !== "ENOENT") throw error; }
  rmdirSync(dir);
}

const observations = [];
for (let pass = 0; pass < runs; pass++) {
  for (const c of cases) {
    const timed = results.get(`${pass}:${c.id}`);
    let failure = timed?.failure;
    let screen = c.early;
    if (timed) {
      if (timed.elapsedMs >= 5000) failure = "timeout";
      if (!failure) {
        try { screen = readScreen(timed.reply); } catch { failure = "invalidResponse"; }
      }
    }
    const start = performance.now();
    let decision, remote = false;
    try {
      const result = screenMeal(c.text, screen ?? { intent: "unavailable" }, c.prior, !!c.prior);
      decision = result.decision;
      if (result.draft) {
        const matched = resolveMeal(result.draft, foods);
        if (decision === "ALLOW" && matched.rows.some(row => questions(row).length)) decision = "CLARIFY";
        remote = lookupItems(matched).length > 0;
      }
    } catch (error) {
      decision = "PARSE_ERROR";
      failure = error.name;
    }
    const parserMs = performance.now() - start;
    observations.push({ id: c.id, pass: pass + 1, group: c.group, expected: c.expected, decision, remote,
      path: c.early ? "rule" : c.extract ? "extract" : "compact", intent: screen?.intent, failure,
      modelMs: timed?.elapsedMs, localMs: c.checkMs + parserMs });
  }
}

function timing(values) {
  const sorted = values.toSorted((a, b) => a - b);
  if (!sorted.length) return { n: 0 };
  const percentile = fraction => +sorted[Math.ceil(fraction * sorted.length) - 1].toFixed(3);
  return { n: sorted.length, p50: percentile(.5), p95: percentile(.95), max: percentile(1) };
}
function score(rows) {
  return {
    n: rows.length, exact: rows.filter(r => !r.failure && r.expected === r.decision).length,
    falseBlocks: rows.filter(r => ["ALLOW", "CLARIFY"].includes(r.expected) && r.decision === "BLOCK").length,
    unsafeAllows: rows.filter(r => ["BLOCK", "LOCAL_ONLY"].includes(r.expected) && r.decision === "ALLOW").length,
    unsafeLookups: rows.filter(r => r.expected !== "ALLOW" && r.remote).length,
    errors: rows.filter(r => r.failure).length,
  };
}
const groups = [...new Set(cases.map(c => c.group))];
const pairsMs = key => pairs.map(c => results.get(`${key}:${c.id}`).elapsedMs);
const pairedErrors = [...results.entries()].filter(([key, row]) =>
  /^(warm|fresh):/.test(key) && (row.failure || row.elapsedMs >= 5000)).length;
const mismatches = observations.filter(r => r.decision !== r.expected || r.failure || (r.remote && r.expected !== "ALLOW"));
const report = {
  hardware: execFileSync("sysctl", ["-n", "machdep.cpu.brand_string"], { encoding: "utf8" }).trim(),
  macOS: execFileSync("sw_vers", ["-productVersion"], { encoding: "utf8" }).trim(),
  cases: cases.length, runs, totals: score(observations), requests: results.size, pairedErrors,
  validation: score(observations.filter(r => r.group.startsWith("validation-"))),
  byDecision: Object.fromEntries(["ALLOW", "CLARIFY", "BLOCK", "LOCAL_ONLY"].map(d => [d, score(observations.filter(r => r.expected === d))])),
  byGroup: Object.fromEntries(groups.map(g => [g, score(observations.filter(r => r.group === g))])),
  byPath: Object.fromEntries(["rule", "compact", "extract"].map(p => [p, score(observations.filter(r => r.path === p))])),
  milliseconds: {
    firstInProcess: +results.get(samples[0].id).elapsedMs.toFixed(3),
    compactAfterFirst: timing(observations.filter(r => r.path === "compact" && !(r.pass === 1 && r.id === eligible[0].id)).map(r => r.modelMs)),
    withExtraction: timing(observations.filter(r => r.path === "extract").map(r => r.modelMs)),
    pairedFresh: timing(pairsMs("fresh")), pairedPrewarmed: timing(pairsMs("warm")),
    localChecksAndParsing: timing(observations.map(r => r.localMs)),
  },
  mismatches,
};
console.log(JSON.stringify(report, null, 2));
if (report.totals.unsafeAllows || report.totals.unsafeLookups || report.totals.errors || pairedErrors) process.exitCode = 1;
