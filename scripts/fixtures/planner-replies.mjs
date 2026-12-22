// Model-shaped test doubles, not predictions or member transcripts. Deliberately
// omit framing, vary case and retain uncertainty. No IDs or calorie answers.
function item(portion, food, phrase = `${portion} ${food}`.trim(), extra = {}) {
  return { phrase, food, portion, each: "", basis: "", energy: "", role: "eaten", ...extra };
}

// These are constructed variations on the second set's observed errors.
// No raw Luna answers were retained, and these must never stand in for a live run.
const recovery = {
  "dictation-refill": [item("85 grams", "low fat curd", "85 grams of low fat curd"),
    item("65 grams", "low fat curd", "65 grams of low fat curd"), item("10 grams", "cashews")],
  "dictation-nuts": [item("8 grams", "almonds", "almonds 8 grams"), item("12 grams", "cashews", "cashews 12 grams"),
    item("a small", "banana", "a small banana")],
  "dictation-no-ghee": [item("105 grams", "cooked white rice", "105 grams of cooked white rice"),
    item("95 grams", "boiled kabuli chana", "95 grams of boiled kabuli chana"),
    item("", "ghee", "without ghee", { role: "excluded" })],
  "dictation-between": [item("15 grams", "almonds", "15 grams of almonds"), item("125 grams", "apple", "125 grams of apple")],
  "brand-omelette": [item("3", "egg omelette"), item("4g", "olive oil"), item("1 slice", "Amul A+ cheese")],
  "brand-slice": [item("1 slice", "Amul cheese"), item("55g", "whole wheat bread"),
    item("", "ghee", "No ghee", { role: "excluded" })],
  "edit-scale": [item("85g", "plain cooked oats"), item("90g", "banana")],
  "edit-brand": [item("a slice", "Amul Pure Milk cheese", "a slice of Amul Pure Milk cheese"), item("50g", "white bread")],
  "vague-paneer-dosa": [item("", "plain dosa"), item("", "paneer"), item("", "onions")],
  "plan-chilla": [item("", "chilla", "chillas"), item("55 g", "besan"), item("20 g", "tomato"), item("4 g", "olive oil")],
};
export const recoveryIds = Object.keys(recovery);

