import type { ZodType } from "zod";

export const countUnits: readonly ["slice", "piece", "scoop", "sachet", "biscuit", "packet"];
export function splitBrand(name: string): { brand?: string; product: string };
export const plainMakhanaNames: string[];
export function lookupProduct(name: string, asSoldByWeight: boolean): { brand?: string; product: string };
export type CountUnit = typeof countUnits[number];
export type PortionCount = { unit: CountUnit; quantity: number };
export type MealServing = {
  unit: CountUnit | "egg" | "tsp" | "tbsp" | "cup" | "bowl" | "katori" | "glass" | "spoon" |
    "fruit" | "cube" | "fillet" | "handful" | "mug" | "kulhad" | "serving" | "ounce" | "bite";
  quantity: number;
  gramsEach: number;
  reference?: number;
};
export type PortionFact = { unit: CountUnit; count: number; amount: number; evidence: "label" | "net-count" };
export type OtherNutrient = { name: string; unit: "g" | "mg" | "µg" | "kcal" | "kJ" | "IU"; value: number };
export type PackageLabel = {
  version: 1; market: "IN"; basis: number; gtin?: string; servingSize?: number; net?: number; fromPhoto?: true;
  servings: PortionFact[]; other?: OtherNutrient[];
};
export const portionCount: ZodType<PortionCount>;
export const mealServing: ZodType<MealServing>;
export function amountFromServing(count: number, gramsEach: number): number | undefined;
export const portionFact: ZodType<PortionFact>;
export const otherNutrient: ZodType<OtherNutrient>;
export const packageLabel: ZodType<PackageLabel>;
export function validBarcode(code: string): boolean;
export function amountFromPack(pack: PackageLabel | undefined, portion: PortionCount): number | undefined;
export function validCountedIngredient(item: {
  food?: { unit?: string; source?: string; sourceId?: string; catalog?: { reference?: string };
    pack?: PackageLabel; discovery?: { method?: string } }; amount?: number; packGrams?: number;
  estimatedFromPack?: boolean; counted?: PortionCount; serving?: MealServing;
}): boolean;
export function printedServings(lines: string[], basisUnit?: "g" | "ml"): PortionFact[];
