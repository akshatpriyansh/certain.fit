// A one-deployment, build-only check for a write-only Vercel Secret. Never run during ordinary builds.
if (process.env.CERTAIN_VERIFY_OPENAI === "1") {
  if (process.env.VERCEL_ENV !== "production") throw new Error("Verify food lookup only in the production build environment.");
  const key = process.env.OPENAI_API_KEY;
  if (!key || /\s/.test(key)) throw new Error("Missing or malformed production OpenAI credential.");
  const model = process.env.FOOD_LOOKUP_MODEL || "gpt-6-luna";
  const response = await fetch("https://api.openai.com/v1/responses/input_tokens", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, input: "Cooked rice" }),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  // Provider errors may reflect part of a credential. Only expose the HTTP status.
  if (!response.ok) throw new Error(`OpenAI input token check failed (HTTP ${response.status}).`);
  const data = await response.json();
  if (data.object !== "response.input_tokens" || !Number.isSafeInteger(data.input_tokens) || data.input_tokens < 1) {
    throw new Error("Unexpected OpenAI input token count.");
  }
  console.log("OpenAI Responses input token check passed. No generation or search requested.");
}
