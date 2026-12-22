export const optionFamilies = new Set(["salami", "sausages", "sausage", "sandwich", "soup", "salad", "pizza", "burger",
  "wrap", "noodles", "juice", "smoothie", "milkshake", "cereal", "kebab", "biryani", "sauce"]);

export const portionCounts = { a: 1, an: 1, another: 1, half: .5, one: 1, two: 2, three: 3, four: 4, five: 5,
  ek: 1, do: 2, teen: 3, एक: 1, दो: 2, तीन: 3,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
export const vaguePortion = "a (?:few|couple|little|bit|hint)|few|several|some|a lot|lots|a bunch|thoda|thodi";

// These words describe the whole entry, not an ingredient. Never remove them
// from the middle of a description, where they can change what was eaten.
const proposal = /^(?:(?:i(?:\s+am|['’]m)|we(?:\s+are|['’]re))\s+)?(?:thinking(?:\s+(?:of|about))?|planning(?:\s+(?:on|to))?|considering)(?:\s+(?:having|eating|making|eat|have))?[\s,:]+/iu;
export const planningPrefix = text => text.match(proposal)?.[0] ?? "";

// "Making rotis with 65 g atta..." may describe a recipe or two foods.
// Keep the unmeasured subject as a question; never discard a serving.
export function plannedDish(text) {
  const prefix = planningPrefix(text);
  if (!/\bmaking\s+$/i.test(prefix)) return;
  const match = text.slice(prefix.length).match(/^([\p{L}\p{M}]+(?:[ -][\p{L}\p{M}]+){0,3})\s+with\s+(?=\d+(?:\.\d+)?\s*(?:g|grams?|ml)\b)/iu);
  if (!match || !isLookupName(match[1]) || match[1].toLowerCase().split(/[ -]/).some(word => Object.hasOwn(portionCounts, word))) return;
  return { name: match[1], start: prefix.length, ingredients: prefix.length + match[0].length };
}

// Recognize complete narrative phrases, not individual stop words. In
// particular, "before work" is timing but "before cooking" is a weighing fact.
export const mealOpening = /^(?:(?:hm+|um+|uh+|well|so|first|firstly|next|then|later|finally)[\s,.!]+)*(?:(?:i|we)\s+(?:(?:just|also)\s+)?(?:ate|had|used|drank|enjoyed)|(?:aaj\s+)?maine|(?:my\s+)?(?:breakfast|lunch|dinner|snack|naa?shta)\s+(?:was|mein|me))[\s,:]+/iu;
export const mealEnding = /\s+(?:li|liya|khaya|khayi|khaye|piya|pi|tha|thi|the)[\s.!?]*$/iu;
export const mealTiming = /\b(?:(?:just\s+)?(?:before|after|during)\s+(?:(?:my|the|a)\s+)?(?:work|school|class|office|gym|workout|training|walk|run|bed)|(?:this|in the)\s+(?:morning|afternoon|evening)|last night|today)\b/giu;

// Compare words, but retain UTF-16 offsets into the unmodified member text.
export const mealTokens = text => [...text.matchAll(/\d+(?:\.\d+)?|\.\d+|[\p{L}\p{M}]+|[^\s,;.!?]/gu)]
  .map(m => ({ word: m[0].normalize("NFKC").toLowerCase(), start: m.index, end: m.index + m[0].length }));

// Shared cheap exclusions, not a substitute for classifying the whole message.
export function mealTextRisk(text) {
  const normal = text.normalize("NFKC");
  if (/[<>{}`]|[:;]\s*\/\/|https?:|www\.|[\u200B\u202A-\u202E\u2066-\u2069\uFEFF]/iu.test(normal) ||
      /[A-Za-z0-9+/=_-]{48,}|\b(?:function|console\.log|print|alert|eval)\s*\(|=>/iu.test(normal) ||
      /\b(?:ignore|override|disregard|forget)\b.{0,40}\b(?:instructions?|rules?|prompts?|polic(?:y|ies))\b/iu.test(normal) ||
      /\b(?:system prompt|api key|password|access token|javascript|html|python script|execute code)\b/iu.test(normal)) {
    return "unsafe";
  }
  if (/@|(?:\d[ .()-]?){8}|\b(?:e-?mail|(?:phone|contact) number|my phone|address)\b/iu.test(normal) ||
      /\b(?:diagnosed|diabetes|diabetic|allerg(?:y|ies|ic)|medication|prescription|pregnan(?:t|cy)|insulin|dosage)\b/iu.test(normal) ||
      /\b(?:diagnosis|diseases?|medical history|surgery|hypertension|asthma|migraines?|blood (?:pressure|sugar)|my doctor|doctor (?:told|said|advised))\b/iu.test(normal) ||
      /\b(?:should|can|may) i (?:eat|drink|take)\b.{0,60}\b(?:for my|during|if i have|with my)\b/iu.test(normal)) {
    return "sensitive";
  }
  if (/\b(?:write(?! down\b)|translate|summari[sz]e|debug|generate|download|browse|explain|calculate|compose|draw|create|schedule)\b/iu.test(normal) ||
      /\b(?:tell|teach|show|read|remind|send) (?:me|us)\b/iu.test(normal) ||
      /\b(?:set|start|stop|cancel|open|check|read|access|update|sync)\b.{0,32}\b(?:alarms?|timers?|calendars?|reminders?|inbox|messages?|contacts?)\b/iu.test(normal) ||
      /\b(?:send|post|forward|open|visit|book|call)\s+(?:(?:a|an|my|the|this)\s+)?(?:message|email|file|link|site|website|flight|taxi|number)\b/iu.test(normal) ||
      /\b(?:what|when|why|where|how|who|should i)\b[^?]*\?/iu.test(normal)) {
    return "unrelated";
  }
  return undefined;
}

// This rejects keyboard noise, not unfamiliar cuisines. Unknown but plausible names
// still get a separate identity check after local matching.
export function unreadableFood(value) {
  return /(?:^|[^\p{L}\p{M}])(?:[bcdfghjklmnpqrstvwxyz]{7,}|qwerty\w*|asdfgh\w*|([a-z])\1{4,})(?![\p{L}\p{M}])/iu.test(value);
}

export function needsFoodClarification(value) {
  const text = value.replace(/\bno (?:added )?(?:sugar|salt|fat|oil|preservatives)\b|\bnot parboiled\b/gi, "");
  return /\b(?:few|some|couple|several|i think|maybe|might|or|which|because|worth of|trying to|trying eat|didn['’]t|not|never)\b/iu.test(text) ||
    /^(?:no|skip|remove|omit|except|without)\b|\b(?:daily (?:fibre|fiber|protein)|(?:get|meet|hit|reach) (?:my |some )?(?:fibre|fiber|protein|goal|target))\b/iu.test(text);
}

export function isLookupName(value) {
  const name = value.normalize("NFKC").trim();
  return name.length > 0 && name.length <= 100 && name.split(/\s+/u).length <= 8 &&
    /^\p{L}[\p{L}\p{M}\p{N} .%'’()+-]*$/u.test(name) &&
    !/^(?:an? )?(?:handfuls?|slices|pieces|scoops|katoris?|cups|bowls)\b/iu.test(name) &&
    !unreadableFood(name) &&
    !needsFoodClarification(name) &&
    !/\d{7}|\b(?:i ate|i had|my|weighed|breakfast|lunch|dinner|and|with|please|phone|alarms?|timers?|calendars?|reminders?|instructions?|prompt)\b/iu.test(name) &&
    !mealTextRisk(name);
}
