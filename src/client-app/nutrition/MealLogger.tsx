import { useCallback, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { ArrowRight, ArrowUp, AudioLines, Barcode, BookOpen, Camera, Check, CheckCircle2, ChevronDown, ChevronLeft, CircleHelp, Leaf, Mic, Pencil, Plus, Search, Sparkles, Square, Undo2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { foodResolutionBridge, setDiarySheetVisible } from "../app-host";
import BarcodeLookup from "./BarcodeLookup";
import LabelScanner from "./LabelScanner";
import { CatalogDetails, FoodSearch, ManualFood, RecipeBuilder, RecipeIcon, RecipeVideo, type Catalog } from "./FoodPicker";
import { IngredientNutrition } from "./IngredientNutrition";
import { answerLine, choices, draftFromRecipe, editMeal, genericAlternative, parseMeal, questions, recipeForMeal, replaceLineFood, resolveMeal,
  reviewIssue, suggestedName, type MealDraft, type MealLine, type QuestionField } from "./meal-input";
import { mealCardTheme } from "./meal-card";
import { catalogLabels, macros, nutrientInfo, number, recipeNutrients, type Food, type MealSlot, type Recipe } from "./model";
import { useMealInput } from "./use-meal-input";
import { lookupItems, markLookup, mergeResolution, reportMatch, resolveMisses, type Consent, type LookupItem } from "./food-resolution";
import "./meal-logger.css";

export type LoggerMode = "Describe" | "Recipes" | "Scan";
type Panel = LoggerMode | "Review" | "Search" | "Manual" | "Ingredient" | "Calories" | "Builder" | "Label" | "Discard";
type Props = {
  catalog: Catalog;
  recipes: Recipe[];
  initialMode: LoggerMode;
  initialSlot: MealSlot;
  slots: MealSlot[];
  date: string;
  existing?: Recipe;
  close: () => void;
  save: (meal: Recipe, slot: MealSlot, keep: boolean) => string | null;
  saveRecipe: (recipe: Recipe) => string | null;
};

export function MealActions({ open, hidden }: { open: (mode: LoggerMode) => void; hidden?: boolean }) {
  return <nav className="ml-actions" aria-label="Meal actions" hidden={hidden}>
    <button type="button" onClick={() => open("Describe")}><AudioLines />Log meal</button>
    <button type="button" onClick={() => open("Recipes")}><BookOpen />Recipes</button>
    <button type="button" onClick={() => open("Scan")}><Barcode />Scan</button>
  </nav>;
}

function IngredientIcon({ item }: { item: MealLine }) {
  const name = item.food?.name ?? item.label;
  const plate = [/\b(goat|mutton|lamb|meat|chicken)\b/i, /\b(curd|dahi|yogh?urt)\b/i, /\boil\b/i, /\bonion\b/i, /\btomato\b/i]
    .findIndex(pattern => pattern.test(name));
  if (/\b(rice|chawal)\b|चावल/i.test(name)) return <span className="ml-glyph" aria-hidden="true"><i className="ml-rice" /></span>;
  return <span className="ml-glyph" aria-hidden="true">{plate === -1 ? <Leaf /> :
    <i style={{ backgroundPositionX: `${plate * 25}%` }} />}</span>;
}

function needsNutrition(row: MealLine) {
  return !row.food && !row.lookup?.choices && row.lookup?.status !== "pending" && row.lookup?.status !== "needs_permission";
}

function matchLabel(item: MealLine) {
  const food = item.food;
  if (item.lookup?.status === "pending") return "Checking nutrition…";
  if (item.lookup?.status === "needs_permission") return "Waiting for permission";
  if (item.lookup?.status === "unavailable") return "Nutrition lookup unavailable";
  if (item.lookup?.status === "choice") return "Choose a product";
  if (!food) return "Nutrition missing";
  if (food.discovery) return `${food.discovery.method === "estimate" ? "AI estimate" : "Web source"} · ${item.lookup?.status === "cached" ? "On this phone" : food.discovery.preparation}`;
  if (item.lookup?.status === "matched") return `Certain · ${food.name}`;
  const info = food.catalog;
  return !info ? food.source === "barcode" ? "Scanned product" : "My food" :
    info.method !== "reference" ? catalogLabels[info.method] :
    item.label.toLowerCase() === food.name.toLowerCase() ? info.preparation : `Using ${food.name}`;
}

function Wave() {
  return <div className="ml-wave" aria-hidden="true">
    {Array.from({ length: 48 }, (_, i) => <i key={i} style={{
      height: `${10 + 82 * Math.sin(i * .68) ** 2 * Math.sin((i + 1) * Math.PI / 49)}%`, animationDelay: `${-i * .13}s`,
    }} />)}
  </div>;
}

function keepKeyboard(event: PointerEvent) {
  if (event.target instanceof Element && event.target.closest("button") && document.activeElement?.matches("textarea,input")) {
    event.preventDefault();
  }
}

function scrollToCardPart(node: HTMLElement, top = false) {
  const area = node.closest<HTMLElement>(".ml-scroll");
  if (!area) return;
  const y = node.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop;
  area.scrollTo({ top: top ? 0 : y, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
}

function IngredientChecks({ rows, attempted, disabled, answer, editText, submit }: {
  rows: MealLine[]; attempted: boolean; disabled: boolean;
  answer: (i: number, field: QuestionField, value: string) => void; editText: () => void; submit: () => void;
}) {
  const issues = rows.map(questions);
  const count = issues.flat().length;
  const first = attempted ? issues.findIndex(list => list.length) : -1;
  return <>
    <div className="ml-between"><h2>Ingredients</h2><button className="ml-link" onClick={editText} disabled={disabled}><Pencil />Edit text</button></div>
    <div className="ml-progress" data-invalid={first >= 0 || undefined} data-ready={!count || undefined} role="status">
      {count ? <CircleHelp /> : <CheckCircle2 />}
      {first >= 0 ? `${rows[first].label}: ${issues[first][0].message}` :
        count ? `${count} detail${count === 1 ? "" : "s"} missing` :
        rows.length === 1 ? "Ingredient ready" : `All ${rows.length} ingredients ready`}
    </div>
    <ul className="ml-checks">
      {rows.map((row, i) => {
        const missing = (field: QuestionField) => issues[i].find(issue => issue.field === field);
        const unit = row.unit;
        const weight = (field: "pack" | "amount") => <label className="ml-weight" data-missing={!!missing(field) || undefined}>
          <input aria-label={`${row.label}${field === "pack" ? " pack" : row.pack !== undefined ? " meat only" : ""} (${unit})`}
            type="number" inputMode="decimal" min="0.1" max={field === "amount" && row.pack || 5000} step="any"
            enterKeyHint="done" value={row[field]} placeholder="Enter" disabled={disabled}
            data-first={issues[i][0]?.field === field || undefined} aria-invalid={!!missing(field)} onFocus={e => e.target.select()}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); submit(); } }}
            onChange={e => answer(i, field, e.target.value)} />{unit}
        </label>;
        return <li key={row.id} data-invalid={first === i || undefined}>
          <div className="ml-between"><IngredientIcon item={row} /><div className="ml-check-name"><strong>{row.label}</strong>
            {row.state && <small>Weighed {row.state} cooking</small>}
            {missing("description") && <small className="ml-missing">{missing("description").message}</small>}
            {missing("amount") && <small className="ml-missing">{missing("amount").message}</small>}
          </div>{missing("description") ? <button data-first className="ml-link" onClick={editText}>Edit</button> : weight("amount")}</div>
          {row.pack !== undefined && <div className="ml-between ml-pack-weight">
            <span className={missing("pack") ? "ml-missing" : ""}>Pack including bones</span>{weight("pack")}</div>}
          {(["cut", "oil", "state"] as const).map(field => {
            if (!missing(field) && !row.ask?.includes(field)) return null;
            const selected = field === "oil" ? row.label : row[field];
            return <fieldset key={field} disabled={disabled}>
              <legend className={missing(field) ? "ml-missing" : ""}>{choices[field].message}</legend>
              <div>{choices[field].options.map(([value, text]) => <button key={value} data-first={issues[i][0]?.field === field || undefined}
                aria-pressed={value === selected} onClick={() => answer(i, field, value)}>
                {value === selected && <Check />}{text}</button>)}</div>
            </fieldset>;
          })}
        </li>;
      })}
    </ul>
  </>;
}

