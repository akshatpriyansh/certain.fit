import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { z } from "zod";
import { mealTextRisk } from "../lib/meal-guard.js";

const run = promisify(execFile);
const request = z.object({
  text: z.string().trim().min(1).max(1200),
  items: z.array(z.string().max(200)).max(40),
  extract: z.literal(false),
}).strict();

export async function macMealInterpreter() {
  if (process.platform !== "darwin") return;
  const native = fileURLToPath(new URL("../../CertainApp/", import.meta.url));
  const sources = [join(native, "Certain/Services/MealInterpreter.swift"), join(native, "scripts/MealPreflightPilot.swift")];
  if (!sources.every(path => existsSync(path))) {
    console.warn("Apple Intelligence needs the combined CertainApp and certain.fit workspace.");
    return;
  }
  const env = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "DEVELOPER_DIR"].filter(k => process.env[k])
    .map(k => [k, process.env[k]]));
  const dir = mkdtempSync(join(tmpdir(), "certain-local-meal-"));
  const tool = join(dir, "MealPreflight");
  let active;
  function close() {
    active?.abort();
    process.off("exit", close);
    if (existsSync(tool)) unlinkSync(tool);
    if (existsSync(dir)) rmdirSync(dir);
  }
  try {
    await run("xcrun", ["swiftc", "-O", "-parse-as-library", ...sources, "-o", tool], { env, timeout: 90000 });
    const { stdout } = await run(tool, ["--available"], { env, timeout: 5000 });
    if (stdout.trim() !== "available") {
      console.warn("Apple Intelligence is unavailable on this Mac. Using typed meal entry.");
      close();
      return;
    }
  } catch (error) {
    close();
    console.warn("Could not start the Apple Intelligence meal helper. Check Xcode and macOS.", error.code);
    return;
  }
  process.once("exit", close);
  return {
    close,
    async preflight(input, signal) {
      const body = request.safeParse(input);
      if (!body.success) throw Object.assign(new Error("Invalid meal input."), { status: 400 });
      const risk = mealTextRisk(body.data.text) ?? body.data.items.map(mealTextRisk).find(Boolean);
      if (risk) return { intent: risk };
      if (active && !active.signal.aborted) throw Object.assign(new Error("Meal interpreter is busy."), { status: 429 });
      const controller = new AbortController();
      active = controller;
      try {
        const pending = run(tool, [], {
          env, timeout: 4800, signal: AbortSignal.any([signal, controller.signal]), maxBuffer: 65536,
        });
        pending.child.stdin.end(JSON.stringify(body.data));
        const { stdout } = await pending;
        return JSON.parse(stdout);
      } finally {
        if (active === controller) active = undefined;
      }
    },
  };
}
