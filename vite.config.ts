import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

// https://vitejs.dev/config/
export default defineConfig(async ({ mode, command }) => ({
  server: {
    host: "::",
    port: 8080,
    // The pilot reads its key per request. Reloading the page here would lose the meal.
    ...(mode === "food-pilot" && { watch: { ignored: ["**/.env.food-pilot.local"] } }),
    hmr: {
      overlay: false,
    },
  },
  plugins: [react(), mode === "development" && componentTagger(),
    mode === "food-pilot" && command === "serve" && (await import("./scripts/food-pilot-lookup.mjs"))
      .pilotFoodPlugin(() => loadEnv(mode, process.cwd(), ["FOOD_LOOKUP_", "OPENAI_API_KEY"])),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, "index.html"),
        app: path.resolve(__dirname, "app.html"),
      },
    },
  },
}));
