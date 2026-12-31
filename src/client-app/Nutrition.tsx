import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { ArrowDownRight, ArrowUpRight, BookOpen, CalendarDays, Check, ChefHat, ChevronLeft, ChevronRight, Clock, Coffee, Copy, ExternalLink, Leaf, Play, Plus, Share2, ShoppingBag, SlidersHorizontal, Soup, Sun, Undo2, Utensils } from "lucide-react";
import { useLocation, useSearchParams } from "react-router-dom";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { loadCatalog, watchCatalog } from "./nutrition/catalog-cache";
import { rememberFood, savePersonalRecipe } from "./nutrition/food-library";
import { resumeDiscoveries } from "./nutrition/food-resolution";
import { type DiaryDestination, type MealChange, type MealFlow, type MealSurface, diaryActivityBridge, foodLibraryBridge, listenForDiaryDestination, listenForHomeMeals, memberFeatures, nativePlan, observe, openMealFeedback, publishNativeEvent, publishNativeTargets } from "./app-host";
import { shareShoppingList } from "./nutrition/shopping-share";
import bowlImage from "./nutrition/assets/meal-bowl.webp";
import {
  approxWeightMass, buildWeeklyShoppingList, classifyMealLink, cleanIngredientName, diaryEntryGroups, flattenMealIngredients,
  changePlannedMeal, formatCompactWeight, formatTime12h, macroCalorieShares, matchesPlannedMeal, matchesSwap, mealAttribution, mealLogState, mondayOfWeek,
  parseCoachNutritionPlan, parseRecipeSteps, resolveCoachNutritionDay, visibleMealSlotsForDay,
  type PlannedMealChange,
  type CoachMealItem, type CoachMealLink, type CoachNutritionEnvelope, type CoachPlanMeal, type WeeklyShoppingItem,
} from "./nutrition/coach-plan";
import { RecipeIcon, RecipeVideo, SavedPackPhotos } from "./nutrition/FoodPicker";
import { ApproximateTag, IngredientNutrition, NutritionLine } from "./nutrition/IngredientNutrition";
import MealLogger, { MealActions, type LoggerMode } from "./nutrition/MealLogger";
import { useMealAccess } from "./nutrition/use-meal-input";
import type { MealEntry } from "./nutrition/meal-input";
import { MealSheet } from "./nutrition/MealSheet";
import { recipePlate } from "./nutrition/meal-card";
import {
  blankDay, dayKey, daysFrom, formatDay, ingredientPortion, isDayKey, macros,
  nutrientInfo, nutrientKeys, nutrientLabel, number, reviseEntry, sumNutrients, withEntry,
  type Diary, type DiaryEntry, type Food, type MealSlot, type NutrientTotals, type Recipe,
} from "./nutrition/model";
import { dailyValuesUrl, lowThreshold, minimumCompleteDays, nutrientTrends, trendWindow } from "./nutrition/trends";
import { useFoodLibrarySync, type ChangeDiary } from "./nutrition/use-diary";

type Props = { diary: Diary; changeDiary: ChangeDiary; coachPlan?: CoachNutritionEnvelope | null; onCloseMealSheet: () => void };
type Panel = "Diary" | "Shopping" | "Nutrients";
type MealSelection =
  | { kind: "quick"; day: string; version?: number }
  | { kind: "plan"; day: string; version?: number; id: string }
  | { kind: "entry"; day: string; id: string; confirmDelete?: boolean };

const mealIcons = { Breakfast: Coffee, Lunch: Sun, Dinner: Soup, Snack: Leaf };
const macroClass = { protein: "nt-protein", carbs: "nt-carbs", fat: "nt-fat", fiber: "nt-fiber" };
const showsBowl = (name: string) => /\b(bowl|rice|pulao|khichdi|biryani)\b/i.test(name);

function PlannedMealButton({ meal, entries, onOpen, onLog, onUndo, quick = false }: {
  meal: CoachPlanMeal;
  entries: DiaryEntry[];
  onOpen: () => void;
  onLog: () => void;
  onUndo?: () => void;
  quick?: boolean;
}) {
  const state = mealLogState(entries, meal);
  const pending = state === "Planned";
  const Icon = mealIcons[meal.slot];
  const plate = recipePlate(meal.name, meal.items?.map(item => item.name) ?? []);
  const detail = `${meal.slot} · ${meal.totals.kcal} kcal`;
  const swap = state === "Swapped" && entries.filter(entry => matchesSwap(entry, meal)).map(entry => entry.name).join(", ");
  return <>
    <button type="button" className="nt-slot-trigger nt-recipe-label" onClick={quick && pending ? onLog : onOpen}
      aria-label={quick ? `${pending ? "Log" : "Review"} ${meal.name}` : `${meal.name}, ${detail}, ${state}${swap ? `: ${swap}` : ""}`}>
      <i data-plate={plate} aria-hidden="true">{plate === "dish" && <Icon size={18} />}</i>
      <span className="nt-slot-heading">
        <span className="nt-meal-headline">{meal.name}</span>
        <span className="nt-muted">{swap ? `Swapped · ${swap}` : detail}</span>
      </span>
      {(quick || (!pending && !onUndo)) && <span className="nt-meal-status" data-state={state}>
        {state === "Logged" && <Check size={12} aria-hidden="true" />}
        {pending ? <><Plus size={14} aria-hidden="true" />Log</> : state}
      </span>}
    </button>
    {!quick && (pending || onUndo) && <button type="button" className="nt-meal-done"
      aria-label={pending ? `Log ${meal.name} as planned` : `Undo ${meal.name}`} onClick={pending ? onLog : onUndo}>
      {pending ? <><Check size={16} aria-hidden="true" />Done</> : <><Undo2 size={16} aria-hidden="true" />Undo</>}
    </button>}
  </>;
}

function useCatalog(personalFoods: Food[] | undefined) {
  const [foods, setFoods] = useState<Food[]>([]);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    const stop = watchCatalog(setFoods);
    loadCatalog().then((items) => {
      if (active) setFoods(items);
    }).catch(() => {
      if (active) setError("The food catalogue couldn't load. Try again or enter food manually.");
    }).finally(() => {
      if (active) setPending(false);
    });
    return () => { active = false; stop(); };
  }, [attempt]);
  const searchable = useMemo(() => personalFoods?.length ? [...personalFoods, ...foods] : foods, [personalFoods, foods]);
  return { foods: searchable, loading: pending, error, retry: () => { setError(""); setPending(true); setAttempt((n) => n + 1); } };
}

function NutrientReadings({ totals, knownOnly = false }: { totals: NutrientTotals; knownOnly?: boolean }) {
  return <dl className="nt-readings">
    {nutrientKeys.filter(key => !knownOnly || totals[key] !== undefined).map(key => (
      <div key={key}><dt>{nutrientInfo[key].label}</dt><dd>{nutrientLabel(totals, key)}</dd></div>
    ))}
  </dl>;
}

