import type { ZodType } from "zod";

export const packFormats: readonly ["can", "bottle", "glass bottle", "carton", "pouch", "packet", "bag", "box",
  "bar", "piece", "slice", "tub", "cup", "scoop", "sachet", "biscuit", "stick", "jar", "loaf", "pack", "serving"];
export const maxPackChoices: number;
export function packFormatsFor(unit: "g" | "ml"): PackChoice["format"][];
export type PackChoice = { format: typeof packFormats[number]; size: number; unit: "g" | "ml" };
export type MarketPortion = {
  options: PackChoice[];
  gramsPer100ml?: number;
  selected?: { index: number; count: number };
  weighedGrams?: number;
};
export const marketPortion: ZodType<MarketPortion>;
export function marketChoices(options: unknown, unit: "g" | "ml", gramsPer100ml?: number): MarketPortion | undefined;
export function marketFromResponse(item: { packOptions?: unknown; unit: "g" | "ml"; amount: number | null;
  gramsPer100ml?: number | null; packCount?: number | null }): MarketPortion | undefined;
export function volumeFromWeight(grams: number, gramsPer100ml?: number): number | undefined;
export function validMarketPortion(item: {
  market?: MarketPortion; food?: { unit?: string }; amount?: number; counted?: unknown; serving?: unknown; packGrams?: number;
}): boolean;
