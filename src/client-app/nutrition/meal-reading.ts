import { z } from "zod";
import { mealTokens as tokens } from "../../../lib/meal-guard.js";

export const readingSchema = z.object({
  items: z.array(z.object({
    food: z.string().trim().min(1).max(200),
    portion: z.string().trim().max(100),
    each: z.string().trim().max(60),
    role: z.enum(["eaten", "excluded", "uncertain"]),
  }).strict()).max(14),
}).strict();
export type Reading = z.infer<typeof readingSchema>;

// Match the model's proposals against the intact entry, before interpreting any delimiter.
// Only words outside the quoted spans that are demonstrably connective can be discarded.
const connector = new Set("i we had ate used drank also and plus then with alongside along for breakfast lunch dinner snack was aur और एवं".split(" "));

export function groundedPhrases(text: string, reading?: Reading) {
  if (!reading?.items.length || reading.items.some(item => item.role !== "eaten") ||
      /\b(?:or|except|instead|not|no|never|without|between|together|shared|each|per|from|to)\b|[()]/i.test(text)) return;
  const source = tokens(text);
  const phrases: string[] = [];
  let cursor = 0;
  for (const { food, portion, each } of reading.items) {
    if (each || !/\p{L}/u.test(food)) return;
    const name = tokens(food).map(t => t.word);
    const amount = tokens(portion).map(t => t.word);
    const forms = amount.length ? [[...amount, ...name], [...amount, "of", ...name], [...name, ...amount]] : [name];
    let start = cursor;
    let match: string[] | undefined;
    while (start < source.length) {
      match = forms.find(form => form.every((word, i) => source[start + i]?.word === word));
      if (match || !connector.has(source[start].word)) break;
      start++;
    }
    if (!match) return;
    // Two neighbouring nouns alone are not a boundary ("butter chicken", "Amul cheese").
    if (cursor && start === cursor && !/[.,;!?&+\n]/.test(text.slice(source[cursor - 1].end, source[start].start))) return;
    cursor = start + match.length;
    const phrase = text.slice(source[start].start, source[cursor - 1].end);
    if (/[;,\n]|\.(?!\d)/.test(phrase)) return;
    phrases.push(phrase);
  }
  if (source.slice(cursor).some(t => !connector.has(t.word))) return;
  return phrases;
}

const perItem = /\s*(?:,|\(|\bat\b)?\s*(?<![\d./+-])(\d+(?:\.\d+)?|\.\d+)\s*(?:g|gms?|grams?)\s*(?:each|per\s+(piece|slice|scoop|biscuit|packet|egg))\s*\)?[.!]?$/i;

export function statedUnitWeight(phrase: string) {
  const match = phrase.match(perItem);
  if (!match) return;
  return { literal: phrase.slice(0, match.index).trim(), grams: match[1], unit: match[2]?.toLowerCase() };
}

// Keep decimal points, thousands separators, pack names, per-piece evidence and
// compound foods together. Exclusions apply only to their own clause.
export function literalPhrases(text: string, isCompound: (part: string) => boolean, editing = false) {
  const parts = text.replace(/\bamul\s+a\s*\+/gi, "Amul Aplus").replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/,\s*(?=weighed\b|\d+(?:\.\d+)?\s*(?:g|gms?|grams?)\s+(?:each|per\s+\w+)\b)/gi, " ")
    .split(/[,;\n+&]|[.!?]+(?=\s|$)/)
    .flatMap(part => isCompound(part) ? [part] : part.split(/\b(?:and|plus|then|aur)\b|\s(?:और|एवं)(?=\s)/i))
    .flatMap(part => isCompound(part) ? [part] : part.split(/\b(?:(?:along\s+)?with|alongside)\b(?!\s+(?:the\s+)?(?:bones?|skin)\b)|\b(?:in|on)\s+(?=(?:an?|one|two|three|half|some)\s+|\d)/i))
    .map(part => part.trim()).filter(Boolean);
  if (editing) return parts;
  const included = parts.filter(part => !/^(?:(?:i|we)\s+)?(?:skipped|did(?:n['’]t| not) (?:have|eat|drink)|no(?! (?:added |sugar|salt|fat|oil))|not)\b/i.test(part)
    && !/^(?:my (?:friend|partner)|he|she|they)\s+(?:ate|had|drank)\b/i.test(part));
  return included.length ? included : parts;
}

// A comparison or an idiom is evidence for a question, not for consumption.
export function sensoryMentions(text: string) {
  if (!/\b(?:taste|flavou?r|smell|aroma)\b/i.test(text)) return;
  const mentions = [];
  for (const match of text.matchAll(/\b((?:one|two|three|four|five) (?:chicks?|chickens?)) worth of meat\b|\b((?:some |a |an )?([\p{L}-]+)) (?:which|that) (?:is|was) (?:spicy|hot|mild|sweet|sour|smoky|tangy)\b|\b([\p{L}-]+) (?:taste|flavou?r|smell|aroma)\b/giu)) {
    if (match[1]) mentions.push({ quote: match[0], label: "meat", role: "unclear" as const });
    else if (match[2]) mentions.push({ quote: match[2], label: match[3], role: "ingredient" as const });
    else mentions.push({ quote: match[4], label: match[4], role: "possible" as const });
  }
  return mentions.length && mentions.length <= 8 ? mentions : undefined;
}
