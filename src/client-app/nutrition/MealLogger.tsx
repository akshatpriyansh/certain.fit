import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { ArrowRight, ArrowUp, ArrowUpRight, AudioLines, Barcode, BookOpen, Camera, Check, CheckCircle2, ChevronDown, ChevronLeft, CircleHelp, Leaf, LoaderCircle, Mic, Minus, Pencil, Plus, Search, Sparkles, Square, Undo2, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { planningPrefix } from "../../../lib/meal-guard.js";
import { lunaCategory } from "../../../lib/luna-nutrition.js";
import { amountFromServing } from "../../../lib/food-package.js";
import { coachingOfferAction, foodResolutionBridge, observe, pilotFoodBridge, pilotLunaDiagnostics, setDiarySheetVisible, type MealFlow, type MealMethod } from "../app-host";
import BarcodeLookup from "./BarcodeLookup";
import LabelScanner from "./LabelScanner";
import { CatalogDetails, FoodSearch, ManualFood, RecipeBuilder, RecipeIcon, RecipeVideo, type Catalog } from "./FoodPicker";
import { ApproximateTag, IngredientNutrition } from "./IngredientNutrition";
import { answerLine, choices, clarifiedMeal, mealChoices, chooseMarketPack, draftFromRecipe, genericAlternative, mealPortion, missingPackWeight, packChoiceCount, previewMeal, questions, replaceLineFood, resolveMeal, weighDrink,
  reviewIssue, suggestedName, PortionTargetQuestion, type MealDraft, type MealEntry, type MealLine, type QuestionField } from "./meal-input";
import { screenMeal, type Screen } from "./meal-preflight";
import { createFoodGuide, createFoodPilot, isGenericEstimate, needsAcceptance, portionInput } from "./food-clarifications";
import { processedCheese, processedCheeseIdentity } from "./food-products";
import foodChoices from "./food-choices.in.json";
import { mealCardTheme } from "./meal-card";
import { catalogLabels, macros, mealLabelCategory, nutrientInfo, nutrientLabel, number, portionLabel, recipeNutrients, type Diary, type Food, type MealSlot, type Recipe } from "./model";
import { packageIdentity, packPortionLabel, resolvePortions } from "./pack-portions";
import { portionBases } from "./portion-references";
import { barcodePhotos, productThumbnail } from "./product-thumbnail";
import { useMealInput, type MealAccess } from "./use-meal-input";
import { lookupItems, markLookup, mergeResolution, reportMatch, resolveMisses, type Consent, type LookupItem } from "./food-resolution";
import "./meal-logger.css";

const pilot = import.meta.env.MODE === "food-pilot" ? createFoodPilot(foodChoices) : undefined;
const guide = pilot ?? createFoodGuide(foodChoices);

export type LoggerMode = "Describe" | "Recipes" | "Scan";
type Panel = LoggerMode | "Review" | "Search" | "Manual" | "Ingredient" | "Calories" | "Builder" | "Label" | "Discard";
type Props = {
  access: MealAccess;
  catalog: Catalog;
  recipes: Recipe[];
  days: Diary["days"];
  initialMode: LoggerMode;
  initialSlot: MealSlot;
  slots: MealSlot[];
  date: string;
  existing?: Recipe;
  flow: MealFlow;
  close: () => void;
  save: (entry: MealEntry, keep: boolean, stayInReview: boolean, flow: MealFlow) => string | null;
  saveRecipe: (recipe: Recipe) => string | null;
};

export function MealActions({ open, hidden, coachingOffer, opening }: {
  open: (mode: LoggerMode) => void; hidden?: boolean; coachingOffer?: boolean; opening?: boolean;
}) {
  const dock = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = dock.current;
    const page = element?.closest<HTMLElement>(".nt-page");
    if (!coachingOffer || !element || !page) return;
    const resize = () => page.style.setProperty("--ml-dock-height", `${element.offsetHeight}px`);
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    return () => {
      observer.disconnect();
      page.style.removeProperty("--ml-dock-height");
    };
  }, [coachingOffer]);
  return <nav ref={dock} className="ml-actions" aria-label="Meal actions" hidden={hidden}>
    {coachingOffer && <div className="ml-coaching">
      <button type="button" onClick={() => coachingOfferAction("explore")}>
        <span className="ca-brand" aria-label="Certain Health">
          <span className="ca-brand-script">Certain</span><span className="ca-brand-sub">HEALTH</span>
        </span>
        <span>Lose fat without giving up your favourite foods.
          <strong>Explore coaching <ArrowRight aria-hidden="true" /></strong>
        </span>
      </button>
      <button type="button" aria-label="Hide coaching for today" onClick={() => coachingOfferAction("hide")}>
        <X aria-hidden="true" />
      </button>
    </div>}
    <button type="button" onClick={() => open("Describe")} aria-busy={opening} disabled={opening}>
      {opening ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" /> : <AudioLines />}Log meal
    </button>
    <button type="button" aria-label="Recipes" title="Recipes" onClick={() => open("Recipes")}><BookOpen /><span>Recipes</span></button>
    <button type="button" aria-label="Scan" title="Scan" onClick={() => open("Scan")}><Barcode /><span>Scan</span></button>
  </nav>;
}

function IngredientIcon({ item, onPhotoError }: { item: MealLine; onPhotoError?: () => void }) {
  const { food, imageUrl } = item;
  const [photo, setPhoto] = useState<{ food: Food; imageUrl?: string; url: string; alternate?: string; loaded: boolean }>();
  useEffect(() => {
    if (!food) return;
    let current = true;
    const pictures = food.source === "barcode" && food.sourceId ? barcodePhotos(food.sourceId) :
      productThumbnail(food, imageUrl).then(url => url && { url });
    void pictures.then(result => {
      if (current && result) setPhoto({ food, imageUrl, ...result, loaded: false });
    });
    return () => { current = false; };
  }, [food, imageUrl]);
  const thumbnail = photo?.food === food && photo?.imageUrl === imageUrl ? photo : undefined;
  const nextPhoto = useCallback(() => {
    if (!thumbnail) return;
    setPhoto(value => value !== thumbnail ? value : thumbnail.alternate ?
      { ...thumbnail, url: thumbnail.alternate, alternate: undefined } : undefined);
  }, [thumbnail]);
  useEffect(() => {
    if (thumbnail?.food.source !== "barcode" || thumbnail.loaded) return;
    const timeout = window.setTimeout(nextPhoto, 4500);
    return () => window.clearTimeout(timeout);
  }, [thumbnail, nextPhoto]);
  const name = food?.name ?? item.label;
  const plate = [/\b(goat|mutton|lamb|meat|chicken)\b/i, /\b(curd|dahi|yogh?urt)\b/i, /\boil\b/i, /\bonion\b/i, /\btomato\b/i]
    .findIndex(pattern => pattern.test(name));
  const linked = onPhotoError && thumbnail && (food.source !== "barcode" || thumbnail.loaded);
  function failed() {
    nextPhoto();
    if (!thumbnail?.alternate) onPhotoError?.();
  }
  return <span className="ml-glyph" aria-hidden={linked ? undefined : true} data-pack={thumbnail?.loaded || undefined}>
    {!thumbnail?.loaded && (/\b(rice|chawal)\b|चावल/i.test(name) ? <i className="ml-rice" /> :
      plate === -1 ? <Leaf /> : <i style={{ backgroundPositionX: `${plate * 25}%` }} />)}
    {thumbnail && <img key={thumbnail.url} src={thumbnail.url} alt="" referrerPolicy="no-referrer" decoding="async"
      onLoad={event => {
        const { naturalWidth, naturalHeight } = event.currentTarget;
        if (naturalWidth >= 32 && naturalHeight >= 32) setPhoto(value => value === thumbnail ? { ...value, loaded: true } : value);
        else failed();
      }}
      onError={failed} />}
    {linked && <a className="ml-photo-link" href={thumbnail.url} target="_blank" rel="noopener noreferrer"
      aria-label={`View pack photo for ${name}`}><span>Photo <ArrowUpRight aria-hidden="true" /></span></a>}
  </span>;
}

function needsNutrition(row: MealLine) {
  return row.previewCalories === undefined && !row.food && !row.lookup?.choices && row.lookup?.status !== "pending" && row.lookup?.status !== "needs_permission";
}

function CaloriePreview({ row }: { row: MealLine }) {
  return <li className="ml-between ml-calorie-preview">
    <IngredientIcon item={row} />
    <div className="ml-check-name"><strong>{row.label}</strong><small>View only · Not saved</small></div>
    <strong>{number(row.previewCalories, 2)} kcal</strong>
  </li>;
}

function matchLabel(item: MealLine) {
  const food = item.food;
  if (item.lookup?.status === "pending") return "Checking nutrition…";
  if (item.lookup?.status === "needs_permission") return "Waiting for permission";
  if (item.lookup?.status === "unavailable") return "Nutrition lookup unavailable";
  if (item.lookup?.status === "choice") return "Choose a product";
  if (!food && item.lookup?.status === "not_found") return "No verified match";
  if (!food && processedCheeseIdentity(item.label)?.brand) return "No exact brand match";
  if (!food && item.clarification) return "Choose a match or label";
  if (!food) return "Nutrition missing";
  if (food.category === mealLabelCategory) return `Your label · ${number(food.nutrients.calories, 2)} kcal / 100 ${food.unit}`;
  if (food.source === "usda" && food.id === processedCheese.id) return "Generic reference";
  if (isGenericEstimate(food)) return "USDA";
  if (food.discovery) {
    if (food.category === lunaCategory) return `Luna · ${food.discovery.preparation}`;
    const source = item.lookup?.status === "cached" ? "On this phone" : food.discovery.preparation;
    return food.discovery.method === "estimate" ? source : `Web source · ${source}`;
  }
  if (item.lookup?.status === "matched") return `Certain · ${food.name}`;
  const info = food.catalog;
  return !info ? food.source === "barcode" ? "Scanned product" : "My food" :
    info.method !== "reference" ? catalogLabels[info.method] :
    item.label.toLowerCase() === food.name.toLowerCase() ? info.preparation : `Using ${food.name}`;
}

