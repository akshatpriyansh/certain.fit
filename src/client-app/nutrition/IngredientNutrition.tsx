import { ChevronRight } from "lucide-react";
import { macros, nutrientInfo, nutrientKeys, number, portionNutrition, type Food, type Nutrients } from "./model";

export function NutritionLine({ values }: { values: Partial<Nutrients> }) {
  return (
    <span className="nt-nutrition-line">
      <b>{values.calories === undefined ? "—" : number(values.calories, 0)} kcal</b>
      {macros.map(key => <span key={key} className={`nt-${key}`}>
        <span>{nutrientInfo[key].label}</span> {values[key] === undefined ? "—" : `${number(values[key])} g`}
      </span>)}
    </span>
  );
}

export function IngredientNutrition({ food, amount, detailed = false, boneInGrams }: {
  food: Food; amount?: number; detailed?: boolean; boneInGrams?: number;
}) {
  const { nutrients, reportedCarbs } = portionNutrition(food, amount ?? 100);
  const extras = detailed ? nutrientKeys.filter(key => key !== "calories" && !macros.some(macro => macro === key) &&
    nutrients[key] !== undefined) : [];
  return (
    <div className="nt-ingredient-nutrition">
      {amount === undefined ? <span className="nt-nutrition-basis">Per 100 {food.unit}</span> :
        detailed && <span className="nt-nutrition-basis">{boneInGrams !== undefined ?
          `Estimate for ${number(boneInGrams, 3)} g bone-in` : `For ${number(amount, 3)} ${food.unit}`}</span>}
      <NutritionLine values={nutrients} />
      {food.discovery && <div className="ml-evidence">
        <span>{food.discovery.method === "estimate" ? "AI estimate" : "Web match"} · {food.discovery.provider === "openai" ? "OpenAI" : "Google Gemini"}</span>
        <p>{food.discovery.note}</p>
        {food.discovery.url && <a href={food.discovery.url} target="_blank" rel="noreferrer">Source: {new URL(food.discovery.url).hostname}</a>}
      </div>}
      {reportedCarbs !== undefined && <span className="nt-muted">
        {food.catalog.carbBasis === "unspecified" ? "Reported" : "Available"} carbs: {number(reportedCarbs)} g · not counted as total carbs
      </span>}
      {extras.length > 0 && <details className="nt-disclosure">
        <summary>More nutrients <ChevronRight size={16} aria-hidden="true" /></summary>
        <dl className="nt-readings">{extras.map(key => <div key={key}>
          <dt>{nutrientInfo[key].label}</dt><dd>{number(nutrients[key], 2)} {nutrientInfo[key].unit}</dd>
        </div>)}</dl>
      </details>}
    </div>
  );
}
