import { fileURLToPath } from "node:url";
import { diagnosticPublicKey } from "../lib/luna-diagnostics.js";
import { mealPlannerEnabled, mealPlannerService, mealTurnReserve, nutritionRequest } from "../lib/meal-planner.js";

export const defaultFoodLookupModel = "gpt-6-luna";

export function verifyPlannerSettings(env, enabled) {
  const service = mealPlannerService(env);
  if (!service) throw new Error("Check the meal planner provider, model and discovery limits.");
  const minimum = 5 * mealTurnReserve("read") + mealTurnReserve("reply") + mealTurnReserve("options");
  if (Math.min(service.daily, service.monthly) < minimum) {
    throw new Error("Meal budget cannot cover five starts, a correction and an option request.");
  }
  if (mealPlannerEnabled(env) !== enabled) throw new Error("Unexpected meal planner activation state.");
  return service.model;
}

export async function verifyOpenAIAccess(key, model, send = fetch, planner = false) {
  if (!key || /\s/.test(key)) throw new Error("Missing or malformed OpenAI credential.");
  const response = await send("https://api.openai.com/v1/responses/input_tokens", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, ...(planner ? nutritionRequest({ action: "read", text: "Diet Coke", fullNutrition: true, includePacks: true }) : { input: "Cooked rice" }) }),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  // Provider errors may reflect part of a credential. Only expose the HTTP status.
  if (!response.ok) throw new Error(`OpenAI input token check failed (HTTP ${response.status}).`);
  const data = await response.json();
  if (data?.object !== "response.input_tokens" || !Number.isSafeInteger(data.input_tokens) || data.input_tokens < 1) {
    throw new Error("Unexpected OpenAI input token count.");
  }
}

// A one-deployment, build-only check for a write-only Vercel Secret. Never run during ordinary builds.
if (process.argv[1] === fileURLToPath(import.meta.url) && process.env.CERTAIN_VERIFY_OPENAI === "1") {
  if (process.env.VERCEL_ENV !== "production") throw new Error("Verify food lookup only in the production build environment.");
  const planner = process.env.CERTAIN_VERIFY_PLANNER;
  let model = process.env.FOOD_LOOKUP_MODEL || defaultFoodLookupModel;
  if (planner !== undefined) {
    if (planner !== "off" && planner !== "on") throw new Error("Choose on or off for the planner check.");
    model = verifyPlannerSettings(process.env, planner === "on");
    console.log(`Meal planner settings verified (${planner}).`);
  }
  await verifyOpenAIAccess(process.env.OPENAI_API_KEY, model, fetch, planner === "on");
  console.log("OpenAI Responses input token check passed. No generation or search requested.");
  if (process.env.CERTAIN_VERIFY_LUNA_DIAGNOSTICS === "1") {
    diagnosticPublicKey(process.env.LUNA_DIAGNOSTICS_PUBLIC_KEY);
    console.log("Luna response encryption public key verified.");
  }
}