function LoggingGuide({ planner }: { planner: boolean }) {
  return <details className="ml-guide">
    <summary><CircleHelp />How to log a meal<ChevronDown /></summary>
    {planner && <p><b>Figure out Calories</b> uses one AI credit for a new meal. Corrections to that meal are included.</p>}
    <p><b>Weigh before cooking</b> when you can. Write “60 g raw white rice”. If you weighed it on the plate, write “150 g cooked white rice” instead.</p>
    <p><b>Name packaged foods.</b> Try “1 slice of Amul processed cheese” or “50 g multigrain bread by Moreish”. Pick the pack if asked. We’ll fill in its printed weight when available.</p>
    <p><b>Separate foods with commas.</b> Include oil, ghee and sauces, each with its own amount.</p>
    <p><b>Only know calories?</b> “Ghee 100 kcal” counts in the preview without a weight. It isn’t saved.</p>
  </details>;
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

function FoodQuestions({ row, first, disabled, answer, other, usual }: {
  row: MealLine; first?: QuestionField; disabled: boolean; answer: (field: QuestionField, value: string) => void;
  other: () => void; usual?: Record<string, string>;
}) {
  const { family, answers } = row.clarification;
  return <>
    {family.localReference && <p className="nt-muted">{family.name} · Add any oil or ghee separately.</p>}
    {family.questions.map(q => {
      const field: QuestionField = `choice:${q.field}`;
      if (!row.ask?.includes(field) && answers[q.field]) return null;
      return <fieldset key={field} disabled={disabled}>
        <legend className={answers[q.field] ? "" : "ml-missing"}>{q.prompt}</legend>
        <div>{q.options.map(option => {
          const selected = answers[q.field] === option.id;
          return <button key={option.id} data-first={first === field || undefined} aria-pressed={selected}
            onClick={() => answer(field, option.id)}>
            {selected && <Check />}<span>{option.label}
              {usual?.[q.field] === option.id && <small className="ml-usual">Last used</small>}</span>
          </button>;
        })}
        {q.options.length === 3 && <button onClick={other}>Other</button>}</div>
      </fieldset>;
    })}
  </>;
}

function PackChoices({ row, disabled, choose, weigh, startWeight }: {
  row: MealLine; disabled: boolean; choose: (row: MealLine) => void; weigh: (grams: string) => void; startWeight?: () => void;
}) {
  if (!row.market) return null;
  const { options, selected, gramsPer100ml, weighedGrams } = row.market;
  const current = selected && options[selected.index];
  function select(index: number, count?: number) {
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    choose(chooseMarketPack(row, index, count));
  }
  return <fieldset className="ml-market" disabled={disabled}>
    <legend className="sr-only">Pack sizes for {row.label}</legend>
    <div className="ml-market-options">
      {options.map(({ format, size, unit }, index) =>
        <button key={`${format}-${size}`} type="button" aria-pressed={selected?.index === index}
          disabled={!amountFromServing(packChoiceCount(row, index), size)} onClick={() => select(index)}>
          <span>{format}</span><strong>{number(size, 3)} {unit}</strong>
        </button>)}
    </div>
    {(current || gramsPer100ml) && <div className="ml-market-adjust">
      {current && <div className="ml-pack-count" role="group" aria-label={`Pack count for ${row.label}`}>
        <button type="button" disabled={selected.count <= 1} aria-label={`Remove one ${current.format}`}
          onClick={() => select(selected.index, selected.count - 1)}><Minus /></button>
        <output>{portionLabel(selected.count, current.format)}</output>
        <button type="button" disabled={!amountFromServing(selected.count + 1, current.size)} aria-label={`Add one ${current.format}`}
          onClick={() => select(selected.index, selected.count + 1)}><Plus /></button>
      </div>}
      {gramsPer100ml && <label className="ml-weighed">Or weigh
        <span className="ml-weight"><input type="number" aria-label={`Weight of ${row.label} (g)`}
          min="0.1" max="5000" step="any" inputMode="decimal" enterKeyHint="done" placeholder="Enter"
          value={weighedGrams ?? ""} onFocus={event => { startWeight?.(); event.target.select(); }}
          onChange={event => weigh(event.target.value)} />g</span>
      </label>}
    </div>}
    {weighedGrams && <small>≈ {number(+row.amount, 3)} ml · {number(gramsPer100ml, 3)} g per 100 ml</small>}
  </fieldset>;
}

function PortionQuestion({ row, disabled, answer }: {
  row: MealLine; disabled: boolean; answer: (field: QuestionField, value: string) => void;
}) {
  const [customCount, setCustomCount] = useState(false);
  const quantityInput = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (customCount) quantityInput.current?.focus();
  }, [customCount]);
  const input = portionInput(row);
  if (!input || row.unit !== "g" || !row.ask?.includes("amount") || row.fromPack || row.standardEgg ||
      (row.amount && !input.serving?.gramsEach && input.unit !== "g")) return null;
  const { unit, name, amounts, serving } = input;
  const bases = portionBases(row);
  return <>
    {!serving?.fromText && !customCount && <fieldset disabled={disabled}>
      <legend>{name === "egg" ? "How many eggs?" : name === "slice" ? "How many slices?" :
        name === "piece" ? "How many pieces?" : "How much?"}</legend>
      <div>{amounts.map(quantity => {
        const byGram = unit === "g";
        const selected = byGram ? Number(row.amount) === quantity : serving?.quantity === quantity;
        return <button key={quantity} aria-pressed={selected}
          onClick={() => answer(byGram ? "amount" : "portion", String(quantity))}>
          {selected && <Check />}{portionLabel(quantity, name)}
        </button>;
      })}
      <button aria-label={unit === "g" ? "Enter another amount in grams" : `Enter another ${name} count`} onClick={event => {
        if (unit === "g") event.currentTarget.closest("li")?.querySelector<HTMLInputElement>(".ml-weight input")?.focus();
        else setCustomCount(true);
      }}>Other</button></div>
    </fieldset>}
    {(serving || customCount) && <div className="ml-serving">
      <label className="ml-between">Number of {name === "glass" ? "glasses" : ["tsp", "tbsp"].includes(name) ? name : `${name}s`}
        <span className="ml-weight"><input ref={quantityInput} aria-label={`Number of ${name} portions for ${row.label}`} type="number"
          inputMode="decimal" step="any" min="0.001" max="5000" value={serving?.quantity || ""} placeholder="Count"
          disabled={disabled} onChange={event => answer("quantity", event.target.value)} /></span>
      </label>
      {bases.length > 0 && <fieldset disabled={disabled || !serving?.quantity}>
        <legend>Use a USDA reference per {name}</legend>
        <div>{bases.map(basis => <button key={basis.grams} aria-pressed={row.basis?.grams === basis.grams}
          onClick={() => answer("basis", String(basis.grams))}>
          {basis.size && `${basis.size} · `}{basis.grams} g
        </button>)}</div>
      </fieldset>}
      <label className="ml-between">{bases.length ? "Or enter grams" : "Grams"} per {name}
        <span className="ml-weight"><input aria-label={`Grams per ${name} for ${row.label}`} type="number"
          inputMode="decimal" step="any" min="0.1" max="5000" value={serving?.gramsEach ?? ""} placeholder="Enter"
          disabled={disabled || !serving?.quantity} onChange={event => answer("gramsEach", event.target.value)} />g</span>
      </label>
      <small>{name === "egg" ? "Weigh without shells, or enter the total grams above." :
        name === "slice" ? "Use the weight per slice on the pack, or enter total grams above." :
        "Use a measured weight or enter the total grams above."}</small>
    </div>}
  </>;
}

function reportedAmount(row: MealLine) {
  if (row.previewCalories !== undefined) return `${row.previewCalories} kcal`;
  const input = portionInput(row);
  const portion = input?.serving ?? row.counted;
  const count = portion?.quantity && portionLabel(portion.quantity, input?.name ?? portion.unit);
  if (row.amount && row.manualAmount && !row.gramsEach && !input?.serving?.gramsEach) return `${row.amount} ${row.unit}`;
  return [count, row.amount && `${row.amount} ${row.unit}`].filter(Boolean).join(" · ") || row.reportedPortion || "Add amount";
}

