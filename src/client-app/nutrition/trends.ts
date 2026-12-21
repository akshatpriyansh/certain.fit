import { daysFrom, sumNutrients, type Diary, type Nutrient } from "./model";

export const dailyValuesUrl = "https://www.fda.gov/food/nutrition-facts-label/daily-value-nutrition-and-supplement-facts-labels";

type Micronutrient = {
  key: Nutrient;
  reference: number;
  why: string;
  source: string;
};

const nih = "https://ods.od.nih.gov/factsheets/";
export const micronutrients: Micronutrient[] = [
  { key: "iron", reference: 18, why: "Iron helps red blood cells carry oxygen. A persistent deficiency can lead to anaemia and fatigue.", source: `${nih}Iron-Consumer/` },
  { key: "calcium", reference: 1300, why: "Calcium helps maintain bones. Long-term low intake can contribute to weaker bones.", source: `${nih}Calcium-Consumer/` },
  { key: "vitaminB12", reference: 2.4, why: "Vitamin B12 supports nerves and red blood cells. Deficiency can cause anaemia, tiredness or tingling.", source: `${nih}VitaminB12-Consumer/` },
  { key: "vitaminD", reference: 20, why: "Vitamin D helps the body absorb calcium. Deficiency can cause bone pain and muscle weakness. This diary only counts food, not sunlight.", source: `${nih}VitaminD-Consumer/` },
  { key: "vitaminC", reference: 90, why: "Vitamin C supports wound healing. Severe, prolonged deficiency can cause bleeding gums and poor healing.", source: `${nih}VitaminC-Consumer/` },
  { key: "folate", reference: 400, why: "Folate helps make new cells. Deficiency can cause a type of anaemia.", source: `${nih}Folate-Consumer/` },
  { key: "magnesium", reference: 420, why: "Magnesium supports muscles and nerves. Deficiency can cause weakness or muscle cramps.", source: `${nih}Magnesium-Consumer/` },
  { key: "potassium", reference: 4700, why: "Potassium helps muscles and nerves work. Low blood potassium can cause weakness, but this diary does not measure blood levels.", source: `${nih}Potassium-Consumer/` },
  { key: "zinc", reference: 11, why: "Zinc supports immunity and wound healing. Deficiency can slow wound healing.", source: `${nih}Zinc-Consumer/` },
  { key: "vitaminA", reference: 900, why: "Vitamin A supports vision. A persistent deficiency can make it harder to see in low light.", source: `${nih}VitaminA-Consumer/` },
];

export const trendWindow = 7;
export const minimumCompleteDays = 4;
export const lowThreshold = 0.75;

export function nutrientTrends(days: Diary["days"], end: string) {
  const completed = Array.from({ length: trendWindow }, (_, index) => days[daysFrom(end, -index)])
    .filter((day) => Boolean(day?.entries.length))
    .map((day) => sumNutrients(day!.entries.map((entry) => entry.nutrients)));

  return {
    completedDays: completed.length,
    metrics: micronutrients.map((nutrient) => {
      const observed = completed.flatMap((day) =>
        day[nutrient.key] === undefined || day.partial?.includes(nutrient.key) ? [] : [day[nutrient.key]]);
      const average = observed.length >= minimumCompleteDays
        ? observed.reduce((sum, value) => sum + value, 0) / observed.length
        : undefined;
      return {
        ...nutrient, observations: observed.length, average,
        low: average !== undefined && average < nutrient.reference * lowThreshold,
      };
    }),
  };
}
