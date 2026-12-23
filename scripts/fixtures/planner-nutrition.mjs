// Synthetic v2 replies, independent of the runner's expected rows and user actions.
// The four extra panels exercise rendering for former lookup holds, not label accuracy.
import { panels } from "./planner-meals.mjs";
import { defaultMealImage, extraNutrientUnits } from "../../lib/luna-nutrition.js";

const unknowns = Object.fromEntries(Object.keys(extraNutrientUnits).map(key => [key, null]));
const extra = {
  roti: [260, 8, 52, 2], dal: [112, 7, 18, 1], "label bread": [242, 8, 45, 3],
  "Bikaji bhujia": [550, 12, 40, 38], salami: [180, 18, 3, 10],
};
const rice = "cooked white rice", brown = "cooked brown rice", beans = "boiled rajma", egg = "boiled egg";
const curd = "low fat curd", bread = "Moreish Multigrain Bread", cheese = "Amul Pure Milk cheese", plus = "Amul A+ cheese";
const read = {
  "hinglish-chawal": [[rice, 140], [beans, 90]],
  "hinglish-aloo": [["aloo", 120], [curd, 80]],
  "hinglish-chilla": [["besan", 60], ["onion", 25], ["mustard oil", 5]],
  "hinglish-badam": [["almonds", 15], ["banana", 110]],
  "hinglish-ande": [[egg, 100], [curd, null]],
  "hinglish-salad": [["cucumber", 90], ["tomato", 70], ["onion", 20]],
  "hinglish-ghee": [[egg, 100], ["ghee", 5]],
  "hinglish-fruit": [["apple", 100], ["cashews", 20]],
  "hinglish-rajma": [[beans, 160], [brown, 120]],
  "hinglish-hindi": [["aloo", 100], ["dahi", 60]],
  "dictation-eggs": [[egg, 100], ["banana", 118]],
  "dictation-rajma": [[rice, 160], [beans, 120]],
  "dictation-fat": [["mustard oil", 4.5], ["aloo", 100]],
  "dictation-bowl": [["cooked oats", 150], ["almonds", 15], ["banana", 85]],
  "dictation-no-butter": [[egg, 100], ["white bread", 50]],
  "dictation-eggs-oil": [["raw egg", 100], ["olive oil", 5]],
  "dictation-lentils": [["cooked lentils", 100], ["palak", 70]],
  "dictation-snack": [["almonds", 12], ["cashews", 10], ["apple", 182]],
  "dictation-salad": [["carrot", 60], ["tomato", 80], ["onion", 25]],
  "dictation-second-helping": [[brown, 120], [brown, 40]],
  "vague-curd": [[curd, null], ["almonds", null]],
  "vague-dosa": [["dosa", 95]],
  "vague-rice": [[rice, 175], ["ghee", null]],
  "vague-protein": [[egg, null], ["onion", null], ["tomato", null]],
  "vague-paneer": [["paneer", null], ["palak", 100]],
  "vague-cucumber": [["cucumber", null], ["carrot", 50], ["onion", 35]],
  "vague-roti": [["roti", 70], ["dal", 160], ["ghee", null]],
  "vague-tea": [["tea", 180], ["almonds", 15]],
  "brand-toast": [[bread, 56], [cheese, 20]],
  "brand-cheese": [[cheese, 20], [egg, 100]],
  "brand-plus": [[plus, 20], [bread, 40]],
  "brand-two-slices": [["Amul Slice-on-Slice cheese", 30], ["tomato", 50]],
  "brand-loaf": [[bread, 65], ["butter", 5]],
  "brand-breakfast": [["raw egg", 100], ["butter", 5], ["label bread", 60], ["Bikaji bhujia", 5]],
  "brand-mixed": [[plus, 20], [brown, 120]],
  "brand-measured": [[cheese, 20], [bread, 50]],
  "edit-weight": [[rice, 150], [beans, 80]],
  "edit-count": [[egg, 100], ["tomato", 60]],
  "edit-remove": [["aloo", 100], ["mustard oil", 8], ["onion", 25]],
  "edit-add": [[brown, 120], [beans, 80]],
  "edit-swap": [["banana", 90], ["cashews", 12]],
  "edit-options": [["salami", null], [egg, 100]],
  "edit-portion": [[egg, null], ["whole wheat bread", null]],
  "plan-sandwich": [["white bread", 30], [cheese, 20], ["cucumber", null], ["onion", 70]],
  "plan-chana": [["chana", 120], ["tomato", 30]],
  "plan-omelette": [["raw egg", 100], ["olive oil", 4.5]],
  "plan-chicken": [["raw chicken breast", 160], [rice, 140]],
  "plan-fruit": [["banana", 101], ["almonds", 15]],
  "plan-roti": [["atta", 65], ["ghee", 4]],
  "plan-oats": [["rolled oats", 45], [curd, 100], ["banana", 80]],
  "dictation-refill": [[curd, 85], [curd, 65], ["cashews", 10]],
  "dictation-nuts": [["almonds", 8], ["cashews", 12], ["banana", 101]],
  "dictation-no-ghee": [[rice, 105], ["chana", 95]],
  "dictation-between": [["almonds", 15], ["apple", 125]],
  "vague-paneer-dosa": [["dosa", 100], ["paneer", null], ["onion", null]],
  "brand-omelette": [["raw egg", 150], ["olive oil", 4], [plus, 20]],
  "brand-slice": [[plus, 20], ["whole wheat bread", 55]],
  "edit-scale": [["cooked oats", 85], ["banana", 90]],
  "edit-brand": [[cheese, 20], ["white bread", 50]],
  "plan-chilla": [["besan", 55], ["tomato", 20], ["olive oil", 4]],
};
const reply = {
  "edit-weight": [[rice, 120], [beans, 80]],
  "edit-count": [[egg, 150], ["tomato", 60]],
  "edit-remove": [["aloo", 100], ["mustard oil", 8]],
  "edit-add": [[brown, 120], [beans, 80], ["ghee", 5]],
  "edit-swap": [["banana", 90], ["almonds", 15]],
  "edit-options": [[egg, 100], ["onion", 30]],
  "edit-portion": [[egg, 100], ["whole wheat bread", 60]],
  "edit-scale": [["cooked oats", 85], ["banana", 65]],
  "edit-brand": [[cheese, 40], ["white bread", 50]],
};

export function nutritionReply(id, mode) {
  const items = (mode === "reply" ? reply : read)[id].map(([name, amount]) => {
    const [calories, protein, carbs, fat] = panels[name]?.slice(1) ?? extra[name];
    const preparation = /^(raw|dry) |^(atta|besan|rolled oats)$/.test(name) ? "raw" :
      /^(boiled|cooked) |^(dosa|dal|roti|palak|chana|aloo)$/.test(name) ? "cooked" : "as-sold";
    return { name, amount, unit: "g", preparation, imageUrl: defaultMealImage,
      per100: { calories, protein, carbs, fat, fiber: null, ...unknowns } };
  });
  return { intent: id.startsWith("plan-") ? "planned" : "eaten", items };
}