function IngredientChecks({ rows, attempted, disabled, answer, editText, submit, other, usual, label, focus, select }: {
  rows: MealLine[]; attempted: boolean; disabled: boolean;
  focus?: string; select: (id: string) => void;
  answer: (i: number, field: QuestionField, value: string) => void; editText: () => void; submit: () => void;
  other: (i: number) => void; usual?: Map<string, Record<string, string>>;
  label: (i: number) => void;
}) {
  const issues = rows.map(questions);
  const count = issues.flat().length;
  const first = attempted ? issues.findIndex(list => list.length) : -1;
  const guided = rows.length >= 3 && rows.some(row => row.counted || row.household || row.detail);
  const active = rows.find(r => r.id === focus) ?? rows[0];
  const remaining = issues.filter(list => list.length).length;
  return <>
    <div className="ml-between"><h2>Ingredients</h2><button className="ml-link" onClick={editText} disabled={disabled}><Pencil />Edit text</button></div>
    <div className="ml-progress" data-invalid={first >= 0 || undefined} data-ready={!count || undefined} role="status">
      {count ? <CircleHelp /> : <CheckCircle2 />}
      {first >= 0 ? `${rows[first].label}: ${issues[first][0].message}` :
        guided && count ? `${rows.length} foods · ${remaining} to check` :
        count ? `${rows.length} food${rows.length === 1 ? "" : "s"} · ${count} detail${count === 1 ? "" : "s"} to confirm` :
        rows.length === 1 ? "Ingredient ready" : `All ${rows.length} ingredients ready`}
    </div>
    {guided && <div className="ml-overview" role="group" aria-label="Parsed ingredients">
      {rows.map((row, i) => <button key={row.id} type="button" disabled={disabled}
        aria-label={`${row.label} ${reportedAmount(row)}`} aria-pressed={row === active} onClick={() => select(row.id)}>
        <IngredientIcon item={row} /><span>{row.label}</span>
        <strong data-ready={!issues[i].length || undefined}>{reportedAmount(row)}</strong>
        <ChevronDown aria-hidden="true" />
      </button>)}
    </div>}
    <ul className="ml-checks">
      {rows.map((row, i) => {
        if (guided && active !== row) return null;
        if (row.previewCalories !== undefined) return <CaloriePreview key={row.id} row={row} />;
        const missing = (field: QuestionField) => issues[i].find(issue => issue.field === field);
        const unit = row.unit;
        const portion = portionInput(row);
        if (row.confirm) {
          const count = row.confirm.kind === "poultry" ? row.confirm.count : undefined;
          return <li key={row.id} data-invalid={first === i || undefined}>
            <div className="ml-between"><IngredientIcon item={row} /><strong className="ml-check-name">{row.label}</strong></div>
            <fieldset disabled={disabled}>
              <legend>{missing("confirm")?.message}</legend>
              <div>{row.confirm.kind === "dish" ? <>
                <button data-first onClick={() => answer(i, "confirm", "omit")}>Dish name only</button>
                <button onClick={() => answer(i, "confirm", "include")}>Separate food</button>
              </> : count ? <>
                <button data-first onClick={() => answer(i, "confirm", "pieces")}>{count} {count === 1 ? "piece" : "pieces"} of chicken</button>
                <button onClick={() => answer(i, "confirm", "whole")}>{count} whole {count === 1 ? "chicken" : "chickens"}</button>
                <button onClick={() => other(i)}>Something else</button>
              </> : <>
                <button data-first onClick={() => answer(i, "confirm", "include")}>
                  {row.confirm.kind === "included" ? "I ate some" : "Use this food"}</button>
                {row.confirm.kind !== "included" && <button onClick={() => other(i)}>Something else</button>}
                <button onClick={() => answer(i, "confirm", "omit")}>Not included</button>
              </>}</div>
            </fieldset>
          </li>;
        }
        const quick = !!row.reportedPortion && (portion?.name === "egg" || portion?.name === "slice");
        const portionFirst = guided && portion?.name === "egg" && !row.unparsed && !missing("product");
        const portionControl = !row.unparsed && !missing("product") && <PortionQuestion row={row} disabled={disabled}
          answer={(field, value) => answer(i, field, value)} />;
        return <li key={row.id} data-invalid={first === i || undefined} data-quick={quick || undefined}>
          <div className="ml-between"><IngredientIcon item={row} /><div className="ml-check-name"><strong>{row.label}</strong>
            {row.reportedPortion && !row.counted && !portion?.serving && !row.amount &&
              <span className="ml-reported"> · {row.reportedPortion}</span>}
            {row.state && !row.standardEgg && <small>Weighed {row.state} cooking</small>}
            {row.standardEgg && row.basis ? <small>Standard egg · {row.basis.grams} g each</small> :
              (row.counted || portion?.serving) && <small>{row.fromPack && row.food ? packPortionLabel(row.counted, row.food) :
                reportedAmount(row)}</small>}
            {missing("description") && <small className="ml-missing">{missing("description").message}</small>}
            {missing("amount") && <small className="ml-missing">{missing("amount").message}</small>}
          </div>{missing("product") && !row.amount ? null : missing("description") ? <button data-first className="ml-link" onClick={editText}>Edit</button> :
            row.standardEgg && portion?.serving ? <label className="ml-weight ml-egg-count">
              <input aria-label="Number of whole eggs" type="number" inputMode="decimal" min="0.001" step="any"
                enterKeyHint="done" value={portion.serving.quantity || ""} disabled={disabled}
                data-first={issues[i][0]?.field === "amount" || undefined} aria-invalid={!!missing("amount")}
                onFocus={e => e.target.select()} onChange={e => answer(i, "quantity", e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); submit(); } }} />
              {portion.serving.quantity === 1 ? "egg" : "eggs"}
            </label> : <label className="ml-weight" data-missing={!!missing("amount") || undefined}>
              <input aria-label={`${row.label} (${unit})`} type="number" inputMode="decimal" min="0.1" max="5000" step="any"
                enterKeyHint="done" value={row.amount} placeholder={portion ? "Total" : "Enter"} disabled={disabled}
                data-first={issues[i][0]?.field === "amount" || undefined} aria-invalid={!!missing("amount")} onFocus={e => e.target.select()}
                onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); submit(); } }}
                onChange={e => answer(i, "amount", e.target.value)} />{unit}
            </label>}</div>
          {portionFirst && portionControl}
          {row.lookup?.choices ? <fieldset disabled={disabled} className="ml-packs">
            <legend className="ml-missing">{missing("product")?.message}</legend>
            <div>{row.lookup.choices.map(food => <button key={food.id} data-first onClick={() => answer(i, "product", food.id)}>
              <span>{food.name}<small><ApproximateTag food={food} />{row.counted && food.pack ? packPortionLabel(row.counted, food) ?? "Check pack weight" :
                `${number(food.nutrients.calories, 0)} kcal / 100 ${food.unit}`}</small></span><ArrowRight />
            </button>)}</div>
            <button className="ml-link" onClick={() => row.counted ? label(i) : other(i)}>{row.counted ? "Other pack" : "Other"}</button>
          </fieldset> : row.clarification && !row.unparsed && !row.fromPack ? <FoodQuestions row={row} disabled={disabled} first={issues[i][0]?.field}
            answer={(field, value) => answer(i, field, value)} other={() => other(i)} usual={usual?.get(row.clarification.family.id)} /> :
          (["bread", "egg", "cut", "oil", "state"] as const).map(field => {
            if (!missing(field) && !row.ask?.includes(field)) return null;
            const selected = field === "oil" || field === "egg" ? row.label : row[field];
            return <fieldset key={field} disabled={disabled}>
              <legend className={missing(field) ? "ml-missing" : ""}>{choices[field].message}</legend>
              <div>{choices[field].options.map(([value, text]) => <button key={value} data-first={issues[i][0]?.field === field || undefined}
                aria-pressed={value === selected} onClick={() => answer(i, field, value)}>
                {value === selected && <Check />}{text}</button>)}{field === "egg" && <button onClick={() => other(i)}>Other</button>}</div>
            </fieldset>;
          })}
          {row.detail && !row.unparsed && !row.food && <fieldset disabled={disabled}>
            <legend className={missing("detail") ? "ml-missing" : ""}>{missing("detail")?.message ?? "Food type"}</legend>
            <div>{row.detail.options.map(option => <button key={option} data-first={!!missing("detail") || undefined}
              aria-pressed={row.detail.selected === option} onClick={() => answer(i, "detail", option)}>
              {row.detail.selected === option && <Check />}{option}</button>)}
              <button onClick={() => other(i)}>Other</button></div>
          </fieldset>}
          {!portionFirst && portionControl}
          {row.standardEgg && <button type="button" className="ml-link" disabled={disabled}
            onClick={event => {
              const item = event.currentTarget.closest("li");
              answer(i, "amount", row.amount);
              requestAnimationFrame(() => item?.querySelector<HTMLInputElement>(".ml-weight input")?.focus());
            }}>Use my measured weight</button>}
          {row.counted && (packageIdentity(row) || !portion) && !row.amount && !row.food && !row.unparsed && !row.lookup?.choices && !row.clarification &&
            !["pending", "needs_permission"].includes(row.lookup?.status) &&
            <button className="ml-link" disabled={disabled} onClick={() => label(i)}>Use a pack label</button>}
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
                {values.protein !== undefined && ` · ${nutrientLabel(values, "protein", 1)} protein`} per serving</small></span>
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