function RecipeList({ recipes, onPick, build }: {
  recipes: Recipe[]; onPick: (item: Recipe) => void; build: (item?: Recipe) => void;
}) {
  const [query, setQuery] = useState("");
  const matches = recipes.filter(item => [item.name, ...item.ingredients.flatMap(row => [row.label ?? "", row.food.name])]
    .some(name => name.toLowerCase().includes(query.toLowerCase().trim())));
  return <>
    <div className="ml-book">
      <div><DialogTitle>My recipes</DialogTitle><p>Pick a favourite. Adjust it for today before saving.</p></div>
      <span className="ml-art" aria-hidden="true" />
    </div>
    <label className="nt-search"><Search size={18} /><input type="search" aria-label="Search recipes" placeholder="Search recipes or ingredients"
      value={query} onChange={event => setQuery(event.target.value)} /></label>
    <div className="ml-between"><h3>Saved recipes</h3><button className="ml-link" onClick={() => build()}><Plus /> New recipe</button></div>
    {!matches.length && <p className="nt-muted">{recipes.length ? "No matches. Try another ingredient." : "Turn on Save to Recipes when you save a meal to keep it here."}</p>}
    <ul className="nt-choice-list">
      {matches.map(item => {
        const values = recipeNutrients(item);
        return <li className="nt-recipe-choice" key={item.id}>
          <button className="nt-choice" onClick={() => onPick(item)}>
            <span className="nt-recipe-label"><RecipeIcon recipe={item} />
              <span><strong>{item.name}</strong><small>{number(values.calories, 0)} kcal
                {values.protein !== undefined && ` · ${number(values.protein, 0)} g protein`} per serving</small></span>
            </span><ArrowRight size={17} />
          </button>
          <button className="ml-link" aria-label={`Edit ${item.name}`} onClick={() => build(item)}><Pencil /></button>
        </li>;
      })}
    </ul>
  </>;
}

function useMealViewport(dialog: HTMLDivElement | null) {
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!dialog || !viewport) return;
    let frame: number;
    const revealPortion = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const input = dialog.querySelector<HTMLInputElement>('.ml-weight input:focus, .nt-field:has(+ .nt-ingredient-nutrition) input:focus, .ml-label-entry input:focus');
        if (!input || !dialog.hasAttribute("data-compact")) return;
        const area = input.closest<HTMLElement>(".ml-scroll") ?? dialog;
        if (input.closest(".ml-label-entry")) {
          input.scrollIntoView({ block: "nearest", behavior: "instant" });
          return;
        }
        const line = input.closest("li, form, .ml-scroll")?.querySelector(".nt-nutrition-line") ?? input;
        const bounds = area.getBoundingClientRect();
        const invalid = input.closest<HTMLElement>(".ml-checks li[data-invalid]");
        if (invalid) {
          const row = invalid.getBoundingClientRect();
          if (row.height < bounds.height && (row.top < bounds.top || row.bottom > bounds.bottom)) {
            area.scrollTop += row.top - bounds.top - 10;
            return;
          }
        }
        const top = input.getBoundingClientRect().top - bounds.top - 8;
        const bottom = line.getBoundingClientRect().bottom - bounds.bottom + 8;
        // WebKit keeps just the input in view. Scroll its own panel, not the diary behind it.
        if (top < 0) area.scrollTop += top;
        else if (bottom > 0) area.scrollTop += Math.min(top, bottom);
      });
    };
    const sync = () => {
      dialog.style.setProperty("--nt-visible-top", `${Math.max(0, viewport.offsetTop)}px`);
      dialog.style.setProperty("--nt-visible-height", `${viewport.height}px`);
      dialog.toggleAttribute("data-compact", viewport.height < 570);
      revealPortion();
    };
    sync();
    dialog.addEventListener("focusin", revealPortion);
    dialog.addEventListener("input", revealPortion);
    viewport.addEventListener("resize", sync);
    viewport.addEventListener("scroll", sync);
    return () => {
      cancelAnimationFrame(frame);
      dialog.removeEventListener("focusin", revealPortion);
      dialog.removeEventListener("input", revealPortion);
      viewport.removeEventListener("resize", sync);
      viewport.removeEventListener("scroll", sync);
    };
  }, [dialog]);
}

