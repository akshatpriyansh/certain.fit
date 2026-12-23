import { readFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { foodService, runFoodJobs } from "../lib/food-provider.js";
import { publication, resolutionRequest } from "../lib/food-resolution.js";
import { mealPlannerEnabled, mealPlannerRequest } from "../lib/meal-planner.js";
import { pilotDiagnostics } from "./food-pilot-diagnostics.mjs";
import { macMealInterpreter } from "./food-pilot-intelligence.mjs";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const member = "user_LocalFoodPilot";
const allowed = new Set(["request_food_resolution", "request_package_resolution", "food_resolution_status",
  "reject_food_discovery", "claim_food_job", "finish_food_job", "publish_food_changes",
  "meal_allowance", "claim_meal_turn", "finish_meal_turn", "request_meal_foods"]);

function pilotService(env) {
  const service = foodService(env);
  if (service && service.name !== "openai") throw new Error("The food pilot supports OpenAI only.");
  return service;
}

// Never point the standalone pilot at a member account or a cloud database.
export async function pilotResolver(db, settings, send = fetch) {
  const rest = async (path, { body }) => {
    const name = path.slice(4);
    if (!allowed.has(name)) throw new Error("Unknown pilot food operation.");
    const args = Object.keys(body).map((key, i) => `${key} => $${i + 1}`);
    const values = Object.values(body).map(value => value !== null && typeof value === "object" ? JSON.stringify(value) : value);
    return (await db.query(`SELECT public.${name}(${args}) AS receipt`, values)).rows[0].receipt;
  };
  const schema = read("supabase/schema.sql");
  const installed = await db.query("SELECT to_regclass('public.app_clients') IS NOT NULL AS installed");
  if (!installed.rows[0].installed) {
    await db.exec(`BEGIN; CREATE ROLE service_role BYPASSRLS; CREATE ROLE anon; CREATE ROLE authenticated;
      ${schema.slice(schema.indexOf("-- 2. Client Profiles"), schema.indexOf("-- 3. Uploaded"))}
      GRANT SELECT,UPDATE ON public.app_clients TO service_role; COMMIT;`);
  }
  await db.exec(schema.slice(schema.indexOf("-- 14. Food resolution.")));
  await db.query("INSERT INTO app_clients(workos_user_id) VALUES ($1) ON CONFLICT DO NOTHING", [member]);
  await db.exec("SET ROLE service_role");
  const manifest = JSON.parse(read("public/foods/v2/catalog.json"));
  const foods = JSON.parse(read(`public/foods/v2/india-${manifest.sha256}.json`));
  await rest("rpc/publish_food_changes", { body: { changes: foods.map(food => publication(food, manifest.sha256)) } });
  return async (action, payload, diagnose) => {
    if (!["resolve", "status", "report", "meal"].includes(action)) throw Object.assign(new Error("Invalid food action."), { status: 400 });
    // Snapshot settings once per request, so activation never resets the database
    // or changes the provider between reservation and dispatch.
    const env = typeof settings === "function" ? settings() : settings;
    if (action === "meal") return mealPlannerRequest(rest, member, payload, env, send, diagnose);
    const service = pilotService(env);
    const route = action === "status" ? `foods/resolutions/${payload}` : `foods/${action}`;
    const result = await resolutionRequest(rest, member, action === "status" ? "GET" : "POST", route, payload, service,
      mealPlannerEnabled(env));
    if (action === "resolve" && result.items.some(row => row.status === "pending")) {
      await runFoodJobs(rest, member, result.requestId, env, send, diagnose);
      return resolutionRequest(rest, member, "GET", `foods/resolutions/${result.requestId}`, undefined, service);
    }
    return result;
  };
}

export function pilotFoodPlugin(settings) {
  const loadSettings = () => ({ FOOD_LOOKUP_MEAL_PLANNER: "1", ...settings() });
  const mode = () => pilotService(loadSettings())?.name ?? "cache";
  let db, resolver, interpreter, diagnostics;
  async function configure(server, preview = false) {
    const env = loadSettings();
    pilotService(env);
    diagnostics = pilotDiagnostics(env.FOOD_LOOKUP_LUNA_DIAGNOSTICS === "1");
    if (diagnostics?.record) console.info("Private Luna diagnostics enabled on this Mac. Retention: 24 hours.");
    interpreter = await macMealInterpreter();
    if (interpreter) console.info("Apple Intelligence is available for meals on this Mac.");
    server.httpServer?.once("close", () => {
      interpreter?.close();
      diagnostics?.close();
      db?.close();
    });
    server.middlewares.use(async (req, res, next) => {
      if (req.method === "GET" && /^\/app(?:[/?]|$)/.test(req.url)) {
        if (!preview) { req.url = "/app.html"; return next(); }
        const html = readFileSync(resolve(server.config.root, server.config.build.outDir, "app.html"), "utf8");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        const apple = interpreter ? ' data-apple="local"' : "";
        const debug = diagnostics?.record ? ' data-luna-diagnostics="local"' : "";
        return res.end(html.replace("</head>", `<meta name="certain-food-pilot" content="${mode()}"${apple}${debug}></head>`));
      }
      const route = req.url?.match(/^\/__food-pilot\/(resolve|status|report|preflight|meal)$/);
      if (!route) return next();
      const reply = (status, body) => {
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(body));
      };
      const host = `127.0.0.1:${req.socket.localPort}`;
      if (req.method !== "POST" || req.socket.remoteAddress !== "127.0.0.1" ||
          req.headers.host !== host || req.headers.origin !== `http://${host}` ||
          req.headers["content-type"] !== "application/json" || req.headers["x-certain-pilot"] !== "1") {
        return reply(403, { error: "Use the local food pilot." });
      }
      try {
        let payload = "";
        req.setEncoding("utf8");
        for await (const chunk of req) {
          payload += chunk;
          if (payload.length > 32768) return reply(413, { error: "Too many ingredients." });
        }
        const body = JSON.parse(payload);
        if (route[1] === "preflight") {
          if (!interpreter) return reply(503, { error: "Apple Intelligence is unavailable." });
          const controller = new AbortController();
          res.once("close", () => controller.abort());
          const result = await interpreter.preflight(body, controller.signal);
          if (!res.destroyed) reply(200, result);
          return;
        }
        if (!resolver) {
          const dir = join(homedir(), ".certain", "food-pilot");
          mkdirSync(dir, { recursive: true, mode: 0o700 });
          db = new PGlite(dir);
          resolver = pilotResolver(db, loadSettings);
        }
        const handle = await resolver;
        // A tab opened before diagnostics were enabled hasn't shown the notice.
        const record = req.headers["x-certain-luna-diagnostics"] === "1" ? diagnostics?.record : undefined;
        reply(200, await handle(route[1], body, record));
      } catch (error) {
        if (res.destroyed) return;
        const status = error instanceof SyntaxError ? 400 : error.status ?? 503;
        if (status >= 500) console.warn(`Local meal ${route[1]} unavailable.`);
        reply(status, { error: "Could not complete the meal request." });
      }
    });
  }
  return {
    name: "certain-loopback-food-pilot",
    apply: "serve",
    transformIndexHtml() {
      return [{ tag: "meta", attrs: { name: "certain-food-pilot", content: mode(), ...(interpreter && { "data-apple": "local" }),
        ...(diagnostics?.record && { "data-luna-diagnostics": "local" }) } }];
    },
    configureServer: server => configure(server),
    configurePreviewServer: server => configure(server, true),
  };
}