function useMealMotion(panel: HTMLDivElement | null, mode: Panel) {
  const transition = useRef<(finish: () => void) => void>();
  const returning = useRef(false);
  useLayoutEffect(() => {
    if (!panel) return;
    const overlay = panel.previousElementSibling;
    const centered = mode === "Review" || mode === "Discard";
    const reduce = () => document.documentElement.hasAttribute("data-certain-reduce-motion") ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches || !panel.animate;
    let closing = false;
    let frame = 0;
    let movement: Animation | undefined;
    let shade: Animation | undefined;
    function play(exit: boolean) {
      const duration = centered ? 185 : exit ? 285 : 380;
      const easing = exit ? "cubic-bezier(.42,0,.8,.28)" : "cubic-bezier(.26,.6,.25,1)";
      const fill = exit ? "both" : "backwards";
      // Independent translate preserves viewport/keyboard positioning and the centered review transform.
      const viewport = window.visualViewport;
      const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
      const travel = Math.ceil(bottom - panel.getBoundingClientRect().top) + 24;
      const frames = centered ? [{ opacity: 0, scale: ".96" }, { opacity: 1, scale: "1" }] :
        [{ translate: `0 ${travel}px` }, { translate: "0 0" }];
      movement = panel.animate(exit ? frames.reverse() : frames, { duration, easing, fill });
      shade = overlay?.animate({ opacity: exit ? [1, 0] : [0, 1] }, { duration, easing: "ease", fill });
      return movement;
    }
    if (!returning.current && !reduce()) {
      // The first WebView paint can be expensive. Give the compositor an offscreen frame
      // before advancing either clock, rather than losing that time from the slide.
      panel.setAttribute("data-arriving", "");
      const entrance = play(false);
      entrance.pause();
      shade?.pause();
      entrance.onfinish = () => panel.removeAttribute("data-arriving");
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          if (closing || entrance.playState !== "paused") return;
          entrance.play();
          shade?.play();
        });
      });
    }
    returning.current = false;
    transition.current = finish => {
      if (closing) return;
      closing = true;
      cancelAnimationFrame(frame);
      if (reduce() || movement?.playState === "paused") { finish(); return; }
      panel.setAttribute("data-leaving", "");
      if (movement?.playState === "running") {
        movement.reverse();
        shade?.reverse();
        movement.onfinish = finish;
      } else {
        play(true).onfinish = finish;
      }
    };
    return () => {
      cancelAnimationFrame(frame);
      transition.current = undefined;
      panel.removeAttribute("data-arriving");
      panel.removeAttribute("data-leaving");
      if (movement) movement.onfinish = null;
      movement?.cancel();
      shade?.cancel();
    };
  }, [panel, mode]);
  return (action: () => void, back = false) => {
    const finish = () => {
      returning.current = back;
      action();
    };
    if (transition.current) transition.current(finish);
    else finish();
  };
}

const inputMethods: Partial<Record<Panel, MealMethod>> = {
  Scan: "barcode", Manual: "manual", Search: "search", Label: "label", Recipes: "recipe", Describe: "describe",
};

