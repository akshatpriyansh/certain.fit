// The accent is already sent by every version of the native theme bridge.
const appearances: Record<string, string> = {
  "#FF6B1A": "ember", "#6FE1F5": "glacier", "#C8A6FF": "orchid", "#A8E48A": "grove",
  "#FF6476": "crimson", "#F6C453": "gold", "#6CA8FF": "cobalt", "#FF85C8": "rose",
};

export function mealCardTheme(accent: string) {
  return appearances[accent.trim().toUpperCase()] ?? "ember";
}

export function recipePlate(name: string, ingredients: string[]) {
  const description = [name, ...ingredients].join(" ");
  if (/\b(oats?|oatmeal|porridge|muesli|banana)\b/i.test(description)) return "oats";
  if (/\b(rice|pulao|khichdi|biryani)\b/i.test(description)) return "bowl";
  if (/\b(eggs?|omelette|omelet|anda)\b/i.test(description)) return "eggs";
  if (/\b(curry|chicken|mutton|goat|lamb|paneer|dal|masala)\b/i.test(description)) return "curry";
  if (/\b(dahi|curd|yogh?urt)\b/i.test(description)) return "curd";
  return "dish";
}

export function mealCardLook(localDay: string, theme: string) {
  const day = Date.parse(localDay) / 86_400_000;
  const cycle = Math.floor(day / 6);
  function order(block: number) {
    let seed = block;
    for (const char of `${theme}:nutrition`) seed = Math.imul(seed ^ char.charCodeAt(0), 16_777_619);
    const slots = [0, 1, 2, 3, 4, 5];
    for (let i = slots.length - 1; i > 0; i--) {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
      const j = Math.floor(seed * (i + 1) / 4_294_967_296);
      [slots[i], slots[j]] = [slots[j], slots[i]];
    }
    return slots;
  }
  const looks = order(cycle);
  if (looks[0] === order(cycle - 1)[5]) [looks[0], looks[1]] = [looks[1], looks[0]];
  return looks[day - cycle * 6];
}
