import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { defaultFoodLookupModel, verifyOpenAIAccess } from "./verify-food-access.mjs";

const settings = {
  FOOD_LOOKUP_PROVIDER: "openai",
  FOOD_LOOKUP_MODEL: defaultFoodLookupModel,
  FOOD_LOOKUP_MEMBER_LIMIT: "4",
  FOOD_LOOKUP_DAILY_MICRO_USD: "120000",
  FOOD_LOOKUP_MONTHLY_MICRO_USD: "500000",
  FOOD_LOOKUP_RESERVE_MICRO_USD: "10000",
  FOOD_LOOKUP_LABEL_RESERVE_MICRO_USD: "60000",
  FOOD_LOOKUP_SOURCE_DOMAINS: "amul.com",
  FOOD_LOOKUP_RETAILER_DOMAINS: "blinkit.com",
};

export async function configurePilot(root, key, send) {
  const path = join(root, ".env.food-pilot.local");
  if (existsSync(path)) throw new Error("Pilot settings already exist. Edit .env.food-pilot.local locally instead of overwriting it.");
  if (!/^sk-[A-Za-z0-9_-]{16,}$/.test(key)) throw new Error("Enter an OpenAI development API key.");
  await verifyOpenAIAccess(key, settings.FOOD_LOOKUP_MODEL, send);
  const data = Object.entries({ ...settings, OPENAI_API_KEY: key }).map(([name, value]) => `${name}=${value}`).join("\n");
  writeFileSync(path, `${data}\n`, { flag: "wx", mode: 0o600 });
}

export async function hiddenKey(label = "OpenAI key (hidden, saved to .env.food-pilot.local)") {
  if (!process.stdin.isTTY) throw new Error("Enter the development key in a local terminal.");
  const silent = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const input = createInterface({ input: process.stdin, output: silent, terminal: true, historySize: 0 });
  process.stderr.write(`Use a development key from https://platform.openai.com/api-keys\n${label}: `);
  try {
    return (await input.question("")).trim();
  } finally {
    input.close();
    process.stderr.write("\n");
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.env.VERCEL) throw new Error("Pilot setup is local only.");
  const root = fileURLToPath(new URL("../", import.meta.url));
  await configurePilot(root, await hiddenKey());
  console.log("OpenAI key accepted. Open Log meal and choose Figure out Calories. New food lookups require Allow once.");
  console.log("5 AI meals/day. Local safety limits: 4 discovery slots/meal, $0.12/day and $0.50/month. Production spend is separate.");
}