export default function MealLogger({ access, catalog, recipes, days, initialMode, initialSlot, slots, date, existing, flow, close: dismiss, save, saveRecipe }: Props) {
  const usual = useMemo(() => guide.usualChoices(days), [days]);
  const mealFoods = useMemo(() => pilot ? [...catalog.foods, ...pilot.packages] : catalog.foods, [catalog.foods]);
  const searchCatalog = useMemo(() => pilot ? { ...catalog, foods: [...pilot.references, ...mealFoods] } : catalog, [catalog, mealFoods]);
  const [path, setPath] = useState<Panel[]>([existing ? "Review" : initialMode]);
  const [startLive, setStartLive] = useState(true);
  const mode = path[path.length - 1];
  const [slot, setSlot] = useState(initialSlot);
  const [description, setDescription] = useState("");
  const [ateProposal, setAteProposal] = useState(false);
  const [listed, setListed] = useState(false);
  const priorDescription = useRef<MealDraft>();
  const [attempted, setAttempted] = useState(false);
  const [focusedRow, setFocusedRow] = useState<string>();
  const [sheet, setSheet] = useState<HTMLDivElement | null>(null);
  const collected = useRef<HTMLDivElement>(null);
  const [jump, setJump] = useState(0);
  const [edit, setEditText] = useState("");
  const [details, setDetails] = useState<{ text: string; reply: boolean; prompts: ReturnType<typeof mealChoices>; answers: string[] }>();
  const choicePanel = useRef<HTMLDivElement>(null);
  const [pendingTarget, setPendingTarget] = useState<{ draft: MealDraft; screen: Screen; question: PortionTargetQuestion }>();
  const [name, setName] = useState<string>();
  const [keep, setKeep] = useState(false);
  const [draft, setDraft] = useState<MealDraft>(() => existing ? draftFromRecipe(existing) : { title: "", rows: [] });
  const proposed = draft.lunaIntent === "planned" || !!planningPrefix(description.trim());
  const previewOnly = proposed && !ateProposal;
  const target = pendingTarget?.draft === draft ? pendingTarget : undefined;
  const [history, setHistory] = useState<MealDraft[]>([]);
  const [change, setChange] = useState("");
  const [template, setTemplate] = useState<Recipe>();
  const [servings, setServings] = useState("1");
  const [building, setBuilding] = useState<Recipe>();
  const [index, setIndex] = useState(-1);
  const [line, setLine] = useState<MealLine>();
  const portion = line && mealPortion(line);
  const [manualName, setManualName] = useState("");
  const [calories, setCalories] = useState("");
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<HTMLDivElement | null>(null);
  const [library, setLibrary] = useState<HTMLDivElement | null>(null);
  const notes = useRef<HTMLTextAreaElement>(null);
  const followUp = useRef<HTMLTextAreaElement>(null);
  const clarification = useRef<HTMLTextAreaElement>(null);
  const originalWeight = useRef<MealDraft>();
  const submitted = useRef(false);
  const [source, setSource] = useState(flow.method);
  const method = draft.lunaIntent ? "luna" : template ? "recipe" : source;
  const reviewed = useRef(false);
  const closed = useRef(false);
  const [saved, setSaved] = useState(false);
  const lookupBusy = useRef(false);
  const canDispatch = useRef(false);
  const [resolving, setResolving] = useState(false);
  const [checkingMeal, setCheckingMeal] = useState(false);
  const inReview = mode === "Review";
  const asking = details && (details.reply ? inReview : mode === "Describe") ? details : undefined;
  useEffect(() => {
    if (!inReview || reviewed.current) return;
    reviewed.current = true;
    observe("meal_reviewed", { ...flow, method, outcome: previewOnly ? "preview" : "ready" });
  }, [flow, inReview, method, previewOnly]);
  const describing = mode === "Describe";
  const recipesOpen = mode === "Recipes";
  const leave = useMealMotion(describing ? sheet : recipesOpen ? library : dialog, mode);
  function close() {
    if (closed.current) return;
    closed.current = true;
    if (!submitted.current) observe(mode === "Discard" ? "meal_discarded" : "meal_exited", { ...flow, method });
    leave(dismiss);
  }
  const composing = describing && !listed;
  const preparing = describing && listed && checkingMeal;
  const matchingPacks = describing && listed && !preparing && draft.rows.some(row => !!row.counted && !row.food);
  const input = useMealInput(composing ? description.trim() : describing || inReview ? edit.trim() : "",
    composing ? undefined : draft.rows, flow, access);
  const { mealId } = input;
  const { credits, checking: checkingCredits } = access;
  const offerLuna = composing && !mealId && (checkingCredits || (credits && (credits.remaining > 0 || input.retryFirst)));
  const entryHint = credits?.remaining === 0 && !mealId && !input.retryFirst ?
    "Log without AI, use a saved recipe or enter a label. Your AI meal credits renew tomorrow." :
    !credits && !checkingCredits && !access.issue ? "Write what you ate. Include weights, preparation and brands if you know them. We’ll ask for missing details." : "";
  const showDiagnostics = (offerLuna || mealId) && pilotLunaDiagnostics();
  const theme = mealCardTheme(document.documentElement.style.getPropertyValue("--certain-ios-accent"));
  const listening = input.state === "listening";
  const busy = input.busy || saved;
  const missing = draft.rows.filter(reviewIssue);
  const invalid = missing.find(row => questions(row).length);
  const blocker = invalid ?? missing.find(row => row.lookup?.status !== "pending") ?? missing[0];
  const needsLabel = draft.rows.find(row => row.food?.catalog?.excludeFromRecipes);
  const hasPortions = !invalid && draft.rows.length > 0 && (!template || (Number(servings) >= .1 && Number(servings) <= 50));
  const ready = hasPortions && !missing.length;
  const hasPreviewCalories = draft.rows.some(row => row.previewCalories !== undefined);
  const canPreview = inReview && hasPortions && missing.every(needsAcceptance);
  const preview = useMemo(() => canPreview ? previewMeal(draft, ready ? { name: name ?? "", slot } : undefined) : undefined,
    [canPreview, draft, ready, name, slot]);
  const totals = preview?.totals;
  const incomplete = !!invalid;
  const permission = draft.rows.find(row => row.lookup?.status === "needs_permission")?.lookup;
  const pending = draft.rows.some(row => row.lookup?.status === "pending");
  const checking = !incomplete && !permission && blocker && !blocker.food &&
    (blocker.lookup?.status === "pending" || (!blocker.lookup && catalog.loading));
  const setupNeeded = foodResolutionBridge() === pilotFoodBridge &&
    draft.rows.some(row => row.lookup?.status === "not_found" && !row.lookup.provider);
  const retryable = setupNeeded || draft.rows.some(row => row.lookup?.status === "unavailable");
  const unresolved = draft.rows.filter(needsNutrition);
  const waiting = preparing && !permission && (pending || resolving || catalog.loading);
  const stopped = preparing && !incomplete && !permission && !waiting && unresolved.length > 0;
  const previous = path[path.length - 2];
  const status = input.state === "interpreting" ? "Checking your meal…" : listening ? "Listening… Tap Done when you finish." :
    input.state === "transcribing" ? "Transcribing…" : input.notice || (composing && access.issue);
  useMealViewport(sheet);
  useMealViewport(library);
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
    if (!describing || (!permission && !stopped)) return;
    const prompt = collected.current?.querySelector<HTMLElement>(".ml-consent");
    if (prompt) scrollToCardPart(prompt);
  }, [describing, permission, stopped]);

  useLayoutEffect(() => {
    canDispatch.current = (preparing || (inReview && !incomplete)) && !edit.trim() &&
      !draft.localOnly && !catalog.loading && !catalog.error;
    return () => { canDispatch.current = false; };
  }, [inReview, preparing, edit, incomplete, draft.localOnly, catalog.loading, catalog.error]);

  const lookup = useCallback(async (items: LookupItem[], consent?: Consent) => {
    if (lookupBusy.current || !items.length || !foodResolutionBridge()) return;
    lookupBusy.current = true;
    setResolving(true);
    setDraft(current => markLookup(current, items, "pending"));
    try {
      await resolveMisses(items, (requested, receipt, cached) => {
        setDraft(current => mergeResolution(current, requested, receipt, cached));
      }, consent, () => canDispatch.current, mealId);
    } catch {
      setDraft(current => markLookup(current, items, "unavailable"));
    } finally {
      lookupBusy.current = false;
      setResolving(false);
    }
  }, [mealId]);

  useLayoutEffect(() => {
    if (closed.current || draft.lunaIntent) return;
    // While collecting details only an exact, already-local package may supply a weight.
    if (matchingPacks) {
      const next = resolvePortions(draft, catalog.foods, pilot?.packages);
      if (next !== draft) {
        setDraft({ ...next, title: next.title === suggestedName(draft.rows) ? suggestedName(next.rows) : next.title });
      }
      return;
    }
    if ((!inReview && !preparing) || (inReview && incomplete) || edit.trim() || resolving || pending || permission) return;
    if (catalog.loading && draft.rows.some(needsNutrition)) return;
    const next = resolveMeal(draft, mealFoods);
    if (next !== draft) { setDraft(next); return; }
    const items = canDispatch.current && foodResolutionBridge() ? lookupItems(draft, undefined, incomplete) : [];
    if (items.length) { void lookup(items); return; }
    if (preparing && incomplete) {
      setCheckingMeal(false);
      setFocusedRow(draft.rows.find(r => questions(r).length)?.id);
      setAttempted(true);
      setJump(n => n + 1);
    } else if (preparing && !draft.rows.some(needsNutrition)) {
      setCheckingMeal(false);
      setPath(current => current[current.length - 1] === "Describe" ? [...current, "Review"] : current);
    }
  }, [draft, inReview, preparing, matchingPacks, incomplete, edit, pending, permission, resolving,
    catalog.loading, catalog.error, catalog.foods, mealFoods, lookup]);

  function decide(allow: boolean) {
    if (!permission?.provider || !permission.requestId || resolving || !canDispatch.current) return;
    const items = lookupItems(draft, permission.requestId, incomplete);
    if (allow) void lookup(items, { requestId: permission.requestId, provider: permission.provider });
    else setDraft(current => markLookup(current, items, "declined"));
  }
  function retryLookup() {
    setDraft(current => ({ ...current, rows: current.rows.map(row =>
      row.lookup?.status === "unavailable" || (setupNeeded && row.lookup?.status === "not_found" && !row.lookup.provider) ?
        { ...row, lookup: undefined } : row) }));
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
    if (closed.current) return;
    if (inputMethods[panel]) observe("meal_method", { ...flow, method: inputMethods[panel] });
    if (panel === "Scan") setStartLive(true);
    else if (mode === "Scan") setStartLive(false);
    setError("");
    setPath(current => [...current, panel]);
  }
  function back() {
    if (closed.current) return;
    if (saved) { close(); return; }
    if (path.length === 1) { close(); return; }
    leave(() => {
      setError("");
      input.setNotice("");
      if (inReview) setEdit("");
      if (mode === "Ingredient") setLine(undefined);
      setPath(path.slice(0, -1));
    }, true);
  }
  function review(next: MealDraft, recipe?: Recipe) {
    if (closed.current) return;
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
    setPath([...path.filter(panel => panel === "Describe" || panel === "Recipes"), "Review"]);
  }
  function update(next: MealDraft, note: string) {
    observe("meal_corrected", { ...flow, method, action: "edit" });
    setHistory(prior => [...prior.slice(-19), draft]);
    setChange(note);
    setDraft(next);
    setTemplate(undefined);
    setError("");
  }
  function undo() {
    observe("meal_corrected", { ...flow, method, action: "undo" });
    const prior = history[history.length - 1];
    setDraft({ ...prior, rows: prior.rows.map(row =>
      row.lookup?.status === "pending" ? { ...row, lookup: undefined } : row) });
    setHistory(history.slice(0, -1));
    setChange("");
    setError("");
  }
  function useFood(food: Food) {
    if (closed.current) return;
    const selected = inputMethods[mode];
    if (selected) {
      if (!draft.rows.length) setSource(selected);
      observe("meal_result", { ...flow, method: selected, outcome: "matched" });
    }
    const replacement = replaceLineFood(line, food);
    if (!line) replacement.attached = true;
    if (!path.includes("Review")) {
      if (mode === "Scan" && !line && !draft.rows.length) {
        review({ title: food.name, rows: [replacement] });
        return;
      }
      if (path.includes("Describe")) {
        const rows = line ? draft.rows.map(row => row.id === line.id ? replacement : row) : [...draft.rows, replacement];
        setDraft({ ...draft, rows, title: suggestedName(rows) });
        setLine(undefined);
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
    if (describing) setCheckingMeal(false);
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
    back();
  }
  function weight(index: number, amount: string, weighed = false) {
    if (originalWeight.current) {
      observe("meal_corrected", { ...flow, method, action: "edit" });
      const before = originalWeight.current;
      setHistory(prior => [...prior.slice(-19), before]);
      originalWeight.current = undefined;
    }
    const rows = draft.rows.map((row, i) => i !== index ? row : weighed ? weighDrink(row, amount) : answerLine(row, "amount", amount));
    setDraft({ ...draft, rows, kcal: undefined });
    setChange("Amount updated");
    setTemplate(undefined);
    setError("");
  }
  function clearFailedPhoto(row: MealLine) {
    if (submitted.current || !row.imageUrl) return;
    setDraft(current => ({ ...current, rows: current.rows.map(item =>
      item.id === row.id && item.imageUrl === row.imageUrl ? { ...item, imageUrl: undefined } : item) }));
  }
  function changeDescription(text: string) {
    setDetails(undefined);
    setDescription(text);
    setAteProposal(false);
    setError("");
    setCheckingMeal(false);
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
  function prepareLuna(text: string, reply: boolean) {
    const current = details?.text === text && details.reply === reply ? details : undefined;
    const prompts = current?.prompts ?? mealChoices(text, guide);
    if (!prompts.length) return text;
    if (!current) {
      setDetails({ text, reply, prompts, answers: [] });
      requestAnimationFrame(() => {
        if (choicePanel.current) scrollToCardPart(choicePanel.current);
      });
      return;
    }
    try {
      return clarifiedMeal(text, prompts, current.answers);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Check the food choices.");
      const missing = choicePanel.current?.querySelector<HTMLElement>("[data-missing]");
      if (missing) scrollToCardPart(missing);
    }
  }
  async function collect(allowLuna = !!mealId) {
    const text = description.trim();
    if (!text) {
      setError("Describe a meal first.");
      notes.current?.focus();
      return;
    }
    notes.current?.blur();
    setError("");
    const request = allowLuna ? prepareLuna(text, false) : text;
    if (!request) return;
    if (!allowLuna) setDetails(undefined);
    const requested = allowLuna ? "luna" : "describe";
    observe("meal_method", { ...flow, method: requested });
    const result = await input.screen(request, mealId ? priorDescription.current : undefined, allowLuna, !!mealId);
    if (!result || closed.current) return;
    if (result.intent === "nutrition") {
      setDetails(undefined);
      observe("meal_result", { ...flow, method: "luna", outcome: "ready" });
      priorDescription.current = undefined;
      setListed(true);
      setAttempted(false);
      review(result.draft);
      return result.draft;
    }
    try {
      const { draft: meal, message } = screenMeal(text, result, priorDescription.current, false, guide);
      if (!meal) {
        observe("meal_result", { ...flow, method: requested, outcome: "no_result" });
        setError(message); notes.current?.focus(); return;
      }
      setSource("describe");
      observe("meal_result", { ...flow, method: "describe", outcome: "ready" });
      priorDescription.current = undefined;
      setDraft(meal);
      setFocusedRow(meal.rows.find(r => questions(r).length)?.id);
      setListed(true);
      setKeep(meal.rows.length > 1);
      setAttempted(false);
      setJump(n => n + 1);
      return meal;
    } catch (reason) {
      observe("meal_result", { ...flow, method: requested, outcome: "invalid" });
      setError(reason instanceof Error ? reason.message : "Check the ingredients and try again.");
      notes.current?.focus();
    }
  }
  function answer(i: number, field: QuestionField, value: string) {
    setError("");
    setCheckingMeal(false);
    const omit = field === "confirm" && value === "omit";
    if (omit && draft.rows.length === 1) {
      changeDescription(description);
      notes.current?.focus();
      return;
    }
    setDraft(current => {
      const rows = current.rows.flatMap((row, index) => {
        if (index === i && omit) return [];
        const next = index === i ? answerLine(row, field, value) : row;
        return next.lookup?.status === "needs_permission" ? { ...next, lookup: undefined } : next;
      });
      const title = omit && current.rows[i].confirm?.kind === "dish" ? current.rows[i].label :
        current.title === suggestedName(current.rows) ? suggestedName(rows) : current.title;
      return { ...current, kcal: undefined, rows, title };
    });
  }
  function setEdit(text: string) {
    setDetails(undefined);
    setPendingTarget(undefined);
    setEditText(text);
  }
  async function applyEdit(value: string, targetId?: string) {
    const text = value.trim();
    if (!text || busy || (target && !targetId)) return;
    const field = inReview ? followUp.current : clarification.current;
    field?.blur();
    setError("");
    const request = mealId && inReview ? prepareLuna(text, true) : text;
    if (!request) return;
    const result = targetId ? target?.screen : await input.screen(request, draft);
    if (!result) return;
    if (result.intent === "nutrition") {
      update(result.draft, "Change applied");
      setEdit("");
      if (!inReview) setJump(n => n + 1);
      return result.draft;
    }
    try {
      const { draft: next, message } = screenMeal(text, result, draft, true, guide, targetId);
      if (!next) { setError(message); field?.focus({ preventScroll: true }); return; }
      const incomplete = next.rows.some(row => questions(row).length);
      if (incomplete) setFocusedRow(next.rows.find(row => questions(row).length)?.id);
      if (inReview) {
        const checked = incomplete || catalog.loading ? next : resolveMeal(next, mealFoods);
        const stillMissing = checked.rows.find(row => questions(row).length);
        update(checked, "Change applied");
        if (stillMissing || checked.rows.some(needsNutrition)) {
          setListed(true);
          setCheckingMeal(!stillMissing);
          setFocusedRow(stillMissing?.id);
          setAttempted(false);
          setPath(path.includes("Describe") ? path.slice(0, path.indexOf("Describe") + 1) : ["Describe"]);
          setJump(n => n + 1);
        }
      } else {
        observe("meal_corrected", { ...flow, method, action: "edit" });
        setDraft(next);
        setJump(n => n + 1);
      }
      setEdit("");
      return next;
    } catch (reason) {
      if (reason instanceof PortionTargetQuestion) {
        setPendingTarget({ draft, screen: result, question: reason });
        return;
      }
      setError(reason instanceof Error ? reason.message : "Check the ingredients and try again.");
      field?.focus({ preventScroll: true });
      if (!inReview && field) scrollToCardPart(field);
    }
  }
  async function logMeal() {
    if (busy) return;
    if (!listed) { await collect(); return; }
    if (resolving || permission || pending) return;
    const meal = edit.trim() ? await applyEdit(edit) : draft;
    if (!meal) return;
    if (meal.lunaIntent) { open("Review"); return; }
    const needed = meal.rows.find(row => questions(row).length &&
      (meal.localOnly || !foodResolutionBridge() || !missingPackWeight(row)));
    if (needed) {
      setFocusedRow(needed.id);
      setAttempted(true);
      setJump(n => n + 1);
      return;
    }
    setJump(0);
    setAttempted(false);
    setEdit("");
    setCheckingMeal(true);
  }
  async function dictate(reply: boolean) {
    const field = reply ? (inReview ? followUp.current : clarification.current) : notes.current;
    if (!field) return;
    setError("");
    if (!listening) observe("meal_method", { ...flow, method: "dictation" });
    const text = await input.dictate(field);
    if (listening || closed.current) return;
    observe("meal_result", { ...flow, method: "dictation", outcome: text ? "ready" : "unavailable" });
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
    if (previewOnly && preview) return { label: "Close preview", run: close };
    if (ready && hasPreviewCalories) return preview?.measured && !existing ?
      { label: "Save measured items", run: confirm, save: true } : { label: "Done", run: close };
    if (ready) return { label: existing ? "Save changes" : "Save", run: confirm, save: true };
    if (!draft.rows.length) return { label: "Add ingredient", run: () => editLine(-1) };
    if (invalid?.market && !invalid.amount) return { label: "Choose portion",
      run: () => focusReview(".ml-lines [data-blocker] .ml-market-options button") };
    if (invalid) return { label: invalid.unit === "ml" ? "Fix volume" : "Fix weight",
      run: () => focusReview(".ml-lines [data-blocker] input[data-first]") };
    if (permission) return { label: "Review lookup", run: () => focusReview(".ml-consent") };
    if (checking) return { label: "Checking nutrition…" };
    if (!blocker) return { label: "Fix servings", run: () => focusReview(".ml-servings input") };
    if (retryable) return { label: "Retry lookup", run: retryLookup };
    if (needsNutrition(blocker)) return { label: "Check ingredient", run: () => editLine(draft.rows.indexOf(blocker)) };
    return { label: blocker.lookup?.choices ? "Choose product" : "Review estimate",
      run: () => focusReview(".ml-lines [data-blocker] .ml-link") };
  }
  const action = reviewAction();

  function confirm() {
    if (previewOnly || !ready || !preview?.entry || (existing && hasPreviewCalories) || submitted.current || busy || edit.trim()) return;
    submitted.current = true;
    const problem = save(preview.entry, keep && !needsLabel && !hasPreviewCalories, !!draft.lunaIntent, { ...flow, method });
    if (problem) { submitted.current = false; setError(problem); }
    else if (draft.lunaIntent) {
      input.finishMeal();
      setSaved(true);
    } else close();
  }

  const voiceButton = (reply: boolean) => <button type="button" className="ml-mic" onClick={() => dictate(reply)} disabled={busy && !listening}
    aria-label={listening ? "Finish dictation" : reply ? inReview ? "Dictate a change" : "Dictate answers" : "Dictate meal"}>
    {listening ? <Square /> : <Mic />}{!reply && (listening ? "Done" : "Dictate")}
  </button>;
  const foodPrompts = asking && <div className="ml-checks" ref={choicePanel}>
    <div className="ml-progress" role="status"><CircleHelp />Confirm food details before estimating</div>
    {asking.prompts.map((q, i) => <fieldset key={`${q.end}:${i}`} disabled={busy} data-missing={!asking.answers[i] || undefined}>
      <legend>{q.phrase} · {q.prompt}</legend>
      <div>{q.options.map(option => <button key={option} type="button" aria-pressed={asking.answers[i] === option}
        onClick={() => {
          const answers = asking.answers.slice();
          answers[i] = option;
          setDetails({ ...asking, answers });
          setError("");
        }}>{asking.answers[i] === option && <Check />}{option}</button>)}
        <button type="button" onClick={() => {
          const field = asking.reply ? followUp.current : notes.current;
          setDetails(undefined);
          setError("Type the specific food or preparation in your description.");
          field?.focus();
        }}>Other</button>
      </div>
    </fieldset>)}
  </div>;
  const alerts = <>{error && <p role="alert" className="nt-error">{error}</p>}
    {status && <p className="nt-muted" role="status">{status}</p>}
    {target && <div className="ml-checks ml-targets">
      <fieldset disabled={busy}>
        <legend aria-live="polite">Which ingredient should be {target.question.portion}?</legend>
        <div>{target.question.rows.map(row =>
          <button key={row.id} onClick={() => void applyEdit(edit, row.id)}>
            <span>{row.label}</span><small>{reportedAmount(row)}</small>
          </button>)}</div>
      </fieldset>
      <button className="ml-link" disabled={busy} onClick={() => { setEdit(""); setError(""); }}>Cancel change</button>
    </div>}</>;
  const composer = (reviewing: boolean) => <form className="ml-follow" onPointerDown={keepKeyboard}
    onSubmit={event => { event.preventDefault(); void applyEdit(edit); }}>
    {voiceButton(true)}
    <textarea ref={reviewing ? followUp : clarification} aria-label={reviewing ? "Describe a change" : "Answer questions"}
      rows={1} value={edit} maxLength={1200} readOnly={busy} placeholder={reviewing ? "Say or type a change…" : "Type or dictate details…"}
      enterKeyHint="send" onChange={event => { setCheckingMeal(false); setEdit(event.target.value); setError(""); }}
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
  const consent = permission?.provider && <div className="ml-consent" tabIndex={-1}>
    <h3>Look up with {permission.provider === "openai" ? "OpenAI" : "Google Gemini"}?</h3>
    <p>{[...new Set(draft.rows.filter(row => row.lookup?.requestId === permission.requestId &&
      row.lookup?.status === "needs_permission").map(row => row.label))].join(", ")}</p>
    <p>Only food names, preparation, market and unit are shared. {permission.provider === "openai" &&
      "OpenAI can search manufacturer and retailer sites and read public pack photos. "}Certain can reuse the nutrition facts. Your meal stays private.</p>
    <div className="ml-between">
      <button disabled={resolving || busy} onClick={() => decide(false)}>No thanks</button>
      <button className="ca-button" disabled={resolving || busy || (incomplete && !preparing) || !!edit.trim()} onClick={() => decide(true)}>Allow once</button>
    </div>
  </div>;
  const lookupProblem = draft.localOnly || !foodResolutionBridge() ? "Automatic lookup isn’t available for this entry." :
    catalog.error ? "The food catalogue couldn’t load." :
    setupNeeded ? "OpenAI needs a development key. In Terminal, open the certain.fit folder and run npm run pilot:openai. Then retry here." :
    retryable ? "Nutrition lookup didn’t finish. Your portions are still here." :
    unresolved.some(row => row.lookup?.status === "declined") ? "Lookup skipped." :
    "We couldn’t verify this food. Check its name, brand or preparation.";
  const proposalChoice = proposed && <div className="ml-checks">
    <fieldset disabled={busy || waiting}>
      <legend>Are you planning this meal or did you eat it?</legend>
      <div>
        <button aria-pressed={!ateProposal} onClick={() => setAteProposal(false)}>Just planning</button>
        <button aria-pressed={ateProposal} onClick={() => setAteProposal(true)}>I ate it</button>
      </div>
    </fieldset>
  </div>;

  return <>
    {path.includes("Describe") && <Dialog open onOpenChange={visible => { if (!visible && describing) back(); }}>
      <DialogContent ref={setSheet} className="nt-dialog nt-food-picker ml-dialog" data-theme={theme} data-mode="Describe"
        data-expanded={listed || (describing && !!asking) || undefined} data-behind={inReview || mode === "Discard" || undefined} data-listening={listening || undefined}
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
            {(credits || checkingCredits) && <p className="ml-credits" role="status" aria-busy={checkingCredits}>
              {credits && <>{mealId ? "This meal is covered · " : ""}{credits.remaining} of {credits.limit} AI meal credits left · Resets at midnight IST</>}
            </p>}
            {(entryHint || showDiagnostics) && <p className="ml-hint" id="ml-entry-hint">
              {entryHint}
              {showDiagnostics && " Pilot diagnostics are on. Your submitted text and Luna’s replies are kept privately on this Mac for 24 hours."}
            </p>}
            <div className="ml-notes">
              <textarea aria-label="Meal description" aria-describedby={entryHint || showDiagnostics ? "ml-entry-hint" : undefined}
                ref={notes} value={description} readOnly={busy} maxLength={1200}
                onChange={event => changeDescription(event.target.value)} placeholder="e.g. 60 g raw white rice, 25 g processed cheese, 5 g ghee" />
              {listening && !listed && <Wave />}
              <div className="ml-modes">{voiceButton(false)}
                {input.support.scanLabel ? <button disabled={busy} onClick={() => scanLabel()}><Camera />Scan label</button> :
                  <button disabled={busy} onClick={() => scanLabel(false, "Manual")}><Pencil />Enter label</button>}
              </div>
            </div>
            {!listed && !listening && !asking && <LoggingGuide planner={!!credits} />}
          </div>
          {describing && foodPrompts}
          {!busy && !listed && !description.trim() && <div className="ml-tools">
            {slots.length === 1 && <button onClick={() => open("Recipes")}><BookOpen />Recipes</button>}
            <button onClick={() => open("Scan")}><Barcode />Scan barcode</button>
          </div>}
          {listed && <div ref={collected} className="ml-collected">
            {describing && proposalChoice}
            <IngredientChecks rows={draft.rows} attempted={attempted} disabled={busy || waiting} answer={answer} submit={logMeal}
              focus={focusedRow} select={id => { setFocusedRow(id); setAttempted(false); }}
              other={i => editLine(i, "Search")} usual={usual} label={i => editLine(i, input.support.scanLabel ? "Label" : "Manual")}
              editText={() => { notes.current?.focus({ preventScroll: true }); scrollToCardPart(notes.current, true); }} />
            {describing && consent}
            {waiting && <p role="status" className="nt-muted">Checking nutrition…</p>}
            {stopped && <div className="ml-consent" role="status">
              <p>{unresolved.map(row => row.label).join(", ")}</p>
              <p>{lookupProblem}</p>
              <div className="ml-match-actions">
                <button className="ml-link" onClick={() => editLine(draft.rows.indexOf(unresolved[0]), "Search")}>Find match</button>
                <button className="ml-link" onClick={() => editLine(draft.rows.indexOf(unresolved[0]), "Manual")}>Enter label</button>
              </div>
            </div>}
            {!waiting && !permission && !target && composer(false)}
          </div>}
        </div>
        <div className="ml-footer" onPointerDown={keepKeyboard}>
          {describing && alerts}
          {target ? null : offerLuna ? <div className="ml-start">
            <button className="ca-button" disabled={busy || !credits} onClick={() => void collect(true)}>
              {input.retryFirst ? "Retry" : "Figure out Calories"} <ArrowRight aria-hidden="true" />
            </button>
            <button className="ml-link" disabled={busy} onClick={() => void collect(false)}>Log without AI</button>
          </div> : !permission && (stopped ?
            <button className="ca-button" disabled={busy} onClick={catalog.error ? catalog.retry : retryable ? retryLookup :
              () => { setCheckingMeal(false); notes.current?.focus(); }}>
              {catalog.error ? "Retry catalogue" : retryable ? "Retry lookup" : "Edit ingredients"} <ArrowRight />
            </button> :
            <button className="ca-button" disabled={busy || waiting || pending} onClick={logMeal}>
              {waiting || pending ? "Checking nutrition…" :
                composing && credits && !mealId ? "Log without AI" : previewOnly ? "Preview meal" :
                  listed && hasPreviewCalories ? "View total" : "Log meal"} <ArrowRight />
            </button>)}
        </div>
      </DialogContent>
    </Dialog>}
    {path.includes("Recipes") && <Dialog open onOpenChange={visible => { if (!visible && recipesOpen) back(); }}>
      <DialogContent ref={setLibrary} className="nt-dialog nt-food-picker ml-dialog" data-theme={theme} data-mode="Recipes"
        data-behind={!recipesOpen && mode !== "Builder" || undefined}
        onOpenAutoFocus={event => event.preventDefault()}
        onPointerDownOutside={event => {
          if (event.target !== library?.previousElementSibling) event.preventDefault();
        }}>
        <DialogDescription className="sr-only">Choose a saved recipe or create a new one.</DialogDescription>
        <div className="ml-header">
          <button className="ml-link" disabled={busy} onClick={back}><ChevronLeft />{backLabel}</button>
          {slotPicker}
        </div>
        <div className="ml-scroll">
          <RecipeList recipes={recipes} onPick={recipe => review(draftFromRecipe(recipe), recipe)}
            build={recipe => { setBuilding(recipe); open("Builder"); }} />
        </div>
        <MealActions open={panel => {
          if (panel === "Recipes") library?.querySelector(".ml-scroll")?.scrollTo(0, 0);
          else if (path.includes(panel)) leave(() => setPath(path.slice(0, path.indexOf(panel) + 1)), true);
          else open(panel);
        }} />
      </DialogContent>
    </Dialog>}
    {!describing && !recipesOpen && <Dialog open onOpenChange={visible => { if (!visible) back(); }}>
    <DialogContent ref={setDialog} className="nt-dialog nt-food-picker ml-dialog" data-theme={theme} data-mode={mode} data-saved={saved || undefined}
      data-listening={listening || undefined} onOpenAutoFocus={event => event.preventDefault()}
      onCloseAutoFocus={event => {
        if (library && previous === "Recipes") {
          event.preventDefault();
          library.querySelector<HTMLButtonElement>(".ml-between button")?.focus({ preventScroll: true });
        } else if (sheet) {
          event.preventDefault();
          sheet.querySelector<HTMLButtonElement>(".ml-footer button")?.focus({ preventScroll: true });
        }
      }}>
      <DialogDescription className="sr-only">Check the food matches and measured quantities before saving.</DialogDescription>
      {mode !== "Builder" && <div className="ml-header">
        {inReview ? <DialogTitle className="ml-kicker"><Sparkles />{previewOnly ? "Meal preview" : "Meal details"}</DialogTitle> :
          <button className="ml-link" disabled={busy} onClick={back}><ChevronLeft />{backLabel}</button>}
        {(!inReview || previous !== "Describe") && slotPicker}
      </div>}
      {mode === "Builder" && <RecipeBuilder catalog={catalog} existing={building} onBack={back}
        onSave={recipe => {
          const problem = saveRecipe(recipe);
          if (!problem) review(draftFromRecipe(recipe), recipe);
          return problem;
        }} />}
      {mode === "Search" && <>
        <DialogTitle className="ml-heading">Choose ingredient</DialogTitle>
        <FoodSearch catalog={searchCatalog} initialQuery={line?.label} onPick={useFood}
          onManual={title => { setManualName(title); open("Manual"); }} />
      </>}
      {mode === "Manual" && <div className="ml-scroll nt-stack ml-label-entry" onPointerDown={keepKeyboard}>
        <DialogTitle>Enter a label</DialogTitle><ManualFood initialName={manualName} onFood={useFood} />
      </div>}
      {mode === "Label" && <div className="ml-scroll nt-stack ml-label-entry" onPointerDown={keepKeyboard}>
        <DialogTitle>Scan nutrition label</DialogTitle>
        <LabelScanner initialName={manualName} onFood={useFood} flow={flow} />
      </div>}
      {mode === "Scan" && <div className="ml-scroll nt-stack">
        <DialogTitle>Scan a barcode</DialogTitle>
        <BarcodeLookup startLive={startLive} onFood={useFood} flow={flow} onManual={() => { setManualName(""); open("Manual"); }} />
        {input.support.scanLabel && <button className="ml-link" onClick={() => scanLabel()}><Camera />Scan nutrition label instead</button>}
        <button className="ml-link" onClick={() => { setLine(undefined); open("Search"); }}><Search />Find ingredient</button>
      </div>}
      {inReview && <>
        <div className="ml-scroll">
          {foodPrompts}
          {hasPreviewCalories ? <h2>Calorie preview</h2> : <label className="ml-name">
            <span><input aria-label="Meal name (optional)" maxLength={100} value={name ?? draft.title} readOnly={saved}
              placeholder={draft.title} onFocus={event => event.target.select()} onChange={event => setName(event.target.value)} /><Pencil /></span>
          </label>}
          {template && <label className="nt-field ml-servings">Servings today<input aria-label="Servings today" inputMode="decimal" type="number"
            min="0.1" max="50" step="any" value={servings} onChange={event => {
              const value = event.target.value;
              setServings(value);
              if (+value >= .1 && +value <= 50) setDraft(draftFromRecipe(template, +value));
            }} /></label>}
          {consent}
          {totals ? <div className="ml-summary" aria-live="polite">
            {hasPreviewCalories ? <div className="ml-preview-total"><strong>{number(totals.calories, 2)}</strong><small>kcal</small></div> :
            <button disabled={busy} aria-label={`Edit calories, ${number(totals.calories, 0)} kcal`}
              onClick={() => { setCalories(String(+totals.calories.toFixed(2))); open("Calories"); }}>
              <strong>{number(totals.calories, 0)}</strong><small>{draft.kcal != null && "Edited · "}kcal <Pencil /></small></button>}
            {macros.map(key => <div className={`nt-${key}`} key={key}><small>{nutrientInfo[key].label}</small>
              <strong>{nutrientLabel(totals, key, 1)}</strong></div>)}
          </div> : (!permission || incomplete) && <p className="nt-notice ml-review-notice" role="status">{checking ?
            `Checking nutrition… ${draft.rows.length - missing.length} of ${draft.rows.length} ready` : !draft.rows.length ? "Add an ingredient to continue." :
            blocker ? <><strong>{blocker.label}:</strong> {reviewIssue(blocker)}</> : "Enter 0.1 to 50 servings."}</p>}
          {draft.lunaIntent && proposalChoice}
          {previewOnly ? <p className="ml-preview-notice" role="status">
            Planning only. This won’t be saved to your diary or recipes.
          </p> : hasPreviewCalories && <p className="ml-preview-notice" role="status">
            {existing ? "Preview only. Your saved meal won't change." : preview?.measured ?
              `Only measured items (${number(preview.measured.calories, 2)} kcal) will be saved. Calorie-only items disappear when you close this view.` :
              "Calorie-only items are shown here, not saved or synced."}
          </p>}
          {totals && preview.measured && macros.some(key => totals[key] === undefined || totals.partial?.includes(key)) &&
            <p className="nt-muted">“≥” shows the known amount. “—” means no ingredient reported that nutrient.</p>}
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
              if (row.previewCalories !== undefined) return <CaloriePreview key={row.id} row={row} />;
              const issues = questions(row);
              const unmatched = needsNutrition(row) && !catalog.loading;
              const generic = !incomplete && !pending && !permission && !catalog.loading && !row.lookup?.choices &&
                genericAlternative(row, catalog.foods);
              const unit = row.unit;
              const linkPhoto = row.food?.source === "barcode" || (row.food?.category === lunaCategory && !!row.imageUrl);
              const weightIssue = issues.find(issue => issue.field === "amount");
              const portion = mealPortion(row);
              const serving = row.fromPack && row.counted && row.food ? packPortionLabel(row.counted, row.food) :
                row.gramsEach || row.clarification?.serving?.gramsEach ?
                  reportedAmount(row) + (row.basis ? ` · USDA ${row.basis.reference} portion` : "") : undefined;
              return <li key={row.id} data-profile={row.food?.catalog || row.food?.source === "usda" ? row.food.id : undefined}
                data-blocker={blocker === row || undefined} data-changed={history.length && history[history.length - 1].rows[i] !== row || undefined}>
                <div className="ml-between">
                  {linkPhoto && <IngredientIcon item={row} onPhotoError={() => clearFailedPhoto(row)} />}
                  <button className="ml-identity" disabled={busy} onClick={() => editLine(i)}
                    aria-describedby={row.food ? `source-${row.id}` : undefined}
                    aria-label={serving ? `Edit ${row.label}, ${serving}` : `Edit ${row.label}`}>
                    {!linkPhoto && <IngredientIcon item={row} />}<span><strong>{row.label}</strong>
                      <small id={`source-${row.id}`} className={unmatched ? "ml-missing" : undefined}>
                        {row.food && <ApproximateTag food={row.food} />}
                        {!row.food && catalog.loading ? "Checking nutrition…" : matchLabel(row)}
                      </small>
                      {serving && <small>{serving}</small>}
                      {portion.estimatedFromPack && <small>Bone-in estimate</small>}</span>
                  </button>
                  <label className="ml-weight" data-missing={!!weightIssue || undefined}>
                    <input aria-label={`${row.label} (${unit})`} aria-invalid={!!weightIssue}
                      aria-describedby={weightIssue ? `issue-${row.id}-amount` : undefined} data-first={issues[0]?.field === "amount" || undefined}
                      type="number" inputMode="decimal" enterKeyHint="done" min="0.1" max="5000" step="any"
                      value={row.amount} placeholder="Enter" disabled={busy}
                      onFocus={event => { originalWeight.current = draft; event.target.select(); }}
                      onChange={event => weight(i, event.target.value)} />{unit}
                  </label>
                </div>
                <PackChoices row={row} disabled={busy} startWeight={() => { originalWeight.current = draft; }}
                  choose={next => {
                    originalWeight.current = undefined;
                    update({ ...draft, kcal: undefined, rows: draft.rows.map(item => item === row ? next : item) }, "Portion updated");
                  }} weigh={grams => weight(i, grams, true)} />
                {issues.map(issue => <p key={issue.field} id={`issue-${row.id}-${issue.field}`}
                  className={row.market && !row.amount ? "sr-only" : undefined}>{issue.message}</p>)}
                {(unmatched || (row.clarification && row.lookup?.choices)) && <div className="ml-match-actions" role="group" aria-label={`Nutrition for ${row.label}`}>
                  <button className="ml-link" disabled={busy} onClick={() => editLine(i, "Search")}>Find match</button>
                  {input.support.scanLabel && <button className="ml-link" disabled={busy} onClick={() => editLine(i, "Label")}>Scan label</button>}
                  <button className="ml-link" disabled={busy} onClick={() => editLine(i, "Manual")}>Enter label</button>
                </div>}
                {row.food && <IngredientNutrition food={row.food} amount={issues.length ? undefined : portion.amount}
                  detailed={row.food.source === "barcode"} />}
                {row.food?.source === "usda" && row.food.id === processedCheese.id && <p className="ml-evidence">
                  American-style · <a href={`https://fdc.nal.usda.gov/food-details/${row.food.sourceId}/nutrients`} target="_blank" rel="noreferrer">USDA {row.food.sourceId}</a>
                </p>}
                {isGenericEstimate(row.food) && <p className="ml-evidence">
                  <a href={`https://fdc.nal.usda.gov/food-details/${row.food.sourceId}/nutrients`} target="_blank" rel="noreferrer">USDA {row.food.sourceId}</a>
                  {" · "}{row.food.name} · Generic estimate.
                </p>}
                {needsAcceptance(row) && <div className="ml-match-actions">
                  <button className="ml-link" disabled={!!issues.length || busy} onClick={() =>
                    update({ ...draft, rows: draft.rows.map(r => r === row ? { ...r, accepted: true } : r) }, "Estimate accepted")}>
                    <Check />Use this estimate</button>
                  <button className="ml-link" disabled={busy} onClick={() => editLine(i, "Manual")}>Enter label</button>
                </div>}
                {row.lookup?.choices?.map(food => <button key={food.id} className="ml-link" disabled={busy}
                  onClick={() => update({ ...draft, kcal: undefined, rows: draft.rows.map(r => r === row ?
                    replaceLineFood(r, food) : r) }, "Product selected")}>
                  <ApproximateTag food={food} />{food.name} · {number(food.nutrients.calories, 0)} kcal / 100 {food.unit}</button>)}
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
        {!permission && !previewOnly && !hasPreviewCalories && (needsLabel ? <button className="ml-keep" onClick={() => editLine(draft.rows.indexOf(needsLabel))} disabled={busy}>
          <BookOpen />Enter a label for {needsLabel.label} to save a recipe</button> :
          <button className="ml-keep" role="switch" aria-checked={keep} disabled={busy}
            onClick={() => setKeep(!keep)}><BookOpen />{previous === "Recipes" || existing ? "Save as a new recipe" : "Save to Recipes"}<i /></button>)}
        <div className="ml-footer" onPointerDown={keepKeyboard}>
          {alerts}
          {!permission && !target && composer(true)}
          {saved ? <div className="ml-between ml-confirm">
            <span role="status"><Check aria-hidden="true" /> Saved</span>
            <button className="ca-button ml-save" onClick={close}>Done</button>
          </div> : !target && <div className="ml-between ml-confirm">
            {action.run !== close && <button disabled={busy} onClick={() => open("Discard")}>Discard</button>}
            <button key={action.label} className="ca-button ml-save" disabled={busy || !action.run} onClick={action.run}>
              {action.label} {action.save ? <Check /> : action.run && <ArrowRight />}</button>
          </div>}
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
        <label className="nt-field">{line.unit === "ml" ? "Volume" : "Weight"} ({line.unit})
          <input type="number" min="0.1" max="5000" step="any" inputMode="decimal" value={line.amount}
            onChange={event => setLine(answerLine(line, "amount", event.target.value))} /></label>
        <PackChoices row={line} disabled={busy} choose={setLine} weigh={grams => setLine(weighDrink(line, grams))} />
        {line.note && <p className="nt-notice">{line.note}</p>}
        {line.food && <IngredientNutrition food={line.food} amount={questions(line).length ? undefined : portion.amount}
          boneInGrams={portion.estimatedFromPack ? portion.packGrams : undefined} detailed />}
        {alerts}
        {line.food && <button className="ca-button" onClick={() => applyLine()}>Apply changes</button>}
        {line.food?.discovery && line.phrase && line.lookup && foodResolutionBridge() && <button className="ml-link" onClick={() => rejectMatch(line)}>Not my product</button>}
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
