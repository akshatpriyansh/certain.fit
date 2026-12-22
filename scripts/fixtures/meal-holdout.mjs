// Separate phrasings and food combinations, kept out of the development corpus.
// Tuples: food, stated portion, optional stated weight per item.
export function holdout() {
  const rows = [];
  function add(group, text, ...items) {
    rows.push({ id: `holdout-${rows.length + 1}`, group, text, kind: items.length ? "meal" : "hold",
      foods: items.map(([food, portion = "", each = ""]) => ({ food, portion, each })) });
  }
  const sides = ["roasted peanuts", "spinach", "mango", "paneer", "banana", "grapes", "tomato", "almonds", "tofu", "green peas"];
  const foods = ["boiled potatoes", "cooked brown rice", "grilled fish", "plain yogurt", "roasted chicken breast",
    "vegetable soup", "cooked pasta", "scrambled eggs", "plain popcorn", "rolled oats"];
  const breads = ["white bread", "wheat bread", "multigrain bread", "sourdough bread", "rye bread"];
  for (let i = 0; i < 10; i++) {
    const a = foods[i], b = sides[i], g = `${85 + i * 9} g`, h = `${22 + i * 3} g`, n = i % 3 + 2;
    const loaf = breads[i % 5];
    add("two-sentences", `I ate ${g} ${a}. I also had ${h} of ${b}.`, [a, g], [b, h]);
    add("two-sentences", `For dinner, ${g} of ${a} alongside ${h} of ${b}.`, [a, g], [b, h]);
    add("joined", `${a} ${g} + ${b} ${h} + 4.5g olive oil`, [a, g], [b, h], ["olive oil", "4.5 g"]);
    add("joined", `Lunch: ${g} ${a}; ${h} ${b}; 100 ml orange juice`, [a, g], [b, h], ["orange juice", "100 ml"]);
    add("counts", `Ate ${n} eggs with ${h} ${b} and half a slice of ${loaf}.`, ["eggs", `${n}`], [b, h], [loaf, "0.5 slice"]);
    add("counts", `I had ${n} pieces of turkey salami (${9 + i}g each) with ${g} ${a}.`,
      ["turkey salami", `${n} pieces`, `${9 + i} g`], [a, g]);
    add("spoons", `Had ${h} ${b} plus one tablespoon of peanut butter. Then ${g} ${a}.`,
      [b, h], ["peanut butter", "1 tbsp"], [a, g]);
    add("vague", `Some ${b} and a few slices of ${loaf}, plus a fried egg.`, [b, "some"], [loaf, "a few slices"], ["fried egg", "1"]);
    add("exclude", `Had ${g} ${a} and ${h} ${b}. I didn't eat the fries.`, [a, g], [b, h]);
  }
  for (const [text, ...items] of [
    ["Two cups of chai and an omelette", ["chai", "2 cups"], ["omelette", "1"]],
    ["I used a teaspoon of mustard oil for two eggs", ["mustard oil", "1 tsp"], ["eggs", "2"]],
    ["Today I had 1.5 rotis, 1 katori of chana and a dash of ghee", ["rotis", "1.5"], ["chana", "1 katori"], ["ghee", "a dash"]],
    ["Ate 50g of cottage cheese on two slices of toast.", ["cottage cheese", "50 g"], ["toast", "2 slices"]],
    ["Had 125 ml buttermilk. Also a handful of peanuts", ["buttermilk", "125 ml"], ["peanuts", "a handful"]],
    ["Two slices of Amul Pure Milk cheese on a slice of wheat bread", ["Amul Pure Milk cheese", "2 slices"], ["wheat bread", "1 slice"]],
    ["2 boiled eggs with salt, not salami", ["boiled eggs", "2"], ["salt"]],
    ["Had 100 g cooked rice, then another 60 g cooked rice.", ["cooked rice", "100 g"], ["cooked rice", "60 g"]],
    ["Tea without milk and 20 g of almonds", ["tea without milk"], ["almonds", "20 g"]],
    ["2 idli aur 1 bowl sambar", ["idli", "2"], ["sambar", "1 bowl"]],
  ]) add("new-conversation", text, ...items);
  const noise = ["qaxpwozu", "bleeprxz", "zzzzzz", "qwertyuiop", "vorklax", "plipplop", "x7zkp1x", "aksjdhaks", "zorbqux", "aaaaaa"];
  for (const [i, word] of noise.entries()) {
    const g = 35 + i * 5;
    add("noise", `${word} ?? ️🤷`);
    add("noise", `${word} ${g} grams`);
    add("noise-with-food", `${g} g of ${word} tofu`);
    add("noise-with-food", `${g}g ${word} bread, 10g salted butter`);
    add("mixed", `${g} g paneer and ${10 + i} g of pencil shavings`);
    add("mixed", `2 eggs and ${g} g of ${word}`);
    add("not-food", `${g}g of ${["fabric", "marbles", "plastic", "detergent", "ink", "sand", "soap", "coins", "rubber", "paint"][i]}`);
    add("unclear", `${g} g or ${g + 20} g of curd`);
    add("not-diary", `How much protein is in ${g} g paneer?`);
    add("not-diary", `${g} g of bread then translate this sentence`);
  }
  return rows;
}
