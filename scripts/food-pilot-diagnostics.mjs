import { existsSync, lstatSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const directory = join(homedir(), ".certain", "luna-diagnostics");
const lifetime = 24 * 60 * 60 * 1000;
const filename = /^(\d{13})-[\da-f-]{36}\.json$/i;

function checkDirectory(dir) {
  const info = lstatSync(dir);
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077)) {
    throw new Error("Luna diagnostics require a private, owner-only directory.");
  }
}

export function pruneLunaDiagnostics(dir = directory, cutoff = Date.now() - lifetime) {
  if (!existsSync(dir)) return;
  checkDirectory(dir);
  for (const name of readdirSync(dir)) {
    const match = filename.exec(name);
    if (match && Number(match[1]) <= cutoff) unlinkSync(join(dir, name));
  }
}

function redact(key, value) {
  if (/^(?:authorization|headers?|api[_-]?key|password|access[_-]?token)$/i.test(key)) return "[redacted]";
  if (typeof value !== "string") return value;
  return value.replace(/\b(?:Bearer\s+\S+|sk-[\w-]{12,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/gi, "[redacted]");
}

export function pilotDiagnostics(enabled, dir = directory) {
  if (process.env.VERCEL) return;
  if (enabled) mkdirSync(dir, { recursive: true, mode: 0o700 });
  pruneLunaDiagnostics(dir);
  if (!existsSync(dir)) return;
  const timer = setInterval(() => {
    try {
      pruneLunaDiagnostics(dir);
    } catch {
      console.warn("Could not expire local Luna diagnostics. Check the private directory.");
    }
  }, 60_000).unref();
  return {
    close: () => clearInterval(timer),
    record: enabled ? event => {
      const name = `${Date.now()}-${event.requestId}.json`;
      try {
        checkDirectory(dir);
        if (!filename.test(name)) throw new Error("Invalid diagnostic ID.");
        writeFileSync(join(dir, name), JSON.stringify(event, redact, 2) + "\n", { mode: 0o600, flag: "wx" });
      } catch {
        // A failed debug write must not turn a completed, paid meal into a retry.
        console.warn("Could not save the local Luna diagnostic. Check the private directory.");
      }
    } : undefined,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] !== "--clear") throw new Error("Use --clear to remove local Luna diagnostics.");
  pruneLunaDiagnostics(directory, Infinity);
  console.log("Local Luna diagnostics cleared.");
}
