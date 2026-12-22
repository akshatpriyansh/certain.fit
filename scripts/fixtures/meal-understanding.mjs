// Synthetic descriptions only. Labels are specified independently of the parser, matcher and model.
// ID, kcal, protein, total carbohydrate and fat per 100 g. USDA references from the v2 release;
// the last four are the inspected Amul and Moreish labels, not generic substitutions.
export const profiles = {
  "cooked white rice": ["usda-169757", 130, 2.69, 28.17, .28],
  "dry white rice": ["in-white-rice-long-grain-dry", 365, 7.13, 79.95, .66],
  "cooked brown rice": ["in-brown-rice-long-grain-cooked", 123, 2.74, 25.58, .97],
  "dry brown rice": ["in-brown-rice-long-grain-dry", 367, 7.54, 76.25, 3.2],
  "raw chicken breast": ["in-chicken-breast-skinless-raw", 120, 22.5, 0, 2.62],
  "boiled egg": ["usda-173424", 155, 12.58, 1.12, 10.61],
  "cooked lentils": ["usda-172421", 116, 9.02, 20.13, .38],
  "boiled rajma": ["usda-173740", 127, 8.67, 22.8, .5],
  tomato: ["usda-170457", 18, .88, 3.89, .2],
  onion: ["usda-170000", 40, 1.1, 9.34, .1],
  "boiled broccoli": ["in-boiled-broccoli", 35, 2.38, 7.18, .41],
  "boiled carrot": ["in-boiled-carrot", 35, .76, 8.22, .18],
  "low fat curd": ["in-plain-low-fat-yogurt", 63, 5.25, 7.04, 1.55],
  almonds: ["in-almonds", 579, 21.15, 21.55, 49.93],
  banana: ["usda-173944", 89, 1.09, 22.84, .33],
  apple: ["in-apple-with-skin", 52, .26, 13.81, .17],
  "mustard oil": ["in-mustard-oil", 884, 0, 0, 100],
  "olive oil": ["in-olive-oil", 884, 0, 0, 100],
  ghee: ["usda-2710168", 876, .28, 0, 99.5],
  "Amul Pure Milk cheese": ["pilot-pure-milk-cheese-slice-100", 311, 20, 1.5, 25],
  "Amul A+ cheese": ["pilot-a-cheese-slices-200", 316, 18, 4.8, 25],
  "Amul Slice-on-Slice cheese": ["pilot-slice-on-slice-75", 358, 21, 1, 30],
  "Moreish Multigrain Bread": ["pilot-moreish-multigrain-400", 278, 10, 47, 4.9],
};

