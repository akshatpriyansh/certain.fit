import { normalize } from "./catalog";
import { chooseDetail, portionInput } from "./food-clarifications";
import type { MealLine } from "./meal-input";

export type PortionBasis = { reference: number; grams: number; size?: string };

// USDA SR Legacy food_portion.csv, not a universal density or a packaged serving.
// Counted whole eggs use the standard large portion. Other bases require selection.
const measures: Record<string, PortionBasis[]> = {
  "olive oil:tbsp": [{ reference: 171413, grams: 13.5 }],
  "olive oil:tsp": [{ reference: 171413, grams: 4.5 }],
  "mustard oil:tbsp": [{ reference: 172337, grams: 14 }],
  "mustard oil:tsp": [{ reference: 172337, grams: 4.5 }],
  "groundnut oil:tbsp": [{ reference: 171410, grams: 13.5 }],
  "groundnut oil:tsp": [{ reference: 171410, grams: 4.5 }],
  "unsalted butter:tbsp": [{ reference: 173430, grams: 14.2 }],
  "butter:tbsp": [{ reference: 173430, grams: 14.2 }],
  "whole wheat bread:slice": [{ reference: 172688, grams: 32 }],
  "multigrain bread:slice": [{ reference: 168013, grams: 26, size: "Regular" }, { reference: 168013, grams: 41, size: "Large" }],
  "white bread:slice": [{ reference: 174924, grams: 20, size: "Thin" }, { reference: 174924, grams: 25 }, { reference: 174924, grams: 29 }],
  "whole:raw": [{ reference: 171287, grams: 38, size: "Small" }, { reference: 171287, grams: 44, size: "Medium" },
    { reference: 171287, grams: 50, size: "Large" }],
  "whole:boiled": [{ reference: 173424, grams: 50, size: "Large" }],
  "whole:fried": [{ reference: 173423, grams: 46, size: "Large" }],
  "white:raw": [{ reference: 172183, grams: 33, size: "Large" }],
  "yolk:raw": [{ reference: 172184, grams: 17, size: "Large" }],
  "banana:fruit": [{ reference: 173944, grams: 101, size: "Small" }, { reference: 173944, grams: 118, size: "Medium" },
    { reference: 173944, grams: 136, size: "Large" }],
  "apple:fruit": [{ reference: 171688, grams: 149, size: "Small" }, { reference: 171688, grams: 182, size: "Medium" },
    { reference: 171688, grams: 223, size: "Large" }],
  "almond:piece": [{ reference: 170567, grams: 1.2 }],
  "cooked white rice:cup": [{ reference: 169757, grams: 158 }],
  "whole milk:cup": [{ reference: 172217, grams: 244 }],
};

export function withStandardEgg(row: MealLine): MealLine {
  if (row.unit !== "g" || row.unparsed || row.confirm || row.fromPack || row.food || row.previewCalories !== undefined) return row;
  const detail = row.clarification;
  const egg = detail ? detail.family.id === "egg" : /^(?:(?:whole|raw|hard[ -]boiled|boiled|fried) )*eggs?$/i.test(row.label);
  const input = egg && portionInput(row);
  const portion = input?.serving;
  if (!portion || portion.unit !== "piece" || /\bpieces?\b/i.test(row.phrase ?? "")) return row;
  if (detail?.answers.form && detail.answers.form !== "whole") {
    if (!row.standardEgg) return row;
    return { ...row, standardEgg: undefined, amount: "", basis: undefined, gramsEach: undefined,
      clarification: { ...detail, serving: { ...portion, gramsEach: undefined } } };
  }
  const whole = detail && !detail.answers.form ?
    { ...row, clarification: { ...detail, answers: { ...detail.answers, form: "whole" } } } : row;
  if (!row.standardEgg && (row.amount || row.manualAmount || portion.gramsEach)) return whole;
  const preparation = detail?.answers.preparation ??
    (/\bfried\b/i.test(row.label) ? "fried" : /\bboiled\b/i.test(row.label) ? "boiled" : "raw");
  const basis = measures[`whole:${preparation}`]?.find(item => item.size === "Large");
  if (!basis) return row;
  return { ...chooseDetail(whole, "gramsEach", String(basis.grams)), standardEgg: true, basis, manualAmount: undefined };
}

export function portionBases(row: MealLine): PortionBasis[] {
  if (row.food || row.confirm || row.unparsed || row.unit !== "g" || row.fromPack) return [];
  const serving = portionInput(row)?.serving;
  if (!serving) return [];
  const detail = row.clarification;
  const name = normalize(row.label).replace(/^(almond|apple|banana)s$/, "$1");
  if (serving.unit === "piece" && detail?.family.id === "egg") {
    return measures[`${detail.answers.form}:${detail.answers.preparation}`] ?? [];
  }
  const egg = name.match(/^(boiled|raw|fried) eggs?$/);
  if (egg && serving.unit === "piece") return measures[`whole:${egg[1]}`];
  const unit = serving.unit === "piece" && /^(banana|apple)$/.test(name) ? "fruit" : serving.unit;
  return measures[`${name}:${unit}`] ?? [];
}
