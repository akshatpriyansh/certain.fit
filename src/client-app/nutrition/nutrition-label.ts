import { z } from "zod";
import { printedServings, type PortionFact } from "../../../lib/food-package.js";
import { nutrientInfo, scaled, type Food, type Nutrient, type Nutrients } from "./model";

export type LabelReading = {
  name: string;
  unit?: Food["unit"];
  basis?: number;
  net?: number;
  servingSize?: number;
  servings?: PortionFact[];
  values: Partial<Nutrients>;
};

const rowsSchema = z.array(z.string().max(1000)).min(1).max(500);
const fields: [Nutrient, RegExp][] = [
  ["calories", /^(?:energy(?: value)?|calories|calorific value)\b/i],
  ["protein", /^proteins?\b/i],
  ["carbs", /^(?:total )?carb(?:ohydrate)?s?\b/i],
  ["fat", /^(?:total )?fat(?:s)?\b/i],
  ["saturatedFat", /^(?:of which )?saturated fat(?:s|ty acids)?\b/i],
  ["transFat", /^trans fat(?:s|ty acids)?\b/i],
  ["cholesterol", /^cholesterol\b/i],
  ["fiber", /^(?:dietary )?fib(?:re|er)\b/i],
  ["addedSugar", /^(?:added sugars?|sugars? added)\b/i],
  ["sugar", /^(?:total |of which )?sugars?\b/i],
  ["sodium", /^sodium\b/i],
  ["calcium", /^calcium\b/i],
  ["iron", /^iron\b/i],
  ["potassium", /^potassium\b/i],
  ["magnesium", /^magnesium\b/i],
  ["zinc", /^zinc\b/i],
  ["vitaminC", /^vitamin c\b/i],
  ["vitaminD", /^vitamin d\b/i],
  ["vitaminB12", /^vitamin b12\b/i],
  ["folate", /^folate\b/i],
  ["vitaminA", /^vitamin a\b/i],
];

const columns = /\bper\s*(?:(\d+(?:\.\d+)?)\s*(ml|g)\b|serv(?:ing|e)\b)/gi;
const serving = /\bserv(?:e|ing)\s*size\b[^\n]*?(\d+(?:\.\d+)?)\s*(ml|g)\b/i;
const unitToken = /(?:^|[^a-zμµ])(kcal|kj|mg|[μµu]g|mcg|kg|ml|g|iu)\b/i;
const numbers = /([<>≤≥-]?)\s*(\d+(?:[.,]\d+)?|[.,]\d+)\s*(kcal|kj|mg|[μµu]g|mcg|kg|ml|g|iu|%)?/gi;

function extractValue(key: Nutrient, text: string, column: number, count: number) {
  if (/[?~≈]|\b(?:less|more) than\b/i.test(text)) return;
  const declared = text.match(unitToken)?.[1]?.toLowerCase();
  const readings = [...text.matchAll(numbers)].filter(m => m[3] !== "%");
  const cells = key === "calories" && readings.some(m => m[3]?.toLowerCase() === "kcal")
    ? readings.filter(m => m[3]?.toLowerCase() === "kcal") : readings;
  if (cells.length !== count || !cells[column] || cells[column][1]) return;
  const [, , raw, printed] = cells[column];
  const unit = printed?.toLowerCase() ?? declared;
  if (unit && unit.replace(/^(?:μ|u|mc)g$/, "µg") !== nutrientInfo[key].unit) return;
  if (!unit && key === "calories" && !/calories/i.test(text)) return;
  if (!unit && key !== "calories" && nutrientInfo[key].unit !== "g") return;
  const value = Number(raw.replace(",", "."));
  if (!Number.isFinite(value) || value > 100000) return;
  return value;
}

export function readNutritionLabel(raw: unknown): LabelReading {
  const parsed = rowsSchema.safeParse(raw);
  if (!parsed.success) throw new Error("The label couldn’t be read. Try a closer photo or enter it manually.");
  const rows = parsed.data.map(line => line.normalize("NFKC").replace(/\s+/g, " ").trim());
  const header = rows.findIndex(line => /^nutri(?:tion|tional)\b/i.test(line));
  const preceding = rows[header - 1] ?? "";
  const name = /^[\p{L}][\p{L} &'.-]{1,79}$/u.test(preceding) && !/serving|ingredients|weight|nutrition/i.test(preceding)
    ? preceding : "";
  const size = rows.join("\n").match(serving);
  const net = rows.find(line => /^net\s*(?:weight|wt\.?|quantity|contents?)\b/i.test(line))
    ?.match(/(\d+(?:[.,]\d+)?)\s*(g|ml)\b/i);
  const candidates = rows.map(row => [...row.split(/%|RDA|daily value/i)[0].matchAll(columns)]).filter(matches => matches.length);
  const headings = candidates.find(matches => matches.length > 1) ??
    candidates.find(matches => matches.some(m => m[1] === "100")) ?? candidates[0] ?? [];
  const column = Math.max(0, headings.findIndex(m => m[1] === "100"));
  const selected = headings[column];
  const basis = selected?.[1] ?? size?.[1];
  const unit = (selected?.[2] ?? size?.[2])?.toLowerCase();
  const values: Partial<Nutrients> = {};
  const seen = new Set<Nutrient>();
  for (const row of rows) {
    const field = fields.find(([, pattern]) => pattern.test(row));
    if (!field || /^(?:fat from|calories from|protein blend|sodium chloride)\b/i.test(row)) continue;
    const [key, pattern] = field;
    const value = extractValue(key, key === "calories" ? row : row.replace(pattern, ""), column, Math.max(1, headings.length));
    if (value === undefined) continue;
    if (seen.has(key)) delete values[key];
    else values[key] = value;
    seen.add(key);
  }
  if (!Object.keys(values).length) throw new Error("No clear nutrition values found. Retake the photo or enter the label manually.");
  const servings = printedServings(rows, unit === "ml" || unit === "g" ? unit : undefined);
  return { name, unit: unit === "ml" || unit === "g" ? unit : undefined, basis: basis ? Number(basis) : undefined, values,
    ...(net && net[2].toLowerCase() === unit ? { net: Number(net[1].replace(",", ".")) } : {}),
    ...(size && size[2].toLowerCase() === unit ? { servingSize: Number(size[1]) } : {}),
    ...(servings.length ? { servings } : {}) };
}

export function normalizeLabel(nutrients: Nutrients, basis: number): Nutrients {
  if (!Number.isFinite(basis) || basis < 0.1 || basis > 5000) throw new Error("Enter the printed serving weight or volume.");
  return scaled(nutrients, 100 / basis);
}