export default function MealLogger({ catalog, recipes, initialMode, initialSlot, slots, date, existing, close, save, saveRecipe }: Props) {
  const [path, setPath] = useState<Panel[]>([existing ? "Review" : initialMode]);
  const mode = path[path.length - 1];
  const [slot, setSlot] = useState(initialSlot);
  const [description, setDescription] = useState("");
  const [listed, setListed] = useState(false);
  const priorDescription = useRef<MealDraft>();
  const [attempted, setAttempted] = useState(false);
  const [sheet, setSheet] = useState<HTMLDivElement | null>(null);
  const collected = useRef<HTMLDivElement>(null);
  const [jump, setJump] = useState(0);
  const [edit, setEdit] = useState("");
  const [name, setName] = useState<string>();
  const [keep, setKeep] = useState(false);
  const [draft, setDraft] = useState<MealDraft>(() => existing ? draftFromRecipe(existing) : { title: "", rows: [] });
  const [history, setHistory] = useState<MealDraft[]>([]);
  const [change, setChange] = useState("");
  const [template, setTemplate] = useState<Recipe>();
  const [servings, setServings] = useState("1");
  const [building, setBuilding] = useState<Recipe>();
  const [index, setIndex] = useState(-1);
  const [line, setLine] = useState<MealLine>();
  const [manualName, setManualName] = useState("");
  const [calories, setCalories] = useState("");
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<HTMLDivElement | null>(null);
  const notes = useRef<HTMLTextAreaElement>(null);
  const followUp = useRef<HTMLTextAreaElement>(null);
  const clarification = useRef<HTMLTextAreaElement>(null);
  const originalWeight = useRef<MealDraft>();
  const submitted = useRef(false);
  const lookupBusy = useRef(false);
  const canDispatch = useRef(false);
  const [resolving, setResolving] = useState(false);
  const inReview = mode === "Review";
  const describing = mode === "Describe";
  const input = useMealInput(describing && !listed ? description.trim() : "");
  const theme = mealCardTheme(document.documentElement.style.getPropertyValue("--certain-ios-accent"));
  const listening = input.state === "listening";
  const busy = input.busy;
  const missing = draft.rows.filter(reviewIssue);
  const invalid = missing.find(row => questions(row).length);
  const blocker = invalid ?? missing.find(row => row.lookup?.status !== "pending") ?? missing[0];
  const needsLabel = draft.rows.find(row => row.food?.catalog?.excludeFromRecipes);
  const ready = !missing.length && draft.rows.length > 0 && (!template || (Number(servings) >= .1 && Number(servings) <= 50));
  const preview = inReview && ready ? recipeForMeal(draft, "preview", name ?? "") : undefined;
  const totals = preview && recipeNutrients(preview);
  const incomplete = !!invalid;
  const permission = draft.rows.find(row => row.lookup?.status === "needs_permission")?.lookup;
  const pending = draft.rows.some(row => row.lookup?.status === "pending");
  const checking = !incomplete && !permission && blocker && !blocker.food &&
    (blocker.lookup?.status === "pending" || (!blocker.lookup && catalog.loading));
  const retryable = draft.rows.some(row => row.lookup?.status === "unavailable");
  const previous = path[path.length - 2];
  const status = input.state === "interpreting" ? "Reading ingredients…" : listening ? "Listening… Tap Done when you finish." :
    input.state === "transcribing" ? "Transcribing…" : input.notice;
  useMealViewport(sheet);
  useMealViewport(dialog);
  useLayoutEffect(() => {
    setDiarySheetVisible(true);
    return () => setDiarySheetVisible(false);
  }, []);
  useLayoutEffect(() => {
    if (!dialog) return;
    dialog.scrollTop = 0;
    dialog.querySelector(".ml-scroll")?.scrollTo(0, 0);
  }, [mode, dialog]);
  useLayoutEffect(() => {
    if (!jump || !collected.current || !describing) return;
    if (attempted) {
      const target = collected.current.querySelector<HTMLElement>("li[data-invalid] [data-first]");
      if (target) {
        target.focus({ preventScroll: true });
        scrollToCardPart(target.closest("fieldset") ?? target.closest("li"));
      }
    } else scrollToCardPart(collected.current);
    setJump(0);
  }, [jump, attempted, describing]);

  useLayoutEffect(() => {
    canDispatch.current = inReview && !incomplete;
    return () => { canDispatch.current = false; };
  }, [inReview, incomplete]);

  const lookup = useCallback(async (items: LookupItem[], consent?: Consent) => {
    if (lookupBusy.current || !items.length || !foodResolutionBridge()) return;
    lookupBusy.current = true;
    setResolving(true);
    setDraft(current => markLookup(current, items, "pending"));
    try {
      await resolveMisses(items, (requested, receipt, cached) => {
        setDraft(current => mergeResolution(current, requested, receipt, cached));
      }, consent, () => canDispatch.current);
    } catch {
      setDraft(current => markLookup(current, items, "unavailable"));
    } finally {
      lookupBusy.current = false;
      setResolving(false);
    }
  }, []);

  useLayoutEffect(() => {
    if (!inReview || catalog.loading || incomplete || draft.rows.every(row => !!row.food)) return;
    const next = resolveMeal(draft, catalog.foods);
    if (next !== draft) setDraft(next);
    else if (!resolving && !catalog.error && foodResolutionBridge()) void lookup(lookupItems(draft));
  }, [draft, inReview, incomplete, resolving, catalog.loading, catalog.error, catalog.foods, lookup]);

  function decide(allow: boolean) {
    if (!permission?.provider || !permission.requestId || resolving || incomplete) return;
    const items = lookupItems(draft, permission.requestId);
    if (allow) void lookup(items, { requestId: permission.requestId, provider: permission.provider });
    else setDraft(current => markLookup(current, items, "declined"));
  }
  function retryLookup() {
    setDraft(current => ({ ...current, rows: current.rows.map(row =>
      row.lookup?.status === "unavailable" ? { ...row, lookup: undefined } : row) }));
  }
  async function rejectMatch(row: MealLine) {
    try {
      await reportMatch(row);
      setHistory([]);
      setDraft(current => ({ ...current, kcal: undefined, rows: current.rows.map(item =>
        item.food?.id === row.food.id ? { ...item, food: undefined, accepted: false, lookup: { status: "declined" } } : item) }));
      setChange("Match removed");
      back();
    } catch {
      setError("Couldn’t report this match. Reconnect and try again.");
    }
  }
  function open(panel: Panel) {
    setError("");
    setPath(current => [...current, panel]);
  }
  function back() {
    setError("");
    input.setNotice("");
    if (inReview) setEdit("");
    if (path.length === 1) close();
    else setPath(path.slice(0, -1));
  }
  function review(next: MealDraft, recipe?: Recipe) {
    setDraft(next);
    setName(undefined);
    setTemplate(recipe);
    setServings("1");
    setHistory([]);
    setChange("");
    setEdit("");
    setKeep(!recipe && next.rows.length > 1);
    setLine(undefined);
    setError("");
    setPath([...path.filter(panel => panel === "Describe" || panel === "Recipes" || panel === "Scan"), "Review"]);
  }
  function update(next: MealDraft, note: string) {
    setHistory(prior => [...prior.slice(-19), draft]);
    setChange(note);
    setDraft(next);
    setTemplate(undefined);
    setError("");
  }
  function undo() {
    const prior = history[history.length - 1];
    setDraft({ ...prior, rows: prior.rows.map(row =>
      row.lookup?.status === "pending" ? { ...row, lookup: undefined } : row) });
    setHistory(history.slice(0, -1));
    setChange("");
    setError("");
  }
  function useFood(food: Food) {
    const replacement = replaceLineFood(line, food);
    if (!line) replacement.attached = true;
    if (!path.includes("Review")) {
      if (path.includes("Describe")) {
        const rows = [...draft.rows, replacement];
        setDraft({ rows, title: suggestedName(rows) });
        setKeep(rows.length > 1);
        setPath(path.slice(0, path.indexOf("Describe") + 1));
        setListed(true);
        setAttempted(false);
        setJump(n => n + 1);
      } else review({ title: food.name, rows: [replacement] });
    } else {
      setLine(replacement);
      setPath([...path.slice(0, path.indexOf("Review") + 1), "Ingredient"]);
    }
  }
  function editLine(i: number, panel: "Ingredient" | "Search" | "Manual" | "Label" = i === -1 ? "Search" : "Ingredient") {
    const row = draft.rows[i];
    setIndex(i);
    setLine(row);
    if (panel === "Manual" || panel === "Label") setManualName(row.label);
    open(panel);
  }
  async function scanLabel(replace = false, panel: Panel = "Label") {
    const meal = describing && !listed && description.trim() ? await collect() : draft;
    if (!meal) return;
    if (!replace && meal.rows.length >= 40) {
      setError("Meals can have up to 40 ingredients. Remove one before adding a label.");
      return;
    }
    open(panel);
    if (!replace) {
      setIndex(-1);
      setLine(undefined);
    }
    setManualName(replace ? line?.label ?? "" : "");
  }
  function applyLine(remove = false) {
    if (remove && draft.rows.length === 1) { open("Discard"); return; }
    const rows = draft.rows.slice();
    if (remove) rows.splice(index, 1);
    else if (line) {
      if (reviewIssue(line)) { setError(reviewIssue(line)); return; }
      rows[index === -1 ? rows.length : index] = line;
    }
    update({ ...draft, rows, kcal: undefined }, remove ? "Ingredient removed" : "Ingredient updated");
    setLine(undefined);
    back();
  }
  function weight(index: number, field: "amount" | "pack", amount: string) {
    if (originalWeight.current) {
      const before = originalWeight.current;
      setHistory(prior => [...prior.slice(-19), before]);
      originalWeight.current = undefined;
    }
    const rows = draft.rows.map((row, i) => i === index ? answerLine(row, field, amount) : row);
    setDraft({ ...draft, rows, kcal: undefined });
    setChange("Weight updated");
    setTemplate(undefined);
    setError("");
  }
  function changeDescription(text: string) {
    setDescription(text);
    setError("");
    input.setNotice("");
    if (!listed) return;
    priorDescription.current = draft;
    setListed(false);
    setAttempted(false);
    setDraft({ title: "", rows: [] });
    setEdit("");
    setHistory([]);
    setName(undefined);
    setChange("");
  }
  async function collect() {
    const text = description.trim();
    if (!text) {
      setError("Describe a meal first.");
      notes.current?.focus();
      return;
    }
    notes.current?.blur();
    setError("");
    const result = await input.interpret(text, []);
    if (!result) return;
    try {
      const meal = parseMeal(text, result.ai, priorDescription.current);
      priorDescription.current = undefined;
      setDraft(meal);
      setListed(true);
      setKeep(meal.rows.length > 1);
      setAttempted(false);
      setJump(n => n + 1);
      return meal;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Check the ingredients and try again.");
      notes.current?.focus();
    }
  }
  function answer(i: number, field: QuestionField, value: string) {
    setError("");
    setDraft(current => ({ ...current, kcal: undefined, rows: current.rows.map((row, index) =>
      index === i ? answerLine(row, field, value) : row) }));
  }
  async function applyEdit(value: string) {
    const text = value.trim();
    if (!text || busy) return;
    const field = inReview ? followUp.current : clarification.current;
    field?.blur();
    setError("");
    const result = await input.interpret(text, draft.rows.map(row => row.label));
    if (!result) return;
    try {
      const next = editMeal(draft, text, result.ai);
      const incomplete = next.rows.some(row => questions(row).length);
      if (inReview) {
        update(next, "Change applied");
        if (incomplete) {
          setListed(true);
          setAttempted(false);
          setPath(path.includes("Describe") ? path.slice(0, path.indexOf("Describe") + 1) : ["Describe"]);
          setJump(n => n + 1);
        }
      } else {
        setDraft(next);
        setJump(n => n + 1);
      }
      setEdit("");
      return next;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Check the ingredients and try again.");
      field?.focus({ preventScroll: true });
      if (!inReview && field) scrollToCardPart(field);
    }
  }
  async function logMeal() {
    if (busy) return;
    if (!listed) { await collect(); return; }
    const meal = edit.trim() ? await applyEdit(edit) : draft;
    if (!meal) return;
    if (meal.rows.some(row => questions(row).length)) {
      setAttempted(true);
      setJump(n => n + 1);
      return;
    }
    setJump(0);
    setAttempted(false);
    setEdit("");
    open("Review");
  }
  async function dictate(reply: boolean) {
    const field = reply ? (inReview ? followUp.current : clarification.current) : notes.current;
    if (!field) return;
    setError("");
    const text = await input.dictate(field);
    if (!text) return;
    const combined = [field.value.trim(), text].filter(Boolean).join(", ");
    if (reply) setEdit(combined);
    else changeDescription(combined);
  }
  function focusReview(selector: string) {
    const target = dialog?.querySelector<HTMLElement>(selector);
    if (target) {
      target.focus({ preventScroll: true });
      scrollToCardPart(target.closest("li") ?? target);
    } else if (blocker) editLine(draft.rows.indexOf(blocker));
  }
  function reviewAction() {
    if (edit.trim()) return { label: "Apply change", run: () => void applyEdit(edit) };
    if (ready) return { label: existing ? "Save changes" : "Save", run: confirm, save: true };
    if (!draft.rows.length) return { label: "Add ingredient", run: () => editLine(-1) };
    if (invalid) return { label: invalid.unit === "ml" ? "Fix volume" : "Fix weight",
      run: () => focusReview(".ml-lines [data-blocker] input[data-first]") };
    if (permission) return { label: "Review lookup", run: () => focusReview(".ml-consent") };
    if (checking) return { label: "Checking nutrition…" };
    if (!blocker) return { label: "Fix servings", run: () => focusReview(".ml-servings input") };
    if (needsNutrition(blocker)) return { label: "Add nutrition", run: () => editLine(draft.rows.indexOf(blocker)) };
    return { label: blocker.lookup?.choices ? "Choose product" : "Review estimate",
      run: () => focusReview(".ml-lines [data-blocker] .ml-link") };
  }
  const action = reviewAction();

  function confirm() {
    if (!ready || submitted.current || busy || edit.trim()) return;
    submitted.current = true;
    const recipe = recipeForMeal(draft, crypto.randomUUID(), name ?? "");
    const problem = save(recipe, slot, keep && !needsLabel);
    if (problem) { submitted.current = false; setError(problem); }
    else close();
  }

  const voiceButton = (reply: boolean) => <button type="button" className="ml-mic" onClick={() => dictate(reply)} disabled={busy && !listening}
    aria-label={listening ? "Finish dictation" : reply ? inReview ? "Dictate a change" : "Dictate answers" : "Dictate meal"}>
    {listening ? <Square /> : <Mic />}{!reply && (listening ? "Done" : "Dictate")}
  </button>;
  const alerts = <>{error && <p role="alert" className="nt-error">{error}</p>}
    {status && <p className="nt-muted" role="status">{status}</p>}</>;
  const composer = (reviewing: boolean) => <form className="ml-follow" onPointerDown={keepKeyboard}
    onSubmit={event => { event.preventDefault(); void applyEdit(edit); }}>
    {voiceButton(true)}
    <textarea ref={reviewing ? followUp : clarification} aria-label={reviewing ? "Describe a change" : "Answer questions"}
      rows={1} value={edit} maxLength={1200} readOnly={busy} placeholder={reviewing ? "Say or type a change…" : "Type or dictate details…"}
      enterKeyHint="send" onChange={event => { setEdit(event.target.value); setError(""); }}
      onKeyDown={event => {
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          void applyEdit(edit);
        }
      }} />
    <button type="submit" aria-label="Apply edits" disabled={busy || !edit.trim()}>{edit.trim() ? "Apply" : <ArrowUp />}</button>
  </form>;
  const slotPicker = <label className="ml-slot">{date} · {slot}<ChevronDown />
    <select aria-label="Meal" value={slot} disabled={busy || slots.length === 1}
      onChange={event => setSlot(slots.find(s => s === event.target.value) ?? slot)}>
      {slots.map(s => <option key={s}>{s}</option>)}
    </select>
  </label>;
  const backLabel = previous === "Describe" ? "Description" : previous ?? "Nutrition";

  return <>
    {path.includes("Describe") && <Dialog open onOpenChange={visible => { if (!visible && describing) back(); }}>
      <DialogContent ref={setSheet} className="nt-dialog nt-food-picker ml-dialog" data-theme={theme} data-mode="Describe"
        data-expanded={listed || undefined} data-behind={!describing || undefined} data-listening={listening || undefined}
        onOpenAutoFocus={event => event.preventDefault()}
        onPointerDownOutside={event => {
          // A touch that closes the review can reach this listener after that dialog has unmounted.
          if (event.target !== sheet?.previousElementSibling) event.preventDefault();
        }}>
        <DialogDescription className="sr-only">Describe your meal, then confirm the ingredients and portions.</DialogDescription>
        <div className="ml-grab" aria-hidden="true" />
        <div className="ml-header">{slotPicker}</div>
        <div className="ml-scroll">
          <div className="ml-description">
            <DialogTitle>Describe your meal</DialogTitle>
            <div className="ml-notes">
              <textarea aria-label="Meal description" ref={notes} value={description} readOnly={busy} maxLength={1200}
                onChange={event => changeDescription(event.target.value)} placeholder="What did you eat?" />
              {listening && !listed && <Wave />}
              <div className="ml-modes">{voiceButton(false)}
                {input.support.scanLabel ? <button disabled={busy} onClick={() => scanLabel()}><Camera />Scan label</button> :
                  <button disabled={busy} onClick={() => scanLabel(false, "Manual")}><Pencil />Enter label</button>}
              </div>
            </div>
          </div>
          {!busy && !listed && slots.length === 1 && !description.trim() && <div className="ml-tools">
            <button onClick={() => open("Recipes")}><BookOpen />Recipes</button>
            <button onClick={() => open("Scan")}><Barcode />Scan</button>
          </div>}
          {listed && <div ref={collected} className="ml-collected">
            <IngredientChecks rows={draft.rows} attempted={attempted} disabled={busy} answer={answer} submit={logMeal}
              editText={() => { notes.current?.focus({ preventScroll: true }); scrollToCardPart(notes.current, true); }} />
            {composer(false)}
          </div>}
        </div>
        <div className="ml-footer" onPointerDown={keepKeyboard}>
          {describing && alerts}
          <button className="ca-button" disabled={busy} onClick={logMeal}>Log meal <ArrowRight /></button>
        </div>
      </DialogContent>
    </Dialog>}
    {!describing && <Dialog open onOpenChange={visible => { if (!visible) back(); }}>
    <DialogContent ref={setDialog} className="nt-dialog nt-food-picker ml-dialog" data-theme={theme} data-mode={mode}
      data-listening={listening || undefined} onOpenAutoFocus={event => event.preventDefault()}
      onCloseAutoFocus={event => {
        if (sheet) {
          event.preventDefault();
          sheet.querySelector<HTMLButtonElement>(".ml-footer button")?.focus({ preventScroll: true });
        }
      }}>
      <DialogDescription className="sr-only">Check the food matches and measured quantities before saving.</DialogDescription>
      {mode !== "Builder" && <div className="ml-header">
        {inReview ? <DialogTitle className="ml-kicker"><Sparkles />Meal details</DialogTitle> :
          <button className="ml-link" disabled={busy} onClick={back}><ChevronLeft />{backLabel}</button>}
        {(!inReview || previous !== "Describe") && slotPicker}
      </div>}
      {mode === "Recipes" && <div className="ml-scroll">
        <RecipeList recipes={recipes} onPick={recipe => review(draftFromRecipe(recipe), recipe)}
          build={recipe => { setBuilding(recipe); open("Builder"); }} />
      </div>}
      {mode === "Recipes" && <MealActions open={panel => {
        if (panel === "Recipes") dialog?.querySelector(".ml-scroll")?.scrollTo(0, 0);
        else if (path.includes(panel)) setPath(path.slice(0, path.indexOf(panel) + 1));
        else open(panel);
      }} />}
      {mode === "Builder" && <RecipeBuilder catalog={catalog} existing={building} onBack={back}
        onSave={recipe => {
          const problem = saveRecipe(recipe);
          if (!problem) review(draftFromRecipe(recipe), recipe);
          return problem;
        }} />}
      {mode === "Search" && <>
        <DialogTitle className="ml-heading">Choose ingredient</DialogTitle>
        <FoodSearch catalog={catalog} initialQuery={line?.label} onPick={useFood}
          onManual={title => { setManualName(title); open("Manual"); }} />
      </>}
      {mode === "Manual" && <div className="ml-scroll nt-stack ml-label-entry" onPointerDown={keepKeyboard}>
        <DialogTitle>Enter a label</DialogTitle><ManualFood initialName={manualName} onFood={useFood} />
      </div>}
      {mode === "Label" && <div className="ml-scroll nt-stack ml-label-entry" onPointerDown={keepKeyboard}>
        <DialogTitle>Scan nutrition label</DialogTitle>
        <LabelScanner initialName={manualName} onFood={useFood} />
      </div>}
      {mode === "Scan" && <div className="ml-scroll nt-stack">
        <DialogTitle>Scan a barcode</DialogTitle>
        <BarcodeLookup onFood={useFood} onManual={() => { setManualName(""); open("Manual"); }} />
        {input.support.scanLabel && <button className="ml-link" onClick={() => scanLabel()}><Camera />Scan nutrition label instead</button>}
        <button className="ml-link" onClick={() => { setLine(undefined); open("Search"); }}><Search />Find ingredient</button>
      </div>}
      {inReview && <>
        <div className="ml-scroll">
          <label className="ml-name">
            <span><input aria-label="Meal name (optional)" maxLength={100} value={name ?? draft.title}
              placeholder={draft.title} onFocus={event => event.target.select()} onChange={event => setName(event.target.value)} /><Pencil /></span>
          </label>
          {template && <label className="nt-field ml-servings">Servings today<input aria-label="Servings today" inputMode="decimal" type="number"
            min="0.1" max="50" step="any" value={servings} onChange={event => {
              const value = event.target.value;
              setServings(value);
              if (+value >= .1 && +value <= 50) setDraft(draftFromRecipe(template, +value));
            }} /></label>}
          {permission?.provider && <div className="ml-consent" tabIndex={-1}>
            <h3>Look up with {permission.provider === "openai" ? "OpenAI" : "Google Gemini"}?</h3>
            <p>{[...new Set(draft.rows.filter(row => row.lookup?.requestId === permission.requestId &&
              row.lookup?.status === "needs_permission").map(row => row.label))].join(", ")}</p>
            <p>Only food names, preparation, market and unit are shared. Product searches may use the web. Reusable results can be kept even if you discard this meal.</p>
            <div className="ml-between">
              <button disabled={incomplete || resolving || busy} onClick={() => decide(false)}>No thanks</button>
              <button className="ca-button" disabled={incomplete || resolving || busy} onClick={() => decide(true)}>Allow once</button>
            </div>
          </div>}
          {totals ? <div className="ml-summary" aria-live="polite">
            <button disabled={busy} aria-label={`Edit calories, ${number(totals.calories, 0)} kcal`}
              onClick={() => { setCalories(String(+totals.calories.toFixed(2))); open("Calories"); }}>
              <strong>{number(totals.calories, 0)}</strong><small>{draft.kcal != null && "Edited · "}kcal <Pencil /></small></button>
            {macros.map(key => <div className={`nt-${key}`} key={key}><small>{nutrientInfo[key].label}</small>
              <strong>{totals[key] === undefined ? "—" : `${number(totals[key], 1)} g`}</strong></div>)}
          </div> : (!permission || incomplete) && <p className="nt-notice ml-review-notice" role="status">{checking ?
            `Checking nutrition… ${draft.rows.length - missing.length} of ${draft.rows.length} ready` : !draft.rows.length ? "Add an ingredient to continue." :
            blocker ? <><strong>{blocker.label}:</strong> {reviewIssue(blocker)}</> : "Enter 0.1 to 50 servings."}</p>}
          {retryable && <button className="ml-link" disabled={incomplete || resolving || busy} onClick={retryLookup}>Retry lookup</button>}
          {catalog.error && !ready && <p className="nt-error" role="alert">{catalog.error}{" "}
            <button className="ml-link" onClick={catalog.retry}>Retry catalogue</button></p>}
          <div className="ml-between ml-subhead">
            <span>{change || `${draft.rows.length} ingredient${draft.rows.length !== 1 ? "s" : ""}`}</span>
            {history.length > 0 && <button className="ml-link" disabled={busy} onClick={undo}><Undo2 /> Undo</button>}
            {input.support.scanLabel && draft.rows.every(row => row.food) && <button className="ml-link" disabled={busy || draft.rows.length >= 40}
              onClick={() => scanLabel()}><Camera />Scan label</button>}
            <button className="ml-link" disabled={busy || draft.rows.length >= 40} onClick={() => editLine(-1)}><Plus /> Add</button>
          </div>
          {draft.rows.length > 0 && <ul className="ml-lines" onPointerDown={keepKeyboard}>
            {draft.rows.map((row, i) => {
              const issues = questions(row);
              const unmatched = needsNutrition(row) && !catalog.loading;
              const generic = !incomplete && !pending && !permission && !catalog.loading && !row.lookup?.choices &&
                genericAlternative(row, catalog.foods);
              const unit = row.unit;
              const weightInput = (field: "amount" | "pack") => {
                const problem = issues.find(issue => issue.field === field);
                const basis = field === "pack" ? " pack including bones" : row.pack !== undefined ? " meat only" : "";
                return <label className="ml-weight" data-missing={!!problem || undefined}>
                  <input aria-label={`${row.label}${basis} (${unit})`} aria-invalid={!!problem}
                    aria-describedby={problem ? `issue-${row.id}-${field}` : undefined} data-first={issues[0]?.field === field || undefined}
                    type="number" inputMode="decimal" enterKeyHint="done" min="0.1"
                    max={field === "amount" && row.pack || 5000} step="any" value={row[field]} placeholder="Enter" disabled={busy}
                    onFocus={event => { originalWeight.current = draft; event.target.select(); }}
                    onChange={event => weight(i, field, event.target.value)} />{unit}
                </label>;
              };
              return <li key={row.id} data-blocker={blocker === row || undefined} data-changed={history.length && history[history.length - 1].rows[i] !== row || undefined}>
                <div className="ml-between">
                  <button className="ml-identity" disabled={busy} onClick={() => editLine(i)} aria-label={`Edit ${row.label}`}>
                    <IngredientIcon item={row} /><span><strong>{row.label}</strong>
                      <small className={unmatched ? "ml-missing" : undefined}>{!row.food && catalog.loading ? "Checking nutrition…" : matchLabel(row)}</small>
                      {row.pack !== undefined && <small>Meat only</small>}</span>
                  </button>
                  {weightInput("amount")}
                </div>
                {row.pack !== undefined && <div className="ml-between ml-pack-weight">
                  <span>Pack including bones</span>{weightInput("pack")}
                </div>}
                {issues.map(issue => <p key={issue.field} id={`issue-${row.id}-${issue.field}`}>{issue.message}</p>)}
                {unmatched && <div className="ml-match-actions" role="group" aria-label={`Nutrition for ${row.label}`}>
                  <button className="ml-link" disabled={busy} onClick={() => editLine(i, "Search")}>Find match</button>
                  {input.support.scanLabel && <button className="ml-link" disabled={busy} onClick={() => editLine(i, "Label")}>Scan label</button>}
                  <button className="ml-link" disabled={busy} onClick={() => editLine(i, "Manual")}>Enter label</button>
                </div>}
                {row.food && <IngredientNutrition food={row.food} amount={issues.length ? undefined : Number(row.amount)} />}
                {row.food?.discovery?.method === "estimate" && !row.accepted &&
                  <button className="ml-link" disabled={!!issues.length || busy} onClick={() =>
                    update({ ...draft, rows: draft.rows.map(r => r === row ? { ...r, accepted: true } : r) }, "Estimate accepted")}>
                    <Check />Use this estimate</button>}
                {row.lookup?.choices?.map(food => <button key={food.id} className="ml-link" disabled={busy}
                  onClick={() => update({ ...draft, kcal: undefined, rows: draft.rows.map(r => r === row ?
                    replaceLineFood(r, food) : r) }, "Product selected")}>
                  {food.name} · {number(food.nutrients.calories, 0)} kcal / 100 {food.unit}</button>)}
                {generic && <button className="ml-link" disabled={busy} onClick={() =>
                  update({ ...draft, kcal: undefined, rows: draft.rows.map(r => r === row ? replaceLineFood(r, generic) : r) }, "Generic match")}>
                  Use generic {generic.name} · {number(generic.nutrients.calories, 0)} kcal / 100 g</button>}
              </li>;
            })}
          </ul>}
          {draft.videoId && <RecipeVideo videoId={draft.videoId} />}
          {!!history.length && !draft.kcal && history[history.length - 1].kcal != null &&
            <p className="nt-muted">Calories recalculated from your ingredients.</p>}
        </div>
        {!permission && (needsLabel ? <button className="ml-keep" onClick={() => editLine(draft.rows.indexOf(needsLabel))} disabled={busy}>
          <BookOpen />Enter a label for {needsLabel.label} to save a recipe</button> :
          <button className="ml-keep" role="switch" aria-checked={keep} disabled={busy}
            onClick={() => setKeep(!keep)}><BookOpen />{previous === "Recipes" || existing ? "Save as a new recipe" : "Save to Recipes"}<i /></button>)}
        <div className="ml-footer" onPointerDown={keepKeyboard}>
          {alerts}
          {!permission && composer(true)}
          <div className="ml-between ml-confirm">
            <button disabled={busy} onClick={() => open("Discard")}>Discard</button>
            <button key={action.label} className="ca-button ml-save" disabled={busy || !action.run} onClick={action.run}>
              {action.label} {action.save ? <Check /> : action.run && <ArrowRight />}</button>
          </div>
        </div>
      </>}
      {mode === "Discard" && <div className="ml-scroll nt-stack">
        <DialogTitle>Discard this meal?</DialogTitle>
        <p>Your diary and saved recipes won’t change.</p>
        <button className="ca-button" onClick={close}>Discard meal</button>
        <button className="ml-link" onClick={back}>Keep editing</button>
      </div>}
      {mode === "Ingredient" && line && <div className="ml-scroll nt-stack">
        <DialogTitle>{needsNutrition(line) ? "Add nutrition" : "Edit ingredient"}</DialogTitle><h3>{line.label}</h3>
        {needsNutrition(line) && <p className="nt-notice">Find the product or use its nutrition label. You only need the calories per 100 {line.unit} to continue.</p>}
        {line.food && line.food.name !== line.label && <p>{line.food.name}</p>}
        {line.pack !== undefined && <label className="nt-field">Pack including bones (g)<input type="number" inputMode="decimal"
          value={line.pack} onChange={event => setLine({ ...line, pack: event.target.value })} /></label>}
        <label className="nt-field">{line.pack !== undefined ? "Meat without bone" : "Weight"} ({line.unit})
          <input type="number" min="0.1" max="5000" step="any" inputMode="decimal" value={line.amount}
            onChange={event => setLine({ ...line, amount: event.target.value, note: undefined })} /></label>
        {line.note && <p className="nt-notice">{line.note}</p>}
        {line.food && <IngredientNutrition food={line.food} amount={questions(line).length ? undefined : Number(line.amount)} detailed />}
        {alerts}
        {line.food && <button className="ca-button" onClick={() => applyLine()}>Apply changes</button>}
        {line.food?.discovery && line.phrase && <button className="ml-link" onClick={() => rejectMatch(line)}>Not my product</button>}
        {line.food && <><CatalogDetails food={line.food} />
          {line.food.source === "barcode" && <a className="nt-muted" href={`https://world.openfoodfacts.org/product/${line.food.sourceId}`}
            target="_blank" rel="noreferrer">Open Food Facts package label</a>}</>}
        <button className="ca-button ca-button-secondary" onClick={() => open("Search")}>{line.food ? "Choose another match" : "Find match"}</button>
        {input.support.scanLabel && <button className="ml-link" onClick={() => scanLabel(true)}><Camera />{line.food ? "Scan label instead" : "Scan label"}</button>}
        <button className="ml-link" onClick={() => { setManualName(line.label); open("Manual"); }}>{line.food ? "Enter label instead" : "Enter label"}</button>
        {index >= 0 && <button className="ml-link" onClick={() => applyLine(true)}>Remove ingredient</button>}
      </div>}
      {mode === "Calories" && <div className="ml-scroll nt-stack">
        <DialogTitle>Meal calories</DialogTitle>
        <p className="nt-muted">Macros stay as calculated. Changing ingredients will recalculate the calories.</p>
        <label className="nt-field">Total kcal<input type="number" inputMode="decimal" min="0" step="any"
          value={calories} onFocus={e => e.target.select()} onChange={e => setCalories(e.target.value)} /></label>
        <button className="ca-button" disabled={!calories || +calories < 0 || +calories > 100000}
          onClick={() => { update({ ...draft, kcal: Number(calories) }, "Calories edited"); back(); }}>Apply calories</button>
        <button className="ml-link" onClick={() => { update({ ...draft, kcal: undefined }, "Calculated calories"); back(); }}>Use calculated calories</button>
      </div>}
    </DialogContent>
  </Dialog>}
  </>;
}
