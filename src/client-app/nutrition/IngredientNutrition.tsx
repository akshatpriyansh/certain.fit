import { ChevronRight } from "lucide-react";
import { lunaCategory } from "../../../lib/luna-nutrition.js";
import { isApproximateNutrition, macros, mealLabelCategory, nutrientInfo, nutrientKeys, nutrientLabel, number, portionNutrition, type Food, type NutrientTotals } from "./model";

export function ApproximateTag({ food }: { food: Food }) {
  return isApproximateNutrition(food) ?
    <span className="nt-approximate" title={food.category === lunaCategory ? "Estimated by Luna, not a verified package label." :
      "Nutrition is based on a generic food, not a specific product label."}>Approximate</span> : null;
}

export function NutritionLine({ values, caloriePrecision = 0 }: { values: Partial<NutrientTotals>; caloriePrecision?: number }) {
  return (
    <span className="nt-nutrition-line">
      <b>{values.calories === undefined ? "—" : number(values.calories, caloriePrecision)} kcal</b>
      {macros.map(key => <span key={key} className={`nt-${key}`}>
        <span>{nutrientInfo[key].label}</span> {nutrientLabel(values, key, 1)}
      </span>)}
    </span>
  );
}

export function IngredientNutrition({ food, amount, detailed = false, boneInGrams }: {
  food: Food; amount?: number; detailed?: boolean; boneInGrams?: number;
}) {
  const { nutrients, reportedCarbs } = portionNutrition(food, amount ?? 100);
  const sourceUrl = food.discovery?.url ?? (!detailed && food.pack?.fromPhoto ? food.catalog?.sourceUrl : undefined);
  const extras = detailed || food.category === lunaCategory ? nutrientKeys.filter(key => key !== "calories" && !macros.some(macro => macro === key) &&
    nutrients[key] !== undefined) : [];
  return (
    <div className="nt-ingredient-nutrition">
      {(detailed || amount === undefined) && <span className="nt-nutrition-basis">
        {detailed && <ApproximateTag food={food} />}
        {amount === undefined ? `Per 100 ${food.unit}` : boneInGrams !== undefined ?
          `Estimate for ${number(boneInGrams, 3)} g bone-in` : `For ${number(amount, 3)} ${food.unit}`}
      </span>}
      <NutritionLine values={nutrients} caloriePrecision={food.category === mealLabelCategory ? 2 : 0} />
      {((food.discovery && food.category !== lunaCategory) || sourceUrl) && <div className="ml-evidence">
        {food.discovery && <>
          <span>{food.discovery.method === "estimate" ? "AI estimate" : "Web match"} · {food.discovery.provider === "openai" ? "OpenAI" : "Google Gemini"}</span>
          <p>{food.discovery.note}</p>
        </>}
        {food.pack?.servingSize && <p>Label serving: {number(food.pack.servingSize, 3)} {food.unit}</p>}
        {sourceUrl && <a href={sourceUrl} target="_blank" rel="noreferrer">Source: {new URL(sourceUrl).hostname}</a>}
      </div>}
      {reportedCarbs !== undefined && <span className="nt-muted">
        {food.catalog.carbBasis === "unspecified" ? "Reported" : "Available"} carbs: {number(reportedCarbs)} g · not counted as total carbs
      </span>}
      {detailed && !!food.pack?.other?.length && <details className="nt-disclosure">
        <summary>Additional label values <ChevronRight size={16} aria-hidden="true" /></summary>
        <dl className="nt-readings">{food.pack.other.map(entry => <div key={entry.name}>
          <dt>{entry.name}</dt><dd>{number(entry.value * (amount ?? 100) / 100, 3)} {entry.unit}</dd>
        </div>)}</dl>
      </details>}
      {extras.length > 0 && <details className="nt-disclosure">
        <summary>More nutrients <ChevronRight size={16} aria-hidden="true" /></summary>
        <dl className="nt-readings">{extras.map(key => <div key={key}>
          <dt>{nutrientInfo[key].label}</dt><dd>{number(nutrients[key], 2)} {nutrientInfo[key].unit}</dd>
        </div>)}</dl>
      </details>}
    </div>
  );
}
