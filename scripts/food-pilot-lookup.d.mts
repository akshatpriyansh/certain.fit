import type { Plugin } from "vite";

export function pilotFoodPlugin(loadSettings: () => Record<string, string>): Plugin;