function NutritionSummary({ totals, empty, targets, onDetails }: {
  totals: NutrientTotals; empty: boolean; targets: Diary["targets"]; onDetails: () => void;
}) {
  const { calories } = totals;
  const remaining = Math.round(targets.calories - calories);
  return (
    <section className="nt-summary" aria-label="Daily nutrition summary">
      <button type="button" className="nt-energy" onClick={onDetails}>
        <span><strong>{number(Math.abs(remaining), 0)}</strong> kcal {remaining < 0 ? "over target" : "left"}
          <span className="nt-muted">{number(calories, 0)} of {number(targets.calories, 0)} kcal logged</span>
        </span>
        <ChevronRight size={18} aria-hidden="true" />
      </button>
      <dl className="nt-macros">
        {([...macros, "fiber"] as const).map((key) => {
          const target = targets[key];
          const amount = empty ? 0 : totals[key];
          return (
            <div className={macroClass[key]} key={key}>
              <dt>{nutrientInfo[key].label}</dt>
              <dd>
                {target > 0 && amount !== undefined && <progress aria-hidden="true" max={target} value={Math.min(target, amount)} />}
                <span>{empty ? "0 g" : nutrientLabel(totals, key)}</span>
                {target !== undefined && <small> / {number(target)} g</small>}
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

function NutrientBreakdown({ diary, day, totals, visit }: { diary: Diary; day: string; totals: NutrientTotals; visit: string }) {
  const expanded = useRef(false);
  const { completedDays, metrics } = nutrientTrends(diary.days, day > dayKey() ? dayKey() : day);
  const lows = metrics.filter((metric) => metric.low);
  const anyAverage = metrics.some((metric) => metric.average !== undefined);
  return (
    <div className="nt-stack nt-nutrients">
      <section className="nt-panel">
        <h2>Daily breakdown</h2>
        <p className="nt-muted">Amounts from the foods you logged. “≥” means some labels didn’t report that nutrient.</p>
        <NutrientReadings totals={totals} />
      </section>

      <section className="nt-panel nt-trends">
        <p className="nt-kicker"><ArrowDownRight size={16} aria-hidden="true" /> Last {trendWindow} days</p>
        <h2>Micronutrient trends</h2>
        {lows.length > 0 ? <p className="nt-notice" role="status">{lows.length} {lows.length === 1 ? "nutrient is" : "nutrients are"} trending low in your food log.</p>
          : anyAverage ? <p className="nt-muted">No low trends in nutrients with enough data.</p>
            : <p className="nt-muted">Log food on at least {minimumCompleteDays} days to see trends. We skip days with missing values for that nutrient.</p>}
        <div className="nt-trend-list">
          {metrics.map((metric) => (
            <details className="nt-disclosure" key={metric.key} onToggle={event => {
              if (!expanded.current && event.currentTarget.open) {
                expanded.current = true;
                observe("nutrient_detail", { surface: "nutrition", section: "nutrients", action_id: visit });
              }
            }}>
              <summary>
                <span>{nutrientInfo[metric.key].label}{metric.low && <small className="nt-low">Low in log</small>}</span>
                <span>{metric.average === undefined ? "Not enough data" : `${number(metric.average, 2)} ${nutrientInfo[metric.key].unit}/day`} <ChevronRight size={15} aria-hidden="true" /></span>
              </summary>
              <p>{metric.why}</p>
              <p className="nt-muted">Reference: {number(metric.reference, 2)} {nutrientInfo[metric.key].unit}/day · {metric.observations} logged days with values. <a href={metric.source} target="_blank" rel="noreferrer">NIH fact sheet</a></p>
            </details>
          ))}
        </div>
        <p className="nt-muted">{completedDays} of {trendWindow} days logged. “Low” means an average below {Math.round(lowThreshold * 100)}% of the <a href={dailyValuesUrl} target="_blank" rel="noreferrer">FDA Daily Value</a> across at least {minimumCompleteDays} days with data. Your food log alone can’t diagnose a deficiency or determine your individual needs.</p>
      </section>
    </div>
  );
}

function TargetsEditor({ targets, editable, close, save }: {
  targets: Diary["targets"];
  editable: boolean;
  close: () => void;
  save: (value: Diary["targets"]) => string | null;
}) {
  const [error, setError] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const result = save({ ...targets, ...(editable && { calories: Number(data.get("calories")), protein: Number(data.get("protein")) }),
      fiber: data.get("fiber") ? Number(data.get("fiber")) : undefined });
    if (result) setError(result);
    else close();
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="nt-dialog">
        <DialogTitle>{editable ? "Daily targets" : "Fibre target"}</DialogTitle>
        <DialogDescription>{editable ? "Enter the targets you use for your diary." :
          "Set a personal fibre goal for this diary. Your managed targets won’t change."}</DialogDescription>
        <form className="nt-stack" onSubmit={submit}>
          {editable && <>
            <label className="nt-field">Calories (kcal)<input type="number" name="calories" min={1} max={10000} step={1} defaultValue={targets.calories} required /></label>
            <label className="nt-field">Protein (g)<input type="number" name="protein" min={1} max={1000} step={1} defaultValue={targets.protein} required /></label>
          </>}
          <label className="nt-field">Fibre (g, optional)<input type="number" name="fiber" min={1} max={100} step={1} defaultValue={targets.fiber} /></label>
          {error && <p className="nt-error" role="alert">{error}</p>}
          <button type="submit" className="ca-button">Save targets</button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EmbeddedMealLink({ link, meal, day }: { link: CoachMealLink; meal: CoachPlanMeal; day: string }) {
  const [playingInline, setPlayingInline] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const info = classifyMealLink(link);
  if (!info) return null;

  const notifyLinkOpened = (mode: "inline_embed" | "external") => {
    publishNativeEvent(
      "nutrition.recipe_link_opened",
      { day, slot: meal.slot, mode, surface: memberFeatures().mealSheet ? "home_sheet" : "diary" },
      "coach_meal",
      meal.meal_id,
    );
  };

  if (info.embedUrl && playingInline) {
    return (
      <div className="nt-embed-card">
        <div className={`nt-embed-frame ${info.kind === "instagram" ? "nt-embed-vertical" : ""}`}>
          <iframe
            src={info.embedUrl}
            title={info.label}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
        <div className="nt-embed-foot">
          <span>{info.label}</span>
          <a href={info.url} target="_blank" rel="noreferrer" onClick={() => notifyLinkOpened("external")}>
            Open in {info.host} <ArrowUpRight size={13} aria-hidden="true" />
          </a>
        </div>
      </div>
    );
  }

  if (info.embedUrl) {
    return (
      <div className="nt-embed-card">
        <button
          type="button"
          className="nt-embed-poster"
          onClick={() => {
            setPlayingInline(true);
            notifyLinkOpened("inline_embed");
          }}
          aria-label={`Play ${info.label}`}
        >
          {info.posterUrl && !thumbFailed ? (
            <img
              src={info.posterUrl}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setThumbFailed(true)}
            />
          ) : (
            <div className="nt-embed-placeholder">
              <Play size={22} aria-hidden="true" />
            </div>
          )}
          <span className="nt-embed-play-badge">
            <Play size={16} fill="currentColor" aria-hidden="true" />
          </span>
          <span className="nt-embed-host">{info.host}</span>
        </button>
        <div className="nt-embed-foot">
          <strong>{info.label}</strong>
          <a href={info.url} target="_blank" rel="noreferrer" onClick={() => notifyLinkOpened("external")}>
            Open <ArrowUpRight size={13} aria-hidden="true" />
          </a>
        </div>
      </div>
    );
  }

  return (
    <a
      className="nt-link-embed"
      href={info.url}
      target="_blank"
      rel="noreferrer"
      onClick={() => notifyLinkOpened("external")}
    >
      {info.posterUrl && !thumbFailed && (
        <img
          src={info.posterUrl}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setThumbFailed(true)}
        />
      )}
      <div className="nt-link-copy">
        <small>{info.host}</small>
        <strong>{info.label}</strong>
      </div>
      <ExternalLink size={16} aria-hidden="true" />
    </a>
  );
}

function VisualMacroStrip({ proteinG, carbsG, fatG }: { proteinG: number; carbsG: number; fatG: number }) {
  const { pPct, cPct, fPct } = macroCalorieShares(proteinG, carbsG, fatG);
  return (
    <div className="nt-visual-macros" aria-label={`Protein ${Math.round(proteinG)}g, Carbs ${Math.round(carbsG)}g, Fat ${Math.round(fatG)}g`}>
      <div className="nt-macro-bar-track" aria-hidden="true">
        <span className="nt-seg-p" style={{ width: `${pPct}%` }} />
        <span className="nt-seg-c" style={{ width: `${cPct}%` }} />
        <span className="nt-seg-f" style={{ width: `${fPct}%` }} />
      </div>
      <div className="nt-macro-dots">
        <span className="nt-dot-pill is-p"><i aria-hidden="true" /><strong>{Math.round(proteinG)}g</strong> P</span>
        <span className="nt-dot-pill is-c"><i aria-hidden="true" /><strong>{Math.round(carbsG)}g</strong> C</span>
        <span className="nt-dot-pill is-f"><i aria-hidden="true" /><strong>{Math.round(fatG)}g</strong> F</span>
      </div>
    </div>
  );
}

const roleLabels: Record<string, string> = {
  protein_base: "Protein base",
  carb_base: "Carb base",
  fat_source: "Cooking fat",
  fixed_aromatics: "Aromatics & veggies",
};

function LoggedIngredients({ meal }: { meal: Recipe }) {
  return <ul className="nt-logged-ingredients" aria-label="Ingredients">
    {meal.ingredients.map((item, index) => (
      <li key={`${item.food.id}-${index}`}>
        <span className="nt-recipe-label"><SavedPackPhotos ingredients={[item]} />
          <span><strong>{item.label ?? item.food.name}</strong> · {ingredientPortion(item, meal.servings)}{" "}
            <ApproximateTag food={item.food} /></span>
        </span>
        <IngredientNutrition food={item.food} amount={item.amount / meal.servings} />
      </li>
    ))}
  </ul>;
}

function DiaryEntryLabel({ entry }: { entry: DiaryEntry }) {
  const portion = <small>{entry.portion} · {number(entry.nutrients.calories, 0)} kcal</small>;
  if (!entry.meal) return <><strong>{entry.name}</strong>{portion}</>;
  const single = entry.meal.ingredients.length === 1 && entry.meal.ingredients[0].food;
  return <span className="nt-recipe-label">
    <RecipeIcon recipe={entry.meal} />
    <span>
      <strong>{entry.name}{single && <> <ApproximateTag food={single} /></>}</strong>
      {portion}
    </span>
  </span>;
}

function canEditMeal(entry: DiaryEntry) {
  return !!entry.meal && (!entry.plannedMeal || entry.plannedMeal.startsWith("offplan:"));
}

function LoggedMealActions({ entry, confirmDelete = false, onEdit, onDelete }: {
  entry: DiaryEntry;
  confirmDelete?: boolean;
  onEdit: (entry: DiaryEntry) => void;
  onDelete: (entry: DiaryEntry) => void;
}) {
  const snapshotId = entry.meal?.id ?? entry.id;
  const [deleting, setDeleting] = useState(confirmDelete ? snapshotId : undefined);
  return <div className="nt-modal-actions nt-entry-actions" role="group" aria-label={entry.name}>
    {deleting === snapshotId ? <>
      <p role="alert">Delete this meal from your diary?</p>
      <button type="button" className="ca-button ca-button-secondary" onClick={() => setDeleting(undefined)}>Cancel</button>
      <button type="button" className="ca-button" onClick={() => onDelete(entry)}>Delete</button>
    </> : <>
      <button type="button" className="ca-button ca-button-secondary" onClick={() => setDeleting(snapshotId)}>Delete meal</button>
      {canEditMeal(entry) && <button type="button" className="ca-button" onClick={() => onEdit(entry)}>Edit meal</button>}
    </>}
  </div>;
}

function CoachMealModal({
  slot,
  meals,
  day,
  nativeSheet,
  isAteAsPlanned,
  swappedEntries,
  onClose,
  onToggleAteAsPlanned,
  onSwapOffPlan,
  onEditSwap,
  onRemoveSwap,
  onFeedback,
  error,
}: {
  slot: MealSlot;
  meals: CoachPlanMeal[];
  day: string;
  nativeSheet: boolean;
  isAteAsPlanned: boolean;
  swappedEntries: DiaryEntry[];
  onClose: () => void;
  onToggleAteAsPlanned: () => void;
  onSwapOffPlan: () => void;
  onEditSwap: (entry: DiaryEntry) => void;
  onRemoveSwap: (entry: DiaryEntry) => void;
  onFeedback?: () => void;
  error?: string;
}) {
  const [modalTab, setModalTab] = useState<"Ingredients" | "Recipe">("Ingredients");
  const combinedName = meals.map((m) => m.name).join(" + ");
  const totalProt = meals.reduce((s, m) => s + m.totals.protein_g, 0);
  const totalCarbs = meals.reduce((s, m) => s + m.totals.carbs_g, 0);
  const totalFat = meals.reduce((s, m) => s + m.totals.fat_g, 0);

  // Deduplicate links across all meals in the slot — rendered ABOVE Ingredients | Recipe tabs!
  const allLinks: Array<{ link: CoachMealLink; meal: CoachPlanMeal }> = [];
  const seenUrls = new Set<string>();
  for (const m of meals) {
    for (const lnk of m.links) {
      if (!seenUrls.has(lnk.url)) {
        seenUrls.add(lnk.url);
        allLinks.push({ link: lnk, meal: m });
      }
    }
  }

  const ingredients = flattenMealIngredients(...meals);
  const maxMass = Math.max(1, ...ingredients.map((i) => i.massScore));

  const recipeItems: CoachMealItem[] = meals.flatMap((m) =>
    (m.items ?? []).filter((it) => it.kind === "recipe"),
  );
  const recipe = recipeItems.length === 1 ? recipeItems[0] : undefined;
  const time = formatTime12h(meals[0]?.time);
  const energy = meals.reduce((sum, m) => sum + m.totals.kcal, 0);

  const actions = (
    <>
      {error && <p className="nt-error" role="alert">{error}</p>}
      {onFeedback && <button type="button" className="nt-feedback-link" aria-label="Give meal feedback" onClick={onFeedback}>
        This meal isn’t working for me <ChevronRight size={16} aria-hidden="true" />
      </button>}
      <div className="nt-modal-actions">
        <button type="button" className={`ca-button nt-ate-btn ${isAteAsPlanned ? "is-done" : ""}`}
          onClick={onToggleAteAsPlanned}>
          <Check size={16} aria-hidden="true" />
          {isAteAsPlanned ? "Undo meal log" : swappedEntries.length ? "Replace swap with plan" : "Ate as planned"}
        </button>
        <button type="button" className="ca-button ca-button-secondary nt-swap-btn" onClick={onSwapOffPlan}>
          <Utensils size={15} aria-hidden="true" /> Had something else
        </button>
      </div>
    </>
  );

  return (
    <MealSheet nativeSheet={nativeSheet} caption={`${slot} · ${formatDay(day)}${time ? ` · ${time}` : ""}`}
      onClose={onClose} actions={actions}>
        {swappedEntries.map(sw => (
          <div key={sw.id} className="nt-swap-box">
            <span className="nt-slot-tag">Logged swap</span>
            <div className="nt-log-row">
              <div><strong>{sw.name}</strong><small>{sw.portion}</small></div>
            </div>
            <NutritionLine values={sw.nutrients} />
            <LoggedMealActions entry={sw} onEdit={onEditSwap} onDelete={onRemoveSwap} />
            {sw.meal && <LoggedIngredients meal={sw.meal} />}
          </div>
        ))}
        <div className="nt-modal-head">
          <div className="nt-dish-heading">
            {showsBowl(combinedName) ? <img src={bowlImage} alt="" /> : <Soup size={62} aria-hidden="true" />}
            <div>
              <span className="nt-slot-tag">{isAteAsPlanned ? "Logged" : "Coach’s plan"}</span>
              <DialogTitle className="nt-modal-title">{combinedName}</DialogTitle>
              <span className="nt-muted">{[recipe?.prep_minutes ? `${recipe.prep_minutes} min` : "", recipe?.difficulty].filter(Boolean).join(" · ")}</span>
            </div>
          </div>
          <DialogDescription className="sr-only">Ingredients, recipe preparation, and meal check-in actions.</DialogDescription>
          <dl className="nt-dish-macros">
            <div><dt>Energy</dt><dd>{number(energy, 0)} kcal</dd></div>
            {macros.map(key => <div className={macroClass[key]} key={key}>
              <dt>{nutrientInfo[key].label}</dt>
              <dd>{number({ protein: totalProt, carbs: totalCarbs, fat: totalFat }[key], 0)} g</dd>
            </div>)}
          </dl>
        </div>

        {allLinks.length > 0 && (
          <div className="nt-embed-list nt-modal-links">
            {allLinks.map(({ link, meal }, idx) => (
              <EmbeddedMealLink key={`modal-lnk-${idx}`} link={link} meal={meal} day={day} />
            ))}
          </div>
        )}

        <div className="nt-modal-tabs" role="group" aria-label="Meal details">
          {(["Ingredients", "Recipe"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              aria-pressed={modalTab === tab}
              onClick={() => {
                if (modalTab !== tab) observe("meal_detail", { surface: nativeSheet ? "home_sheet" : "diary",
                  section: tab === "Recipe" ? "recipe" : "ingredients" });
                setModalTab(tab);
              }}
            >
              {tab}
            </button>
          ))}
        </div>

        {modalTab === "Ingredients" ? (
          <div className="nt-modal-body">
            {ingredients.length > 0 ? (
              <ul className="nt-recipe-chip-grid" role="list">
                {ingredients.map((ing) => {
                  const fillPct = Math.max(14, Math.round((ing.massScore / maxMass) * 100));
                  return (
                    <li className="nt-ing-chip" key={ing.key}>
                      <span className="nt-ing-fill" style={{ width: `${fillPct}%` }} aria-hidden="true" />
                      <span className="nt-ing-name">
                        {ing.name}
                        {ing.state && <em>{ing.state}</em>}
                      </span>
                      {ing.weightLabel && <strong className="nt-ing-weight">{ing.weightLabel}</strong>}
                      {Object.keys(ing.nutrients).length > 0 ? <NutritionLine values={ing.nutrients} /> :
                        <span className="nt-ingredient-unavailable">Nutrition not provided</span>}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="nt-muted">Portion details are included in the meal title above.</p>
            )}
          </div>
        ) : (
          <div className="nt-modal-body nt-recipe-tab-body">
            <VisualMacroStrip proteinG={totalProt} carbsG={totalCarbs} fatG={totalFat} />
            {recipeItems.length > 0 ? (
              recipeItems.map((rec, rIdx) => {
                const steps = parseRecipeSteps(rec.instructions);
                const comps = rec.components ?? [];
                const totalCompMass = Math.max(
                  1,
                  comps.reduce((sum, c) => sum + approxWeightMass(c.amount, c.unit), 0),
                );
                return (
                  <div className="nt-visual-recipe" key={`modal-rec-${rIdx}`}>
                    <div className="nt-recipe-head">
                      <span className="nt-recipe-title">
                        <ChefHat size={15} aria-hidden="true" />
                        <strong>{cleanIngredientName(rec.name)}</strong>
                      </span>
                      <div className="nt-recipe-badges">
                        {rec.prep_minutes != null && rec.prep_minutes > 0 && (
                          <span className="nt-weight-pill"><Clock size={11} aria-hidden="true" /> {rec.prep_minutes}m</span>
                        )}
                        {rec.difficulty && (
                          <span className="nt-weight-pill">{rec.difficulty}</span>
                        )}
                      </div>
                    </div>

                    {comps.length > 0 && (
                      <div className="nt-recipe-prop-bar" aria-hidden="true">
                        {comps.map((comp, cIdx) => {
                          const pct = Math.max(6, Math.round((approxWeightMass(comp.amount, comp.unit) / totalCompMass) * 100));
                          return <span key={cIdx} style={{ flexGrow: pct }} />;
                        })}
                      </div>
                    )}

                    {steps.length > 0 ? (
                      <ol className="nt-step-list">
                        {steps.map((step, sIdx) => (
                          <li key={sIdx}>
                            <span className="nt-step-num">{sIdx + 1}</span>
                            <p>{step}</p>
                          </li>
                        ))}
                      </ol>
                    ) : comps.length > 0 ? (
                      <div className="nt-role-groups">
                        {(["protein_base", "carb_base", "fat_source", "fixed_aromatics"] as const).map((roleKey) => {
                          const matching = comps.filter((c) => (c.role || "fixed_aromatics") === roleKey);
                          if (matching.length === 0) return null;
                          return (
                            <div className="nt-role-group" key={roleKey}>
                              <span className="nt-role-label">{roleLabels[roleKey]}</span>
                              <div className="nt-role-pills">
                                {matching.map((c, mIdx) => (
                                  <span className="nt-role-chip" key={mIdx}>
                                    {cleanIngredientName(c.name)} <strong>{formatCompactWeight(c.amount, c.unit)}</strong>
                                  </span>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })
            ) : (
              <div className="nt-visual-recipe">
                <div className="nt-recipe-head">
                  <span className="nt-recipe-title">
                    <ChefHat size={15} aria-hidden="true" />
                    <strong>Quick plate assembly</strong>
                  </span>
                </div>
                <ol className="nt-step-list">
                  {ingredients.map((ing, idx) => (
                    <li key={ing.key}>
                      <span className="nt-step-num">{idx + 1}</span>
                      <p>
                        Weigh <strong>{ing.weightLabel || "1 portion"}</strong> of {ing.name}
                        {ing.state ? ` (${ing.state})` : ""}.
                      </p>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        )}

    </MealSheet>
  );
}

function WeeklyShoppingPanel({
  coachPlan,
  diary,
  day,
  visit,
}: {
  coachPlan: CoachNutritionEnvelope | null;
  diary: Diary;
  day: string;
  visit: string;
}) {
  const coachShopping = buildWeeklyShoppingList(coachPlan, day);

  // Fallback for Free users who planned meals in diary.plan
  const monday = coachShopping.monday || mondayOfWeek(day);
  const sunday = coachShopping.sunday || daysFrom(monday, 6);
  const items: WeeklyShoppingItem[] = coachPlan
    ? coachShopping.items
    : (() => {
        const agg = new Map<string, WeeklyShoppingItem>();
        for (let i = 0; i < 7; i++) {
          const dk = daysFrom(monday, i);
          const pd = diary.plan[dk];
          if (!pd) continue;
          for (const pm of pd.meals) {
            const mult = pm.servings / Math.max(1, pm.recipe.servings);
            for (const ing of pm.recipe.ingredients) {
              const amtG = Math.max(1, Math.round((ing.packGrams ?? ing.amount) * mult));
              const key = ing.food.name.toLowerCase();
              const cur = agg.get(key);
              if (cur) {
                cur.totalAmount = Math.round(cur.totalAmount + amtG);
                cur.quantityLabel = `${cur.totalAmount}g`;
                cur.occurrences += 1;
                cur.massScore = cur.totalAmount;
              } else {
                agg.set(key, {
                  key,
                  name: ing.food.name,
                  totalAmount: amtG,
                  bucket: "g",
                  quantityLabel: `${amtG}g`,
                  occurrences: 1,
                  massScore: amtG,
                  state: null,
                });
              }
            }
          }
        }
        return [...agg.values()].sort((a, b) => b.massScore - a.massScore);
      })();

  const storageKey = `certain.shopping-checked.${monday}`;
  const [checkedKeys, setCheckedKeys] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [copiedNotice, setCopiedNotice] = useState("");

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      setCheckedKeys(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      setCheckedKeys([]);
    }
  }, [storageKey]);

  function toggleItem(key: string) {
    const checked = checkedKeys.includes(key);
    const next = checked ? checkedKeys.filter(k => k !== key) : [...checkedKeys, key];
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      setCopiedNotice("Couldn’t save the shopping list. Check storage permissions or available space.");
      return;
    }
    setCheckedKeys(next);
    observe("shopping_item", { surface: "shopping", action: checked ? "uncheck" : "check", action_id: visit });
  }

  async function shareOrCopyList() {
    const header = `Kitchen List (${formatDay(monday)} – ${formatDay(sunday)})`;
    const lines = items.map((it) => `${checkedKeys.includes(it.key) ? "✓" : "•"} ${it.name}: ${it.quantityLabel}`);
    const text = `${header}\n${lines.join("\n")}`;
    const outcome = await shareShoppingList(header, text, navigator);
    setCopiedNotice(outcome === "copied" ? "Copied weekly list to clipboard." :
      outcome === "failed" ? "Couldn’t share this list. Please try again." :
        outcome === "unavailable" ? "Sharing is unavailable on this device." : "");
    if (outcome === "copied") setTimeout(() => setCopiedNotice(""), 2500);
  }

  const doneCount = items.filter((i) => checkedKeys.includes(i.key)).length;

  return (
    <section className="nt-panel nt-shopping-panel" aria-label="Weekly shopping list">
      <div className="nt-shopping-head">
        <div>
          <p className="nt-kicker"><ShoppingBag size={15} aria-hidden="true" /> Shopping list</p>
          <h2>{formatDay(monday)} – {formatDay(sunday)}</h2>
          {items.length > 0 && (
            <p className="nt-muted">{doneCount} of {items.length} checked{coachPlan ? ` · ${coachShopping.daysCount} planned days` : ""}</p>
          )}
        </div>
        {items.length > 0 && (
          <button type="button" className="nt-chip nt-share-list-btn" onClick={shareOrCopyList}>
            {typeof navigator !== "undefined" && "share" in navigator ? <Share2 size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
            Share list
          </button>
        )}
      </div>

      {copiedNotice && <p className="nt-notice" role="status">{copiedNotice}</p>}

      {items.length === 0 ? (
        <p className="nt-muted">
          No shopping ingredients for this week. Choose a week with planned meals.
        </p>
      ) : (
        <ul className="nt-shopping-list" role="list">
          {items.map((item) => {
            const checked = checkedKeys.includes(item.key);
            return (
              <li key={item.key}>
                <button
                  type="button"
                  className={`nt-shopping-row ${checked ? "is-checked" : ""}`}
                  aria-pressed={checked}
                  onClick={() => toggleItem(item.key)}
                >
                  <span className={`nt-shop-check ${checked ? "is-checked" : ""}`} aria-hidden="true">
                    {checked && <Check size={12} strokeWidth={3} />}
                  </span>
                  <span className="nt-shop-name">
                    <strong>{item.name}</strong>
                  </span>
                  <strong className="nt-shop-grams">{item.quantityLabel}</strong>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function plannedFlow(change: PlannedMealChange, surface: MealSurface): MealChange {
  const undo = change.action === "undo";
  return { action_id: undo ? crypto.randomUUID() : change.entryID, parent_id: undo ? change.entryID : undefined,
    surface, method: "planned", action: change.action };
}

function savePlannedMeal(changeDiary: ChangeDiary, day: string, meal: CoachPlanMeal,
  plan: CoachNutritionEnvelope, change: PlannedMealChange, surface: MealSurface) {
  let replay = false;
  const error = changeDiary(current => {
    const home = surface === "home_shortcut" && change.action !== "replace";
    const receipt = current.lastHomeMeal;
    // WebKit may have persisted the change but stopped before returning the result to Home.
    if (home && receipt?.entryID === change.entryID) {
      if (receipt.day !== day || receipt.mealID !== meal.meal_id || receipt.planVersion !== plan.version ||
          receipt.dietVersion !== plan.dietVersion || (receipt.action === "undo" && change.action === "log")) {
        return "The meal changed. Check today’s plan before logging it again.";
      }
      if (receipt.action === change.action) {
        const entries = current.days[day]?.entries ?? [];
        const entry = entries.find(row => row.id === change.entryID);
        replay = change.action === "log" ? !!entry && matchesPlannedMeal(entry, meal)
          : !entry && mealLogState(entries, meal) === "Planned";
        return replay ? current : "This meal has changed since your last update.";
      }
    }
    const next = changePlannedMeal(current, day, meal, plan, change);
    if (!home || typeof next === "string") return next;
    return { ...next, lastHomeMeal: { entryID: change.entryID, day, mealID: meal.meal_id,
      action: change.action, planVersion: plan.version, dietVersion: plan.dietVersion } };
  }, { day, id: change.entryID, flow: plannedFlow(change, surface) });
  if (!error && !replay) publishNativeEvent(change.action === "undo" ? "nutrition.meal_uncompleted" : "nutrition.meal_completed",
    { day, slot: meal.slot, surface, action: change.action }, "coach_meal", meal.meal_id);
  return error;
}

export default function Nutrition({ diary, changeDiary, coachPlan = null, onCloseMealSheet }: Props) {
  const catalog = useCatalog(diary.personalFoods);
  const library = useFoodLibrarySync(changeDiary);
  const mealAccess = useMealAccess();
  useEffect(() => {
    const recover = () => void resumeDiscoveries().catch(() => console.warn("Food lookup recovery unavailable."));
    recover();
    window.addEventListener("online", recover);
    window.addEventListener("certain:member-features", recover);
    document.addEventListener("visibilitychange", recover);
    return () => {
      window.removeEventListener("online", recover);
      window.removeEventListener("certain:member-features", recover);
      document.removeEventListener("visibilitychange", recover);
    };
  }, []);
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const [view, setView] = useState<Panel>("Diary");
  const [sectionVisit, setSectionVisit] = useState<string>();
  const [requestedPicker, setPicker] = useState<{ slot: MealSlot; mode: LoggerMode; flow: MealFlow; offplanTag?: string; entry?: DiaryEntry }>();
  const openingMeal = requestedPicker?.mode === "Describe" && !requestedPicker.entry && !mealAccess.ready;
  const picker = openingMeal ? undefined : requestedPicker;
  const [selection, setSelection] = useState<MealSelection>();
  const [features, setFeatures] = useState(memberFeatures);
  const [destination, setDestination] = useState<DiaryDestination>();
  const [showDates, setShowDates] = useState(false);
  useEffect(() => listenForDiaryDestination(setDestination), []);
  useEffect(() => {
    const openDay = (event: Event) => {
      const date = (event as CustomEvent<string>).detail;
      if (isDayKey(date)) setDestination({ day: date });
    };
    window.addEventListener("certain:open-day", openDay);
    return () => window.removeEventListener("certain:open-day", openDay);
  }, []);
  useEffect(() => {
    const refresh = () => setFeatures(memberFeatures());
    window.addEventListener("certain:member-features", refresh);
    return () => window.removeEventListener("certain:member-features", refresh);
  }, []);
  const [editingTargets, setEditingTargets] = useState(false);
  const [receipt, setReceipt] = useState<{ day: string; entryID: string }>();
  useEffect(() => {
    if (!receipt) return;
    const timeout = window.setTimeout(() => setReceipt(undefined), 5000);
    return () => window.clearTimeout(timeout);
  }, [receipt]);
  useEffect(() => listenForHomeMeals(request => {
    const plan = parseCoachNutritionPlan(nativePlan());
    const meal = request.day === dayKey() && plan && plan.version === request.planVersion && plan.dietVersion === request.dietVersion
      && coachPlan?.version === request.planVersion && coachPlan.dietVersion === request.dietVersion
      ? resolveCoachNutritionDay(plan, request.day)?.meals.find(row => row.meal_id === request.mealID) : undefined;
    if (!meal) {
      const flow = plannedFlow(request, "home_shortcut");
      observe("meal_requested", flow);
      observe("meal_failed", { ...flow, outcome: "invalid" });
      return { saved: false, error: "This meal is no longer on today’s plan. Review it in Nutrition." };
    }
    // A parked WebView may not get another render frame until Nutrition is opened.
    const error = flushSync(() => savePlannedMeal(changeDiary, request.day, meal, plan, request, "home_shortcut"));
    return error ? { saved: false, error } : { saved: true };
  }), [changeDiary, coachPlan]);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const selected = features.mealSheet ? destination?.day ?? null : selection?.day ?? params.get("day");
  const today = dayKey();
  const day = isDayKey(selected) ? selected : today;
  const data = diary.days[day] ?? blankDay;
  const totals = useMemo(() => sumNutrients(data.entries.map(item => item.nutrients)), [data.entries]);
  const coachDay = resolveCoachNutritionDay(coachPlan, day);
  const isCoachMode = Boolean(coachDay && coachDay.meals.length > 0);
  const recentEntry = receipt?.day === day ? data.entries.find(entry => entry.id === receipt.entryID) : undefined;
  const planned = coachDay?.meals ?? [];
  const logged = planned.filter(meal => mealLogState(data.entries, meal) !== "Planned");
  const folded = logged.filter(meal => !recentEntry || !matchesPlannedMeal(recentEntry, meal));
  const activeSlots = visibleMealSlotsForDay(coachDay, data.entries);
  const hour = new Date().getHours();
  const preferred: MealSlot = hour < 11 ? "Breakfast" : hour < 15 ? "Lunch" : hour < 18 ? "Snack" : "Dinner";
  const defaultPickerSlot = activeSlots.includes(preferred) ? preferred : activeSlots[0] ?? "Lunch";
  const requestedMeal = destination?.mealID && isDayKey(destination.day) && destination.planVersion !== undefined &&
    coachPlan?.version === destination.planVersion
    ? resolveCoachNutritionDay(coachPlan, destination.day)?.meals.find(meal => meal.meal_id === destination.mealID)
    : undefined;
  const requestedID = requestedMeal?.meal_id;
  const surface = features.mealSheet ? "home_sheet" : "diary";
  const lastOpened = useRef<DiaryDestination>();
  useEffect(() => {
    if (!requestedMeal || !destination || lastOpened.current === destination || picker || editingTargets) return;
    lastOpened.current = destination;
    publishNativeEvent("nutrition.meal_opened", { day: destination.day, slot: requestedMeal.slot, surface },
      "coach_meal", requestedMeal.meal_id);
  }, [destination, requestedMeal, surface, picker, editingTargets]);
  const samePlan = selection?.kind !== "entry" && selection?.version === coachPlan?.version;
  const modalMeal = features.mealSheet ? requestedMeal :
    selection?.kind === "plan" && samePlan ? coachDay?.meals.find(meal => meal.meal_id === selection.id) : undefined;
  const entry = selection?.kind === "entry" ? data.entries.find(item => item.id === selection.id) : undefined;
  const quickMeals = selection?.kind === "quick" && samePlan ? coachDay?.meals : undefined;
  useEffect(() => {
    if (selection && !picker && !modalMeal && !entry && !quickMeals?.length) {
      setStatus(selection.kind === "entry" ? "That entry is no longer in your diary." : "Your plan has changed. Choose a meal again.");
      setSelection(undefined);
    }
  }, [selection, picker, modalMeal, entry, quickMeals]);
  useEffect(() => {
    if (features.mealSheet || !destination || picker || editingTargets) return;
    setDestination(undefined);
    if (!isDayKey(destination.day)) {
      setError("That diary date is unavailable. Choose a day.");
      return;
    }
    const { day: date, mealID } = destination;
    const updated = new URLSearchParams(params);
    updated.set("day", date);
    setParams(updated, { replace: true });
    setView("Diary");
    setShowDates(false);
    setSelection(requestedID ? { kind: "plan", day: date, version: destination.planVersion, id: requestedID } : undefined);
    setStatus(mealID && !requestedID ? "Your plan has changed. Select a meal from this day." : "");
    setError("");
    window.scrollTo(0, 0);
  }, [destination, picker, editingTargets, requestedID, features.mealSheet, params, setParams]);
  const canEditTargets = !features.managedTargets && !coachPlan;
  const transferred = location.state?.mealAdded as { day?: string; name?: string } | null;
  const transferMessage = transferred?.day === day && typeof transferred.name === "string" ? `${transferred.name} added to this day's diary.` : "";
  const alertCount = !isCoachMode
    ? nutrientTrends(diary.days, day > today ? today : day).metrics.filter((item) => item.low).length
    : 0;

  function closeMeal() {
    if (features.mealSheet) onCloseMealSheet();
    else setSelection(current => current === selection ? undefined : current);
  }

  function openMeal(meal: CoachPlanMeal) {
    setError("");
    setSelection({ kind: "plan", day, version: coachPlan?.version, id: meal.meal_id });
    publishNativeEvent("nutrition.meal_opened", { day, slot: meal.slot, surface }, "coach_meal", meal.meal_id);
  }

  function startLogger(mode: LoggerMode, slot: MealSlot, entry?: DiaryEntry, offplanTag?: string) {
    if (openingMeal && mode === "Describe") return;
    mealAccess.onOpen();
    const flow: MealFlow = { action_id: crypto.randomUUID(), surface,
      method: entry ? "edit" : mode === "Recipes" ? "recipe" : mode === "Scan" ? "scan" : "describe" };
    observe("meal_logger_opened", { ...flow, action: entry ? "edit" : offplanTag ? "swap" : "log" });
    setPicker({ slot, mode, flow, entry, offplanTag });
  }

  function openLogger(mode: LoggerMode, slot = defaultPickerSlot) {
    setSelection(undefined);
    setError("");
    startLogger(mode, slot);
  }

  function openLoggedMeal(item: DiaryEntry, confirmDelete = false) {
    setError("");
    if (!confirmDelete) observe("meal_detail", { surface });
    setSelection({ kind: "entry", day, id: item.id, confirmDelete });
  }

  function editLoggedMeal(item: DiaryEntry) {
    setError("");
    if (selection?.kind === "entry" && selection.confirmDelete) openLoggedMeal(item);
    startLogger("Describe", item.slot, item);
  }

  function deleteLoggedMeal(item: DiaryEntry) {
    const result = changeDiary(current => reviseEntry(current, day, item, null), {
      day, id: item.id, flow: { action_id: crypto.randomUUID(), surface, method: "edit", action: "remove" },
    });
    setError(result ?? "");
    if (result) return;
    closeMeal();
    setStatus(`${item.name} deleted.`);
    publishNativeEvent("nutrition.diary_food_removed",
      { day, slot: item.slot, surface }, "diary_entry", item.id);
  }

  function togglePlannedMeal(meal: CoachPlanMeal) {
    const loggedEntry = data.entries.find(entry => matchesPlannedMeal(entry, meal));
    const swaps = data.entries.filter(entry => matchesSwap(entry, meal));
    const change: PlannedMealChange = loggedEntry ? { action: "undo", entryID: loggedEntry.id }
      : swaps.length ? { action: "replace", entryID: crypto.randomUUID(), swapIDs: swaps.map(entry => entry.id) }
        : { action: "log", entryID: crypto.randomUUID() };
    const err = savePlannedMeal(changeDiary, day, meal, coachPlan, change, surface);
    setError(err ?? "");
    if (err) return;
    closeMeal();
    setStatus("");
    setReceipt(loggedEntry ? undefined : { day, entryID: change.entryID });
  }

  function mealRow(meal: CoachPlanMeal) {
    const undo = recentEntry && matchesPlannedMeal(recentEntry, meal);
    return <section className="nt-panel nt-meal nt-meal-coached" key={meal.meal_id} aria-label={meal.slot}>
      <PlannedMealButton meal={meal} entries={data.entries} onOpen={() => openMeal(meal)}
        onLog={() => togglePlannedMeal(meal)} onUndo={undo ? () => togglePlannedMeal(meal) : undefined} />
    </section>;
  }

  function selectDay(next: string) {
    if (!isDayKey(next)) return;
    const updated = new URLSearchParams(params);
    updated.set("day", next);
    setParams(updated, { replace: true });
    setError("");
    setStatus("");
  }

  function showSection(next: Panel) {
    if (next === view) return;
    const visit = crypto.randomUUID();
    observe("nutrition_section", { surface: "nutrition", action_id: visit,
      section: next === "Diary" ? "diary" : next === "Shopping" ? "shopping" : "nutrients" });
    setSectionVisit(visit);
    setView(next);
  }

  function saveMeal(entry: MealEntry, keep: boolean, stayInReview: boolean, flow: MealFlow) {
    const { offplanTag, entry: editing } = picker;
    const replacing = coachDay?.meals.find(meal => `offplan:${meal.meal_id}` === offplanTag);
    if (offplanTag && (!replacing || !modalMeal)) {
      observe("meal_failed", { ...flow, action: "swap", outcome: "invalid" });
      return "Your plan changed. Reopen the meal before adding a swap.";
    }
    const { meal: recipe } = entry;
    const taggedEntry: DiaryEntry = offplanTag
      ? { ...entry, plannedMeal: offplanTag.slice(0, 70), ...mealAttribution(coachPlan) }
      : entry;
    const result = changeDiary((current) => {
      let base = keep ? savePersonalRecipe(current, recipe)
        : recipe.ingredients.reduce((state, item) => rememberFood(state, item.food), current);
      if (editing) return reviseEntry(base, day, editing, taggedEntry);
      if (replacing) {
        base = {
          ...base,
          days: {
            ...current.days,
            [day]: {
              complete: false,
              entries: (current.days[day]?.entries ?? []).filter(
                (e) => !matchesPlannedMeal(e, replacing),
              ),
            },
          },
        };
      }
      return withEntry(base, day, taggedEntry);
    }, { day, id: editing?.id ?? taggedEntry.id, flow: { ...flow, action: editing ? "edit" : offplanTag ? "swap" : "log" } });
    if (!result) {
      if (!stayInReview) setView("Diary");
      setStatus(`${taggedEntry.slot} ${editing ? "updated" : "saved"} · ${number(taggedEntry.nutrients.calories, 0)} kcal${keep ? " · Saved to Recipes" : ""}`);
      if (keep) publishNativeEvent("nutrition.recipe_saved", { servings: recipe.servings, surface,
        action: diary.recipes.some(r => r.id === recipe.id) ? "edit" : "create" }, "recipe", recipe.id);
      publishNativeEvent(
        offplanTag ? "nutrition.offplan_swap_logged" : editing ? "nutrition.diary_food_edited" : "nutrition.diary_food_added",
        { day, slot: taggedEntry.slot, surface },
        offplanTag ? "coach_meal" : "diary_entry",
        editing?.id ?? taggedEntry.id,
      );
      if (!stayInReview && (offplanTag || editing)) closeMeal();
    }
    return result;
  }

  const mealDialogs = (
    <>
      {quickMeals && !picker && (
        <MealSheet caption={formatDay(day)} onClose={closeMeal} actions={
          <button className="ca-button ca-button-secondary" type="button" onClick={() => openLogger("Describe")}>
            <Plus size={16} aria-hidden="true" /> Add other food
          </button>
        }>
          <DialogTitle className="nt-modal-title">Log a quick meal</DialogTitle>
          <DialogDescription className="sr-only">Log a planned meal or review an existing entry.</DialogDescription>
          {error && <p role="alert" className="nt-error">{error}</p>}
          <div className="nt-quick-list">
            {quickMeals.map(meal => <PlannedMealButton quick key={meal.meal_id} meal={meal} entries={data.entries}
              onOpen={() => openMeal(meal)} onLog={() => togglePlannedMeal(meal)} />)}
          </div>
        </MealSheet>
      )}
      {entry && !picker && (
        <MealSheet caption={`${entry.slot} · ${formatDay(day)}`} onClose={closeMeal}
          actions={<>
            {error && <p role="alert" className="nt-error">{error}</p>}
            <LoggedMealActions entry={entry}
              confirmDelete={selection?.kind === "entry" && selection.confirmDelete}
              onEdit={editLoggedMeal} onDelete={deleteLoggedMeal} />
          </>}>
          <DialogTitle className="nt-modal-title">{entry.name}</DialogTitle>
          <DialogDescription className="nt-muted">{entry.portion}</DialogDescription>
          {entry.meal && <LoggedIngredients meal={entry.meal} />}
          <NutrientReadings totals={entry.nutrients} knownOnly />
          {entry.videoId && <RecipeVideo videoId={entry.videoId} />}
        </MealSheet>
      )}
      {modalMeal && !picker && (
        <CoachMealModal
          key={`${day}:${modalMeal.meal_id}`}
          nativeSheet={features.mealSheet}
          slot={modalMeal.slot}
          meals={[modalMeal]}
          day={day}
          isAteAsPlanned={mealLogState(data.entries, modalMeal) === "Logged"}
          swappedEntries={data.entries.filter(entry => matchesSwap(entry, modalMeal))}
          onClose={closeMeal}
          error={error}
          onFeedback={features.mealFeedback ? () => {
            observe("meal_feedback", { surface });
            openMealFeedback(day, modalMeal.meal_id);
          } : undefined}
          onToggleAteAsPlanned={() => togglePlannedMeal(modalMeal)}
          onSwapOffPlan={() => {
            startLogger("Describe", modalMeal.slot, undefined, `offplan:${modalMeal.meal_id}`);
          }}
          onEditSwap={editLoggedMeal}
          onRemoveSwap={deleteLoggedMeal}
        />
      )}

      {picker && <MealLogger access={mealAccess} catalog={catalog} recipes={diary.recipes} days={diary.days} initialMode={picker.mode} initialSlot={picker.slot}
        date={day === today ? "Today" : formatDay(day)} existing={picker.entry?.meal} flow={picker.flow}
        slots={picker.offplanTag || picker.entry?.plannedMeal ? [picker.slot] : activeSlots}
        close={() => setPicker(undefined)} save={saveMeal}
        saveRecipe={(recipe) => {
          const err = changeDiary((current) => savePersonalRecipe(current, recipe));
          if (!err) publishNativeEvent("nutrition.recipe_saved", { servings: recipe.servings, surface: "library",
            action: diary.recipes.some(r => r.id === recipe.id) ? "edit" : "create" }, "recipe", recipe.id);
          return err;
        }} />}
    </>
  );
  if (features.mealSheet) {
    if (modalMeal) return mealDialogs;
    return <div className="nt-page nt-meal-placeholder">
      {!destination ? <p role="status">Opening meal…</p> :
        <p role="alert">Your plan has changed. Choose a meal from today’s plan.</p>}
      <button type="button" className="ca-button" onClick={onCloseMealSheet}>Back to Today</button>
    </div>;
  }

  return (
    <div className="nt-page">
      <header className="nt-page-head">
        <div><p className="nt-kicker">{day === today ? "Today · " : ""}{formatDay(day)}</p><h1>Nutrition</h1></div>
        <button className="nt-icon-button" type="button" aria-label="Choose diary date" aria-expanded={showDates}
          onClick={() => setShowDates(!showDates)}><CalendarDays size={18} aria-hidden="true" /></button>
        <button className="nt-icon-button" type="button" onClick={() => setEditingTargets(true)}
          aria-label={canEditTargets ? "Edit daily targets" : "Edit fibre target"}><SlidersHorizontal size={19} aria-hidden="true" /></button>
      </header>

      {showDates && <div className="nt-date-bar">
        <button className="nt-icon-button" type="button" aria-label="Previous day" onClick={() => selectDay(daysFrom(day, -1))}><ChevronLeft size={18} aria-hidden="true" /></button>
        <label className="nt-date" aria-label="Diary date"><CalendarDays size={16} aria-hidden="true" />
          <span>{day === today ? "Today" : formatDay(day)}</span>
          <input type="date" aria-label="Diary date" value={day} onChange={(event) => selectDay(event.currentTarget.value)} />
        </label>
        <button className="nt-icon-button" type="button" aria-label="Next day" onClick={() => selectDay(daysFrom(day, 1))}><ChevronRight size={18} aria-hidden="true" /></button>
      </div>}

      <div className="nt-switch nt-switch-three" role="group" aria-label="Nutrition view">
        {(["Diary", "Shopping", "Nutrients"] as const).map((item) => (
          <button key={item} type="button" aria-pressed={view === item} onClick={() => showSection(item)}>{item}</button>
        ))}
      </div>
      {view === "Diary" && <NutritionSummary totals={totals} empty={!data.entries.length}
        targets={diary.targets} onDetails={() => showSection("Nutrients")} />}
      {view === "Diary" && alertCount > 0 && (
        <button type="button" className="nt-trend-alert" onClick={() => showSection("Nutrients")}>
          <ArrowDownRight size={17} aria-hidden="true" />
          {alertCount} {alertCount === 1 ? "nutrient" : "nutrients"} trending low in your log
          <ChevronRight className="nt-alert-arrow" size={16} aria-hidden="true" />
        </button>
      )}
      {(status || transferMessage) && <p className="nt-notice" role="status">{status || transferMessage}</p>}
      {library.issue && <p className="nt-notice" role="status">{library.issue}{" "}
        <button className="nt-text-button" type="button" onClick={library.retry}>Retry now</button>
      </p>}
      {error && <p className="nt-error" role="alert">{error}</p>}

      {view === "Shopping" ? (
        <WeeklyShoppingPanel coachPlan={coachPlan} diary={diary} day={day} visit={sectionVisit} />
      ) : view === "Nutrients" ? (
        <>
          <p className="nt-muted">From logged meals only. Planned food is not counted until you log it.</p>
          <NutrientBreakdown diary={diary} day={day} totals={totals} visit={sectionVisit} />
        </>
      ) : <>
        {coachPlan && !coachDay && <p className="nt-muted">No coach meals scheduled for this date.</p>}
        <div className="nt-diary-toolbar">
            <h2>Meals</h2>
            {isCoachMode && <button type="button" className="nt-log-count" aria-label="Log a quick meal"
              aria-describedby="meal-count" onClick={() => {
                setError("");
                setSelection({ kind: "quick", day, version: coachPlan.version });
              }}>
              <span id="meal-count" aria-live="polite">{logged.length} of {planned.length} logged</span>
              <ChevronRight size={14} aria-hidden="true" />
            </button>}
        </div>
        <div className={isCoachMode ? "nt-meal-grid nt-planned-list" : "nt-meal-grid"}>
          {planned.filter(meal => !folded.includes(meal)).map(mealRow)}
          {folded.length > 0 && <details className="nt-folded" key={day}>
            <summary>Logged ({folded.length}) <ChevronRight size={16} aria-hidden="true" /></summary>
            {folded.map(mealRow)}
          </details>}
          {diaryEntryGroups(coachDay, data.entries).map(({ slot, entries }) => {
            const title = slot ?? "Other entries";
            const Icon = slot ? mealIcons[slot] : Utensils;
            const loggedKcal = Math.round(entries.reduce((total, entry) => total + entry.nutrients.calories, 0));

            return (
              <section className="nt-panel nt-meal" key={title} aria-label={title}>
                <div className="nt-meal-title">
                  <span className="nt-icon"><Icon size={18} aria-hidden="true" /></span>
                  <div><h3>{title}</h3><span>{number(loggedKcal, 0)} kcal</span></div>
                  <button type="button" className="nt-add" aria-label={slot ? `Add food to ${slot.toLowerCase()}` : "Add other food"}
                    onClick={() => openLogger("Describe", slot)}><Plus size={19} aria-hidden="true" /></button>
                </div>

                {entries.length > 0 && <ul className="nt-log" role="list">
                  {entries.map((entry) => (
                    <li key={entry.id}>
                      <div className="nt-log-row">
                        <button type="button" className="nt-entry-detail" onClick={() => openLoggedMeal(entry)}>
                          <DiaryEntryLabel entry={entry} />
                        </button>
                        {canEditMeal(entry) && <button className="nt-text-button" type="button" aria-label={`Edit ${entry.name}`}
                          onClick={() => editLoggedMeal(entry)}>Edit</button>}
                        <button className="nt-text-button" type="button" aria-label={`Delete ${entry.name}`}
                          onClick={() => openLoggedMeal(entry, true)}>Delete</button>
                      </div>
                      {entry.videoId && <RecipeVideo videoId={entry.videoId} />}
                      {entry.barcode && <a className="nt-muted" href={`https://world.openfoodfacts.org/product/${entry.barcode}`} target="_blank" rel="noreferrer">Open Food Facts</a>}
                    </li>
                  ))}
                </ul>}
              </section>
            );
          })}
        </div>
        {!diaryActivityBridge() && <p className="nt-muted nt-local-note">Your diary is saved on this device.
          {foodLibraryBridge() && " Your custom foods and recipes sync privately with your account."}</p>}
      </>}

      <MealActions open={openLogger} hidden={!!picker} opening={openingMeal}
        coachingOffer={features.coachingOffer && view === "Diary" && !picker && !modalMeal && !editingTargets} />
      {mealDialogs}
      {editingTargets && <TargetsEditor targets={diary.targets} editable={canEditTargets} close={() => setEditingTargets(false)}
        save={(targets) => {
          let changed: string[] = [];
          const err = changeDiary(current => {
            const next = { ...current.targets, fiber: targets.fiber,
              ...(canEditTargets && { calories: targets.calories, protein: targets.protein }) };
            changed = (["calories", "protein", "fiber"] as const).filter(k => current.targets[k] !== next[k]);
            return changed.length ? { ...current, targets: next } : current;
          });
          if (!err && canEditTargets) publishNativeTargets(targets.calories, targets.protein);
          if (!err && changed.length) publishNativeEvent("nutrition.diary_targets_edited",
            { changed_fields: changed, surface: "diary", action_id: crypto.randomUUID() }, "targets", day);
          return err;
        }} />}
    </div>
  );
}