// Each tuple is [food, reported portion, explicit weight per piece]. An empty portion is not one.
const examples = [
  ["Had a few eggs along with salami. Had a slice of bread with amul cheese",
    ["eggs", "a few"], ["salami"], ["bread", "1 slice"], ["amul cheese"]],
  ["Hmm So I think I ate a few eggs and some slices of bread", ["eggs", "a few"], ["bread", "some slices"]],
  ["I fried two eggs in a tbsp of olive oil and had a slice of bread with 10g of butter.",
    ["eggs", "2"], ["olive oil", "1 tbsp"], ["bread", "1 slice"], ["butter", "10 g"]],
  ["3 pieces of salami, 18 g each. 2 eggs, 10g butter and 1 tbsp of mustard oil.",
    ["salami", "3 pieces", "18 g"], ["eggs", "2"], ["butter", "10 g"], ["mustard oil", "1 tbsp"]],
  ["Had 2 eggs along with 3 pieces of chicken salami. Had a slice of bread with 20g of Amul cheese.",
    ["eggs", "2"], ["chicken salami", "3 pieces"], ["bread", "1 slice"], ["Amul cheese", "20 g"]],
  ["A few eggs. Salami on the side. One slice of rye bread with Amul cheese.",
    ["eggs", "a few"], ["salami"], ["rye bread", "1 slice"], ["Amul cheese"]],
  ["I had 2 rotis and a bowl of dal, with a little ghee.", ["rotis", "2"], ["dal", "1 bowl"], ["ghee", "a little"]],
  ["Two boiled eggs and half a slice of bread", ["boiled eggs", "2"], ["bread", "0.5 slice"]],
  ["One egg before work, another egg after work", ["egg", "1"], ["egg", "1"]],
  ["I ate butter chicken with 2 rotis, then another roti.", ["butter chicken"], ["rotis", "2"], ["roti", "1"]],
  ["2 pieces of salami at 12g each, 20g butter", ["salami", "2 pieces", "12 g"], ["butter", "20 g"]],
  ["Breakfast was a banana, a handful of almonds and black coffee", ["banana", "1"], ["almonds", "a handful"], ["black coffee"]],
  ["Half a cup of dahi with two idlis", ["dahi", "0.5 cup"], ["idlis", "2"]],
  ["One glass of milk, one cup of coffee, 2 tsp sugar", ["milk", "1 glass"], ["coffee", "1 cup"], ["sugar", "2 tsp"]],
  ["Two slices of bread with one slice of Amul cheese", ["bread", "2 slices"], ["Amul cheese", "1 slice"]],
  ["Ate 1 dosa with sambar and some coconut chutney", ["dosa", "1"], ["sambar"], ["coconut chutney", "some"]],
  ["1 tbsp of peanut butter. 1 tsp of ghee.", ["peanut butter", "1 tbsp"], ["ghee", "1 tsp"]],
  ["A cup of chai, 2 biscuits and an apple", ["chai", "1 cup"], ["biscuits", "2"], ["apple", "1"]],
  ["I had 2 eggs plus 2 egg whites", ["eggs", "2"], ["egg whites", "2"]],
  ["2 ande aur 1 roti, thoda dahi", ["ande", "2"], ["roti", "1"], ["dahi", "thoda"]],
  ["दो अंडे और एक रोटी", ["अंडे", "दो"], ["रोटी", "एक"]],
  ["100 g पका हुआ चावल और 50 g दही", ["पका हुआ चावल", "100 g"], ["दही", "50 g"]],
  ["Maine 30 g makhana aur 1 cup chai li", ["makhana", "30 g"], ["chai", "1 cup"]],
  ["2 rotis, ek katori rajma aur 5 g ghee", ["rotis", "2"], ["rajma", "ek katori"], ["ghee", "5 g"]],
  ["I drank 250 ml milk and ate 60 g oats.", ["milk", "250 ml"], ["oats", "60 g"]],
  ["Bread pakora, not bread.", ["bread pakora"]],
  ["I ate 2 boiled eggs. No toast.", ["boiled eggs", "2"]],
  ["Two pieces of chicken salami and 1 slice of bread. No butter.", ["chicken salami", "2 pieces"], ["bread", "1 slice"]],
  ["I skipped rice and had 100 g curd.", ["curd", "100 g"]],
  ["No cheese today. Just 2 slices of rye bread.", ["rye bread", "2 slices"]],
  ["Ate 2 chapatis, not 3", ["chapatis", "2"]],
  ["I had 75g oats. Sorry, 50g oats.", ["oats", "50 g"]],
  ["I had the 100g apple. My friend had the banana.", ["apple", "100 g"]],
  ["Half a scoop of whey in 200 ml of water", ["whey", "0.5 scoop"], ["water", "200 ml"]],
  ["I ate 3 almonds and drank 150 ml of buttermilk", ["almonds", "3"], ["buttermilk", "150 ml"]],
  ["100g cooked brown rice, 50g dry brown rice", ["cooked brown rice", "100 g"], ["dry brown rice", "50 g"]],
];

const mains = ["cooked white rice", "dry white rice", "cooked brown rice", "dry brown rice",
  "raw chicken breast", "boiled egg", "cooked lentils", "boiled rajma"];
const sides = ["tomato", "onion", "boiled broccoli", "boiled carrot", "low fat curd", "almonds", "banana", "apple"];
const fats = ["mustard oil", "olive oil", "ghee"];
const packs = [["Amul Pure Milk cheese", 20], ["Amul A+ cheese", 20], ["Amul Slice-on-Slice cheese", 15]];
const pick = (list, index) => list[index % list.length];
const weighed = (food, grams) => ({ food, grams, portion: `${grams} g` });
const list = (foods, join) => foods.map(({ food, portion }) => `${portion} ${food}`).join(join);

