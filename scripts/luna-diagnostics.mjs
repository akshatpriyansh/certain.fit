import { execFileSync } from "node:child_process";
import { createPrivateKey, generateKeyPairSync } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { compactDecrypt } from "jose";

const directory = join(homedir(), ".certain", "luna-keys");
const keyFile = join(directory, "private.pem");

function initialize() {
  mkdirSync(join(homedir(), ".certain"), { recursive: true, mode: 0o700 });
  mkdirSync(directory, { mode: 0o700 });
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
  const options = { mode: 0o600, flag: "wx" };
  writeFileSync(keyFile, privateKey.export({ type: "pkcs8", format: "pem" }), options);
  writeFileSync(join(directory, "public.b64"), publicKey.export({ type: "spki", format: "der" }).toString("base64"), options);
  console.log("Created local Luna diagnostics keys. Configure Production with public.b64 only.");
}

function loadKey() {
  for (const path of [directory, keyFile]) {
    const stat = lstatSync(path);
    if (stat.uid !== process.getuid() || (stat.mode & 0o077) || !(path === directory ? stat.isDirectory() : stat.isFile())) {
      throw new Error("Check Luna diagnostics key ownership and permissions.");
    }
  }
  return createPrivateKey(readFileSync(keyFile));
}

export async function openDiagnostic(ciphertext, key) {
  const { plaintext } = await compactDecrypt(ciphertext, key, {
    keyManagementAlgorithms: ["RSA-OAEP-256"], contentEncryptionAlgorithms: ["A256GCM"],
  });
  return JSON.parse(new TextDecoder().decode(plaintext));
}

async function inspect(id) {
  if (id && !process.stdout.isTTY) throw new Error("Use a private terminal for the full answer.");
  const key = loadKey();
  const sql = `SELECT id, created_at, ciphertext FROM certain_private.luna_responses
    WHERE created_at > now() - interval '24 hours' ${id ? `AND id = '${id}'::uuid` : ""}
    ORDER BY created_at DESC LIMIT ${id ? 1 : 20}`;
  const rows = JSON.parse(execFileSync("supabase", [
    "db", "query", "--remote=xviqcnmvxxddnibnajko", "--yes", "--output-format", "json", sql,
  ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30000, maxBuffer: 5 * 1024 * 1024 }));
  if (!rows.length) {
    console.log("No matching Luna responses in the last 24 hours.");
    return;
  }
  for (const row of rows) {
    const event = await openDiagnostic(row.ciphertext, key);
    if (id) console.log(JSON.stringify(event, null, 2));
    else console.log(row.id, row.created_at, event.action, event.result, event.issue?.reason ?? "-",
      event.images?.join(",") ?? "-", `${event.durationMs}ms`, event.requestId);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [option, id, ...extra] = process.argv.slice(2);
  try {
    if (process.env.VERCEL || extra.length) throw new Error("Local use only.");
    if (option === "--init" && !id) initialize();
    else if (option === "--list" && !id) await inspect();
    else if (option === "--id" && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) await inspect(id);
    else throw new Error("Invalid options.");
  } catch (error) {
    // CLI or decryption errors may include sensitive details. Never print raw output.
    console.error("Luna diagnostics failed. Use --init once, --list or --id <log UUID> in a private terminal.",
      "Check local key permissions, Supabase access and the expiry window.", error.code ?? error.name);
    process.exitCode = 1;
  }
}
