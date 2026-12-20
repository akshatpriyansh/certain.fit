// Operator-only: seed a new master or build a static v2 release from the approved master.
import { createHash } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { publication, publicProjection, reviewPackage } from "../lib/food-resolution.js";

const root = new URL("../public/foods/v2/", import.meta.url);
const command = process.argv[2];
const base = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!["seed", "snapshot", "approve", "retire"].includes(command) || !key || !base?.startsWith("https://")) {
  throw new Error("Use seed, snapshot, approve or retire with the operator's Supabase environment.");
}
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
async function rpc(name, body) {
  const response = await fetch(new URL(`/rest/v1/rpc/${name}`, base), {
    method: "POST", headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`Catalogue operation failed (${response.status}).`);
  return response.json();
}
const snapshot = await rpc("food_catalog_snapshot", {});
const manifestFile = new URL("catalog.json", root);
const current = JSON.parse(readFileSync(manifestFile, "utf8"));
if (command === "seed") {
  if (snapshot.revision !== 0 || snapshot.profiles.length) throw new Error("The master is not empty. Do not replay the seed.");
  const bytes = readFileSync(new URL(`india-${current.sha256}.json`, root));
  const rows = JSON.parse(bytes);
  if (hash(bytes) !== current.sha256 || rows.length !== current.count || current.schemaVersion !== 2 ||
      new Set(rows.map(row => row.id)).size !== rows.length) throw new Error("Invalid v2 seed.");
  const changes = rows.map(row => publication(row, current.sha256));
  const revision = await rpc("publish_food_changes", { changes });
  if (revision !== rows.length) throw new Error("Unexpected publication head. Check the master before continuing.");
  console.log(`Seeded ${rows.length} approved profiles at revision ${revision}.`);
} else if (command === "approve" || command === "retire") {
  if (!snapshot.revision) throw new Error("Seed the master first.");
  const domains = (process.env.FOOD_LOOKUP_SOURCE_DOMAINS ?? "").split(",").map(d => d.trim().toLowerCase());
  const change = command === "approve" ? reviewPackage(JSON.parse(readFileSync(process.argv[3], "utf8")), domains) :
    { id: process.argv[3], profile: null, identities: [] };
  if (!change.profile && !snapshot.profiles.some(f => f.id === change.id)) throw new Error("Unknown profile to retire.");
  const revision = await rpc("publish_food_changes", { changes: [change] });
  console.log(`Publication head ${revision}. Run snapshot and review the resulting public diff.`);
} else {
  const rows = publicProjection(snapshot);
  if (current.revision > snapshot.revision) throw new Error("Refusing to roll back the published catalogue.");
  const bytes = JSON.stringify(rows);
  const sha256 = hash(bytes);
  const manifest = { schemaVersion: 2, scope: "ingredients", basisGrams: 100, count: rows.length, sha256, revision: snapshot.revision };
  writeFileSync(new URL(`india-${sha256}.json`, root), bytes);
  const temp = new URL("catalog.json.tmp", root);
  writeFileSync(temp, JSON.stringify(manifest, null, 2) + "\n");
  renameSync(temp, manifestFile);
  console.log(`Staged ${rows.length} profiles at revision ${snapshot.revision}.`);
}