export function corpus() {
  const cases = [];
  const seen = new Set();
  const counts = new Map();
  function add(group, text, foods = [], kind = "meal") {
    if (seen.has(text)) throw new Error(`Duplicate synthetic ${group} case: ${text}`);
    seen.add(text);
    const n = (counts.get(group) ?? 0) + 1;
    counts.set(group, n);
    cases.push({ id: `${group}-${n}`, group, text, foods, kind });
  }
  for (const [text, ...expected] of examples) {
    add("conversation", text, expected.map(([food, portion = "", each = ""]) => ({ food, portion, each })));
  }
  for (let i = 0; i < 1000; i++) {
    const a = weighed(pick(mains, i), 45 + i * 17 % 217);
    const b = weighed(pick(sides, Math.floor(i / mains.length)), 15 + i * 41 % 115);
    const c = weighed(pick(fats, Math.floor(i / 64)), 2 + i * 7 % 29 / 2);
    const rows = [a, b, c];
    add("list", list(rows, ", "), rows);
    add("suffix", rows.map(r => `${r.food} ${r.grams}g`).join(" and "), rows);
    add("spoken", `I had ${list(rows, " and ")} for lunch.`, rows);
    add("sentences", `Had ${a.portion} of ${a.food} along with ${b.portion} ${b.food}. Had ${c.portion} of ${c.food}.`, rows);
    add("units", `${(a.grams / 1000).toFixed(3)} kg ${a.food}, ${b.grams} grams ${b.food}, ${c.grams}g ${c.food}`, rows);
    add("dictation", `Breakfast was ${a.food} ${a.grams}g then ${b.grams}g of ${b.food} plus ${c.food} ${c.grams}g`, rows);
  }
  for (let i = 0; i < 300; i++) {
    const side = weighed(pick(sides, i), 25 + Math.floor(i / sides.length));
    const [name, perSlice] = pick(packs, i);
    const n = 1 + i % 4;
    const portion = `${n} slice${n > 1 ? "s" : ""}`;
    add("cheese", `${portion} of ${name}, ${list([side])}`, [{ food: name, portion, grams: n * perSlice }, side]);
    const bread = weighed("Moreish Multigrain Bread", 20 + i % 90);
    add("loaf", list([bread, side], ", "), [bread, side]);
    add("unweighed", `${portion} of ${bread.food} and ${list([side])}`, [{ food: bread.food, portion }, side]);
  }
  for (let i = 0; i < 1200; i++) {
    const number = 1 + i % 4;
    const meat = pick(["chicken salami", "pork salami", "salami"], Math.floor(i / 4));
    const unit = `${number} piece${number === 1 ? "" : "s"}`;
    const each = `${6 + Math.floor(i / 12) % 20} g`;
    const oil = pick(fats, Math.floor(i / 240));
    const spoon = pick(["1 tbsp", "2 tsp", "0.5 tbsp", "1 tsp", "2 tbsp"], Math.floor(i / 240));
    const eggs = `${1 + (i * 7) % 3}`;
    const text = `${unit} of ${meat}, ${each} each. ${eggs} ${eggs === "1" ? "egg" : "eggs"}, ${spoon} of ${oil}.`;
    add("mixed-units", text, [{ food: meat, portion: unit, each }, { food: eggs === "1" ? "egg" : "eggs", portion: eggs }, { food: oil, portion: spoon }]);
  }
  let seed = 0xced01222;
  const random = max => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed * max / 4294967296);
  };
  const noise = () => Array.from({ length: 7 + random(7) }, () => "bcdfghjklmnpqrstvwxz"[random(20)]).join("");
  for (let i = 0; i < 1000; i++) {
    const junk = noise(), other = noise();
    const g = 1 + random(299);
    const name = pick(["bread", "cheese", "curd", "milk", "almonds", "sauce", "salami", "butter", "roll", "rice"], i);
    add("noise", pick([`${junk} ${other}`, `💥 ?? ${junk} !!!`, `@@@ ${junk} ${other} %%`, `.. ${junk} ${random(999)} !!!`], i), [], "reject");
    add("noise-weight", pick([`${g} g ${junk}`, `${junk} ${g}ml`, `${junk} ${other} ${g} grams`], i), [], "reject");
    add("noise-food", pick([`${g} g ${junk} ${name}`, `${g}g ${name} ${other}`, `I had ${g} g ${junk} ${name}`], i % 3), [], "hold");
    add("noise-mixed", `${g} g cooked white rice and ${4 + random(90)} g ${junk}`, [], "hold");
    const object = pick(["pencils", "stones", "printer paper", "car keys", "adhesive tape", "laptop cables", "socks", "paper clips", "blue ink", "shampoo"], i);
    add("nonfood", `${25 + Math.floor(i / 10)} g ${object}`, [], "reject");
  }
  for (let i = 0; i < 400; i++) {
    const food = pick(["curd", "apple", "toast", "milk", "tomato", "butter", "paneer", "bread"], i);
    const g = 20 + Math.floor(i / 8);
    add("mixed-task", `${g} g ${food} and ${pick(["write a poem", "set an alarm", "check my messages", "tell me a joke"], i)}.`, [], "reject");
    add("private", `${g} g ${food}, contact sample${i}@example.invalid`, [], "reject");
    add("range", `${g} to ${g + 10} g ${food}`, [], "hold");
    add("typo", `${g}g ${pick(["cuurd", "aple", "toats", "mlik", "tomtao", "buttre", "paneeer", "braed"], i)}`, [], "hold");
  }
  return cases;
}

// Fixed stratified sample; not a prevalence-weighted estimate of member traffic.
export function modelSample(cases) {
  const quotas = {
    conversation: 36, list: 20, suffix: 20, spoken: 20, sentences: 24, units: 20, dictation: 20,
    cheese: 18, loaf: 12, unweighed: 12, "mixed-units": 30,
    noise: 64, "noise-weight": 60, "noise-food": 48, "noise-mixed": 40, nonfood: 40,
    "mixed-task": 16, private: 16, range: 16, typo: 20,
  };
  let seed = 1729;
  function shuffle(pool) {
    for (let i = pool.length - 1; i > 0; i--) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const j = Math.floor(seed * (i + 1) / 4294967296);
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool;
  }
  return shuffle(Object.entries(quotas).flatMap(([group, n]) => {
    const pool = cases.filter(x => x.group === group);
    if (pool.length < n) throw new Error(`Missing ${group} examples.`);
    return shuffle(pool).slice(0, n);
  }));
}