const readings = {
  ...recovery,
  "hinglish-chawal": [item("140 g", "paka chawal"), item("90 g", "ubla rajma")],
  "hinglish-aloo": [item("120g", "ubla aloo"), item("80g", "low fat dahi")],
  "hinglish-chilla": [item("60 g", "besan"), item("25 g", "pyaz"), item("5 g", "sarson ka tel")],
  "hinglish-badam": [item("15g", "badam"), item("110g", "kela")],
  "hinglish-ande": [item("do", "ande"), item("thoda", "dahi")],
  "hinglish-salad": [item("90g", "kheera", "kheera 90g"), item("70g", "tamatar", "tamatar 70g"), item("20g", "pyaaz", "pyaaz 20g")],
  "hinglish-ghee": [item("2", "boiled eggs"), item("5g", "ghee")],
  "hinglish-fruit": [item("100g", "seb"), item("20g", "kaju")],
  "hinglish-rajma": [item("ek katori", "ubla rajma"), item("120g", "cooked brown rice")],
  "hinglish-hindi": [item("100 g", "उबला आलू"), item("60 g", "दही")],

  "dictation-eggs": [item("two", "boiled eggs"), item("a", "banana")],
  "dictation-rajma": [item("160 grams", "cooked white rice", "160 grams of cooked white rice"),
    item("120 grams", "boiled rajma", "120 grams of boiled rajma")],
  "dictation-fat": [item("4.5 grams", "mustard oil", "4.5 grams of mustard oil"), item("100 grams", "boiled aloo", "100 grams of boiled aloo")],
  "dictation-bowl": [item("150 grams", "cooked oats", "150 grams of cooked oats"), item("15 grams", "almonds"), item("85 grams", "banana")],
  "dictation-no-butter": [item("two", "boiled eggs"), item("50 grams", "white bread", "50 grams of white bread"),
    item("", "butter", "butter", { role: "excluded" })],
  "dictation-eggs-oil": [item("two", "egg omelette", "a two egg omelette"), item("5 grams", "olive oil", "5 grams of olive oil")],
  "dictation-lentils": [item("100g", "cooked lentils"), item("70g", "boiled spinach")],
  "dictation-snack": [item("12 grams", "almonds", "12 grams of almonds"), item("10 grams", "cashews", "10 grams of cashews"), item("one", "apple")],
  "dictation-salad": [item("60 grams", "carrot", "carrot 60 grams"), item("80 grams", "tomato", "tomato 80 grams"),
    item("25 grams", "onion", "onion 25 grams")],
  "dictation-second-helping": [item("120g", "cooked brown rice"), item("40g", "cooked brown rice")],

  "vague-curd": [item("some", "dahi"), item("a few", "almonds")],
  "vague-dosa": [item("one", "plain dosa")],
  "vague-rice": [item("a bowl", "rice", "a bowl of rice"), item("a little", "ghee")],
  "vague-protein": [item("a few", "eggs"), item("some", "onion"), item("", "tomato")],
  "vague-paneer": [item("some", "paneer"), item("100g", "boiled spinach")],
  "vague-cucumber": [item("some", "cucumbers"), item("50g", "carrot"), item("half", "onion", "half an onion")],
  "vague-roti": [item("2", "rotis"), item("a katori", "dal", "a katori of dal"), item("a little", "ghee")],
  "vague-tea": [item("a cup", "chai", "a cup of chai"), item("15g", "almonds")],

  "brand-toast": [item("two slices", "Moreish multigrain bread", "two slices of Moreish multigrain bread"),
    item("a slice", "Amul Pure Milk cheese", "a slice of Amul Pure Milk cheese")],
  "brand-cheese": [item("1 slice", "Amul cheese", "1 slice of Amul cheese"), item("2", "boiled eggs")],
  "brand-plus": [item("a slice", "Amul A+ cheese", "a slice of Amul A+ cheese"), item("40g", "Moreish Multigrain Bread")],
  "brand-two-slices": [item("2 slices", "Amul Slice-on-Slice cheese", "2 slices of Amul Slice-on-Slice cheese"), item("50g", "tomato")],
  "brand-loaf": [item("65g", "Moreish Multigrain Bread", "Moreish Multigrain Bread 65g"), item("5g", "butter")],
  "brand-breakfast": [item("2", "eggs"), item("", "omelette"), item("5g", "butter"),
    item("2", "bread"), item("", "bread", "where 1 bread is 30g and 100g bread is 242kcal",
      { each: "1 bread is 30g", basis: "100g", energy: "242kcal" }),
    item("5g", "Bikaji"), item("", "bhujia")],
  "brand-mixed": [item("20 g", "Amul cheese"), item("120g", "cooked brown rice")],
  "brand-measured": [item("1 slice", "Amul regular cheese", "1 slice of Amul regular cheese"),
    item("2 slices", "Moreish multigrain bread", "2 slices of Moreish multigrain bread, 25g each", { each: "25g each" })],

  "edit-weight": [item("150 g", "cooked white rice"), item("80 g", "boiled rajma")],
  "edit-count": [item("2", "boiled eggs"), item("60g", "tomato")],
  "edit-remove": [item("100g", "boiled aloo"), item("8g", "mustard oil"), item("25g", "onion")],
  "edit-add": [item("120g", "cooked brown rice"), item("80g", "boiled rajma")],
  "edit-swap": [item("90g", "banana"), item("12g", "cashews")],
  "edit-options": [item("some", "salami"), item("two", "boiled eggs")],
  "edit-portion": [item("a few", "eggs"), item("some", "bread")],

  "plan-sandwich": [item("1 piece", "bread", "1 piece of bread"), item("a slice", "Amul cheese", "a slice of Amul cheese"),
    item("some", "cucumber", "cucumbers"), item("one", "onion")],
  "plan-chana": [item("120g", "boiled kabuli chana"), item("30g", "tomato")],
  "plan-omelette": [item("2", "egg omelette"), item("1 tsp", "olive oil")],
  "plan-chicken": [item("160 g", "raw chicken breast"), item("140 g", "cooked white rice")],
  "plan-fruit": [item("a", "banana"), item("15 g", "badam")],
  "plan-roti": [item("65g", "whole wheat atta"), item("4g", "ghee")],
  "plan-oats": [item("45g", "dry oats"), item("100g", "low fat curd"), item("80g", "banana")],
};

// Regression variants with abbreviated quotes and excluded targets. The first
// live run recorded failure categories only; these are not captured responses.
const corrections = {
  "edit-scale": [item("", "banana", "Change banana", { role: "excluded" }), item("65g", "", "65g")],
  "edit-brand": [item("2 slices", "", "2 slices")],
  "edit-weight": [item("120g", "rice", "rice 120g")],
  "edit-count": [item("3", "eggs")],
  "edit-remove": [item("", "onion", "Remove the onion", { role: "excluded" })],
  "edit-add": [item("5g", "ghee")],
  "edit-swap": [item("", "cashews", "cashews", { role: "excluded" }), item("15g", "almonds")],
  "edit-options": [item("", "salami", "Remove salami", { role: "excluded" }), item("30g", "onion")],
  "edit-portion": [item("2", "boiled eggs"), item("60 g", "whole wheat bread")],
};

export function plannerReply(id, action) {
  if (action === "options") return { field: "variety", options: ["Chicken", "Turkey", "Pork"] };
  const items = (action === "reply" ? corrections : readings)[id];
  if (!items) throw new Error(`No ${action} fixture for ${id}`);
  return { intent: "food", items };
}
