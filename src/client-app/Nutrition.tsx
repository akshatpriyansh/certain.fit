import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, BookOpen, CalendarDays, Check, ChefHat, ChevronLeft, ChevronRight, Clock, Coffee, Copy, ExternalLink, Flame, Leaf, Play, Plus, Share2, ShoppingBag, SlidersHorizontal, Soup, Sun, Utensils } from "lucide-react";
import { useLocation, useSearchParams } from "react-router-dom";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { loadCatalog, watchCatalog } from "./nutrition/catalog-cache";
import { rememberFood, savePersonalRecipe } from "./nutrition/food-library";
import { resumeDiscoveries } from "./nutrition/food-resolution";
import { type DiaryDestination, foodLibraryBridge, listenForDiaryDestination, memberFeatures, openMealFeedback, publishNativeEvent, publishNativeTargets } from "./app-host";
import bowlImage from "./nutrition/assets/meal-bowl.webp";
import {
  approxWeightMass, buildWeeklyShoppingList, classifyMealLink, cleanIngredientName, flattenMealIngredients,
  formatCompactWeight, formatTime12h, macroCalorieShares, makeCoachMealDiaryEntry, matchesPlannedMeal, mealAttribution, mealLogState, mondayOfWeek,
  parseRecipeSteps, resolveCoachNutritionDay, visibleMealSlotsForDay,
  type CoachMealItem, type CoachMealLink, type CoachNutritionEnvelope, type CoachPlanMeal, type WeeklyShoppingItem,
} from "./nutrition/coach-plan";
import { RecipeIcon, RecipeVideo } from "./nutrition/FoodPicker";
import { IngredientNutrition, NutritionLine } from "./nutrition/IngredientNutrition";
import MealLogger, { MealActions, type LoggerMode } from "./nutrition/MealLogger";
import { mealEntry } from "./nutrition/meal-input";
import { MealSheet } from "./nutrition/MealSheet";
import { mealCardLook, mealCardTheme } from "./nutrition/meal-card";
import {
  blankDay, dayKey, daysFrom, formatDay, ingredientPortion, isDayKey, macros, mealSlots,
  nutrientInfo, nutrientReading, number, otherNutrients, reviseEntry, withEntry,
  type Diary, type DiaryEntry, type Food, type MealSlot, type Nutrient, type Nutrients, type Recipe,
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
const macroClass = { protein: "nt-protein", carbs: "nt-carbs", fat: "nt-fat" };
const showsBowl = (name: string) => /\b(bowl|rice|pulao|khichdi|biryani)\b/i.test(name);

function QuickMealCard({ actionTitle, onClick }: { actionTitle: string; onClick: () => void }) {
  const [date, setDate] = useState(() => dayKey());
  useEffect(() => {
    const refresh = () => setDate(dayKey());
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  const theme = mealCardTheme(typeof document === "undefined" ? "" :
    document.documentElement.style.getPropertyValue("--certain-ios-accent"));
  return (
    <button type="button" className="nt-quick-meal" data-theme={theme} onClick={onClick}>
      <span className="nt-quick-copy">
        <span>Log a quick meal</span>
        <span className="nt-quick-action" aria-hidden="true">{actionTitle}<ArrowRight size={16} /></span>
      </span>
      <span aria-hidden="true" style={{ backgroundPositionX: `${mealCardLook(date, theme) * 20}%` }} />
    </button>
  );
}

function PlannedMealButton({ meal, entries, onOpen, onLog }: {
  meal: CoachPlanMeal;
  entries: DiaryEntry[];
  onOpen: () => void;
  onLog?: () => void;
}) {
  const state = mealLogState(entries, meal);
  const log = state === "Planned" && onLog;
  const Icon = mealIcons[meal.slot];
  const detail = [meal.slot, formatTime12h(meal.time), `${meal.totals.kcal} kcal`].filter(Boolean).join(" · ");
  return (
    <button type="button" className="nt-slot-trigger" onClick={log || onOpen}
      aria-label={onLog ? `${log ? "Log" : "Review"} ${meal.name}` : undefined}>
      <span className={`nt-icon ${state === "Logged" ? "is-ate-planned" : ""}`}>
        {showsBowl(meal.name) ? <img src={bowlImage} alt="" /> : <Icon size={18} aria-hidden="true" />}
      </span>
      <span className="nt-slot-heading">
        <span className="nt-meal-headline">{meal.name}</span>
        <span className="nt-muted">{detail}</span>
        {state === "Swapped" && <span className="nt-muted">Logged: {entries
          .filter(e => e.plannedMeal === `offplan:${meal.meal_id}`).map(e => e.name).join(", ")}</span>}
      </span>
      <span className="nt-meal-status" data-state={state}>
        {state === "Logged" && <Check size={12} aria-hidden="true" />}
        {log ? <><Plus size={14} aria-hidden="true" />Log</> : state}
      </span>
    </button>
  );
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

function readingLabel(rows: Nutrients[], key: Nutrient) {
  const reading = nutrientReading(rows, key);
  return reading.amount === undefined ? "—" :
    `${!reading.complete ? "≥ " : ""}${number(reading.amount, 2)} ${nutrientInfo[key].unit}`;
}

function NutritionSummary({ entries, targets }: { entries: DiaryEntry[]; targets: Diary["targets"] }) {
  const rows = entries.map((entry) => entry.nutrients);
  const calories = rows.reduce((total, row) => total + row.calories, 0);
  const percentage = Math.min(1, calories / targets.calories);
  const remaining = Math.round(targets.calories - calories);
  return (
    <section className="nt-summary" aria-label="Daily nutrition summary">
      <div className="nt-summary-main">
        <div className="nt-calorie-ring">
          <svg viewBox="0 0 124 124" aria-hidden="true">
            <circle className="nt-ring-track" cx="62" cy="62" r="52" />
            <circle className="nt-ring-fill" cx="62" cy="62" r="52" pathLength={100} strokeDasharray={`${percentage * 100} 100`} />
          </svg>
          <div className="nt-ring-copy">
            <strong>{number(calories, 0)}</strong>
            <span>kcal logged</span>
          </div>
        </div>
        <div>
          <p className="nt-kicker"><Flame size={15} aria-hidden="true" /> Daily energy</p>
          <h2>
            {remaining > 0 ? `${number(remaining, 0)} kcal left` : remaining < 0 ? `${number(-remaining, 0)} kcal over target` : "At your calorie target"}
          </h2>
          <p className="nt-muted">Target: {number(targets.calories, 0)} kcal</p>
        </div>
      </div>
      <dl className="nt-macros">
        {macros.map((key) => {
          const macroTarget = key === "protein" ? targets.protein : key === "carbs" ? targets.carbs : targets.fat;
          const reading = nutrientReading(rows, key);
          return (
            <div className={macroClass[key]} key={key}>
              <dt>{nutrientInfo[key].label}</dt>
              <dd>{!rows.length ? "0 g" : readingLabel(rows, key)}</dd>
              {macroTarget !== undefined && <>
                <span className="nt-muted">of {number(macroTarget)} g</span>
                <progress max={Math.max(1, macroTarget)} value={Math.min(Math.max(1, macroTarget), reading.amount ?? 0)} aria-label={`Logged ${nutrientInfo[key].label.toLowerCase()} against target`} />
              </>}
            </div>
          );
        })}
      </dl>
    </section>
  );
}

function NutrientBreakdown({ diary, day, entries }: { diary: Diary; day: string; entries: DiaryEntry[] }) {
  const rows = entries.map((entry) => entry.nutrients);
  const { completedDays, metrics } = nutrientTrends(diary.days, day > dayKey() ? dayKey() : day);
  const lows = metrics.filter((metric) => metric.low);
  const anyAverage = metrics.some((metric) => metric.average !== undefined);
  return (
    <div className="nt-stack nt-nutrients">
      <section className="nt-panel">
        <h2>Daily breakdown</h2>
        <p className="nt-muted">Amounts from the foods you logged. “≥” means some labels didn’t report that nutrient.</p>
        <dl className="nt-readings">
          {(["calories", ...macros, ...otherNutrients, ...metrics.map(({ key }) => key)] as Nutrient[]).map((key) => (
            <div key={key}><dt>{nutrientInfo[key].label}</dt><dd>{readingLabel(rows, key)}</dd></div>
          ))}
        </dl>
      </section>

      <section className="nt-panel nt-trends">
        <p className="nt-kicker"><ArrowDownRight size={16} aria-hidden="true" /> Last {trendWindow} days</p>
        <h2>Micronutrient trends</h2>
        {lows.length > 0 ? <p className="nt-notice" role="status">{lows.length} {lows.length === 1 ? "nutrient is" : "nutrients are"} trending low in your food log.</p>
          : anyAverage ? <p className="nt-muted">No low trends in nutrients with enough data.</p>
            : <p className="nt-muted">Log food on at least {minimumCompleteDays} days to see trends. We skip days with missing values for that nutrient.</p>}
        <div className="nt-trend-list">
          {metrics.map((metric) => (
            <details className="nt-disclosure" key={metric.key}>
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
    if (!editable) return;
    const data = new FormData(event.currentTarget);
    const result = save({ calories: Number(data.get("calories")), protein: Number(data.get("protein")) });
    if (result) setError(result);
    else close();
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="nt-dialog">
        <DialogTitle>Daily targets</DialogTitle>
        <DialogDescription>{editable ? "Enter the targets you use for your diary." :
          "Your coach now manages these targets. You can review this draft, but it can no longer be saved. Close to continue."}</DialogDescription>
        <form className="nt-stack" onSubmit={submit}>
          <label className="nt-field">Calories (kcal)<input type="number" name="calories" min={1} max={10000} step={1} defaultValue={targets.calories} readOnly={!editable} required /></label>
          <label className="nt-field">Protein (g)<input type="number" name="protein" min={1} max={1000} step={1} defaultValue={targets.protein} readOnly={!editable} required /></label>
          {error && <p className="nt-error" role="alert">{error}</p>}
          <button type="submit" className="ca-button" disabled={!editable}>Save targets</button>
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
      { day, slot: meal.slot, meal_name: meal.name, url: info.url, host: info.host, mode },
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
        <strong>{item.label ?? item.food.name}</strong> · {ingredientPortion(item, meal.servings)}
        <IngredientNutrition food={item.food} amount={item.amount / meal.servings} />
      </li>
    ))}
  </ul>;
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
              <div><strong>{sw.name}</strong><small>{sw.portion} · {number(sw.nutrients.calories, 0)} kcal</small></div>
            </div>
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
              onClick={() => setModalTab(tab)}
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

        {onFeedback && <button type="button" className="nt-feedback-link" aria-label="Give meal feedback" onClick={onFeedback}>
          This meal isn’t working for me <ChevronRight size={16} aria-hidden="true" />
        </button>}
    </MealSheet>
  );
}

function WeeklyShoppingPanel({
  coachPlan,
  diary,
  day,
}: {
  coachPlan: CoachNutritionEnvelope | null;
  diary: Diary;
  day: string;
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
    setCheckedKeys((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }

  async function shareOrCopyList() {
    const header = `Kitchen List (${formatDay(monday)} – ${formatDay(sunday)})`;
    const lines = items.map((it) => `${checkedKeys.includes(it.key) ? "✓" : "•"} ${it.name}: ${it.quantityLabel}`);
    const text = `${header}\n${lines.join("\n")}`;
    publishNativeEvent("nutrition.shopping_list_shared", { monday, items_count: items.length }, "shopping_list", monday);
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({ title: header, text });
        return;
      } catch {
        // User cancelled share sheet or unavailable
      }
    }
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      setCopiedNotice("Copied weekly list to clipboard.");
      setTimeout(() => setCopiedNotice(""), 2500);
    }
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

export default function Nutrition({ diary, changeDiary, coachPlan = null, onCloseMealSheet }: Props) {
  const catalog = useCatalog(diary.personalFoods);
  const library = useFoodLibrarySync(changeDiary);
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
  const [picker, setPicker] = useState<{ slot: MealSlot; mode: LoggerMode; offplanTag?: string; entry?: DiaryEntry }>();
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
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const selected = features.mealSheet ? destination?.day ?? null : selection?.day ?? params.get("day");
  const today = dayKey();
  const day = isDayKey(selected) ? selected : today;
  const data = diary.days[day] ?? blankDay;
  const coachDay = resolveCoachNutritionDay(coachPlan, day);
  const isCoachMode = Boolean(coachDay && coachDay.meals.length > 0);
  const activeSlots = visibleMealSlotsForDay(coachDay, data.entries);
  const hour = new Date().getHours();
  const preferred: MealSlot = hour < 11 ? "Breakfast" : hour < 15 ? "Lunch" : hour < 18 ? "Snack" : "Dinner";
  const defaultPickerSlot = activeSlots.includes(preferred) ? preferred : activeSlots[0] ?? "Lunch";
  const requestedMeal = destination?.mealID && isDayKey(destination.day) && destination.planVersion !== undefined &&
    coachPlan?.version === destination.planVersion
    ? resolveCoachNutritionDay(coachPlan, destination.day)?.meals.find(meal => meal.meal_id === destination.mealID)
    : undefined;
  const requestedID = requestedMeal?.meal_id;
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
    publishNativeEvent("nutrition.meal_opened", { day, slot: meal.slot, meal_name: meal.name }, "coach_meal", meal.meal_id);
  }

  function openLogger(mode: LoggerMode, slot = defaultPickerSlot) {
    setSelection(undefined);
    setError("");
    setPicker({ slot, mode });
  }

  function openLoggedMeal(item: DiaryEntry, confirmDelete = false) {
    setError("");
    setSelection({ kind: "entry", day, id: item.id, confirmDelete });
  }

  function editLoggedMeal(item: DiaryEntry) {
    setError("");
    if (selection?.kind === "entry" && selection.confirmDelete) openLoggedMeal(item);
    setPicker({ mode: "Describe", entry: item, slot: item.slot });
  }

  function deleteLoggedMeal(item: DiaryEntry) {
    const result = changeDiary(current => reviseEntry(current, day, item, null));
    setError(result ?? "");
    if (result) return;
    closeMeal();
    setStatus(`${item.name} deleted.`);
    publishNativeEvent("nutrition.diary_food_removed",
      { day, slot: item.slot, name: item.name, calories: Math.round(item.nutrients.calories) }, "diary_entry", item.id);
  }

  function togglePlannedMeal(meal: CoachPlanMeal) {
    const undo = mealLogState(data.entries, meal) === "Logged";
    const err = changeDiary(current => {
      const entries = (current.days[day]?.entries ?? []).filter(entry =>
        !matchesPlannedMeal(entry, meal) && (undo || entry.plannedMeal !== `offplan:${meal.meal_id}`));
      if (!undo) {
        const entry = makeCoachMealDiaryEntry(meal, coachPlan);
        if (entries.some(saved => saved.id === entry.id)) entry.id = crypto.randomUUID();
        entries.push(entry);
      }
      return { ...current, days: { ...current.days, [day]: { complete: false, entries } } };
    });
    setError(err ?? "");
    if (err) return;
    closeMeal();
    setStatus(undo ? `${meal.name} removed.` : `${meal.name} logged as planned.`);
    publishNativeEvent(undo ? "nutrition.meal_uncompleted" : "nutrition.meal_completed",
      { day, slot: meal.slot, meal_name: meal.name, kcal: meal.totals.kcal }, "coach_meal", meal.meal_id);
  }

  function selectDay(next: string) {
    if (!isDayKey(next)) return;
    const updated = new URLSearchParams(params);
    updated.set("day", next);
    setParams(updated, { replace: true });
    setError("");
    setStatus("");
  }

  function saveMeal(recipe: Recipe, slot: MealSlot, keep: boolean) {
    const { offplanTag, entry: editing } = picker;
    const replacing = coachDay?.meals.find(meal => `offplan:${meal.meal_id}` === offplanTag);
    if (offplanTag && (!replacing || !modalMeal)) return "Your plan changed. Reopen the meal before adding a swap.";
    const entry = mealEntry(recipe, slot);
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
    });
    if (!result) {
      setView("Diary");
      setStatus(`${taggedEntry.slot} ${editing ? "updated" : "saved"} · ${number(taggedEntry.nutrients.calories, 0)} kcal${keep ? " · Saved to Recipes" : ""}`);
      if (keep) publishNativeEvent("nutrition.recipe_saved", { servings: recipe.servings }, "recipe", recipe.id);
      publishNativeEvent(
        offplanTag ? "nutrition.offplan_swap_logged" : editing ? "nutrition.diary_food_edited" : "nutrition.diary_food_added",
        {
          day,
          slot: taggedEntry.slot,
          name: taggedEntry.name,
          portion: taggedEntry.portion,
          calories: Math.round(taggedEntry.nutrients.calories || 0),
          protein_g: Math.round((taggedEntry.nutrients.protein || 0) * 10) / 10,
          ...(taggedEntry.nutrients.carbs === undefined ? {} : { carbs_g: Math.round(taggedEntry.nutrients.carbs * 10) / 10 }),
          fat_g: Math.round((taggedEntry.nutrients.fat || 0) * 10) / 10,
        },
        offplanTag ? "coach_meal" : "diary_entry",
        editing?.id ?? taggedEntry.id,
      );
      if (offplanTag || editing) closeMeal();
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
            {quickMeals.map(meal => <PlannedMealButton key={meal.meal_id} meal={meal} entries={data.entries}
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
          <dl className="nt-readings">
            {(["calories", ...macros, ...otherNutrients] as Nutrient[]).filter(key => entry.nutrients[key] !== undefined)
              .map(key => <div key={key}><dt>{nutrientInfo[key].label}</dt><dd>{readingLabel([entry.nutrients], key)}</dd></div>)}
          </dl>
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
          swappedEntries={data.entries.filter(entry => entry.plannedMeal === `offplan:${modalMeal.meal_id}`)}
          onClose={closeMeal}
          error={error}
          onFeedback={features.mealFeedback ? () => openMealFeedback(day, modalMeal.meal_id) : undefined}
          onToggleAteAsPlanned={() => togglePlannedMeal(modalMeal)}
          onSwapOffPlan={() => {
            setPicker({ slot: modalMeal.slot, mode: "Describe", offplanTag: `offplan:${modalMeal.meal_id}` });
          }}
          onEditSwap={editLoggedMeal}
          onRemoveSwap={deleteLoggedMeal}
        />
      )}

      {picker && <MealLogger catalog={catalog} recipes={diary.recipes} initialMode={picker.mode} initialSlot={picker.slot}
        date={day === today ? "Today" : formatDay(day)} existing={picker.entry?.meal}
        slots={picker.offplanTag || picker.entry?.plannedMeal ? [picker.slot] : activeSlots}
        close={() => setPicker(undefined)} save={saveMeal}
        saveRecipe={(recipe) => {
          const err = changeDiary((current) => savePersonalRecipe(current, recipe));
          if (!err) publishNativeEvent("nutrition.recipe_saved", { name: recipe.name, servings: recipe.servings }, "recipe", recipe.id);
          return err;
        }} />}
    </>
  );
  if (features.mealSheet) {
    if (modalMeal) return mealDialogs;
    return <div className="nt-page nt-meal-placeholder">
      {!destination ? <p role="status">Opening meal…</p> :
        <p role="alert">Your plan has changed. Choose a meal from today’s plan.</p>}
      <button type="button" className="ca-button" onClick={onCloseMealSheet}>Back to Home</button>
    </div>;
  }

  return (
    <div className="nt-page">
      <header className="nt-page-head">
        <div><p className="nt-kicker">{day === today ? "Today · " : ""}{formatDay(day)}</p><h1>Nutrition</h1></div>
        <button className="nt-icon-button" type="button" aria-label="Choose diary date" aria-expanded={showDates}
          onClick={() => setShowDates(!showDates)}><CalendarDays size={18} aria-hidden="true" /></button>
        {canEditTargets && (
          <button className="nt-icon-button" type="button" onClick={() => setEditingTargets(true)} aria-label="Edit daily targets"><SlidersHorizontal size={19} aria-hidden="true" /></button>
        )}
      </header>

      {showDates && <div className="nt-date-bar">
        <button className="nt-icon-button" type="button" aria-label="Previous day" onClick={() => selectDay(daysFrom(day, -1))}><ChevronLeft size={18} aria-hidden="true" /></button>
        <label className="nt-date" aria-label="Diary date"><CalendarDays size={16} aria-hidden="true" />
          <span>{day === today ? "Today" : formatDay(day)}</span>
          <input type="date" aria-label="Diary date" value={day} onChange={(event) => selectDay(event.currentTarget.value)} />
        </label>
        <button className="nt-icon-button" type="button" aria-label="Next day" onClick={() => selectDay(daysFrom(day, 1))}><ChevronRight size={18} aria-hidden="true" /></button>
      </div>}

      {isCoachMode && <QuickMealCard actionTitle="Choose a meal" onClick={() => {
        setError("");
        setSelection({ kind: "quick", day, version: coachPlan?.version });
      }} />}
      <div className="nt-switch nt-switch-three" role="group" aria-label="Nutrition view">
        {(["Diary", "Shopping", "Nutrients"] as const).map((item) => (
          <button key={item} type="button" aria-pressed={view === item} onClick={() => setView(item)}>{item}</button>
        ))}
      </div>
      <NutritionSummary entries={data.entries} targets={diary.targets} />
      {view === "Diary" && alertCount > 0 && (
        <button type="button" className="nt-trend-alert" onClick={() => setView("Nutrients")}>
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
        <WeeklyShoppingPanel coachPlan={coachPlan} diary={diary} day={day} />
      ) : view === "Nutrients" ? (
        <>
          <p className="nt-muted">From logged meals only. Planned food is not counted until you log it.</p>
          <NutrientBreakdown diary={diary} day={day} entries={data.entries} />
        </>
      ) : <>
        {coachPlan && !coachDay && <p className="nt-muted">No coach meals scheduled for this date.</p>}
        <div className="nt-diary-toolbar">
            <h2>{coachDay ? "Your meals" : "Meals"}</h2>
            {isCoachMode && <span className="nt-muted">
              {coachDay.meals.filter(meal => mealLogState(data.entries, meal) !== "Planned").length} of {coachDay.meals.length} logged
            </span>}
        </div>
        <div className={isCoachMode ? "nt-meal-grid nt-planned-list" : "nt-meal-grid"}>
          {coachDay?.meals.map(meal => (
            <section className="nt-panel nt-meal nt-meal-coached" key={meal.meal_id} aria-label={meal.slot}>
              <PlannedMealButton meal={meal} entries={data.entries} onOpen={() => openMeal(meal)} />
            </section>
          ))}
          {activeSlots.map((slot) => {
            const Icon = mealIcons[slot];
            const entries = data.entries.filter(entry => entry.slot === slot && !coachDay?.meals.some(meal =>
              matchesPlannedMeal(entry, meal) || entry.plannedMeal === `offplan:${meal.meal_id}`));
            if (isCoachMode && !entries.length) return null;
            const loggedKcal = Math.round(entries.reduce((total, entry) => total + entry.nutrients.calories, 0));

            return (
              <section className="nt-panel nt-meal" key={slot} aria-label={slot}>
                <div className="nt-meal-title">
                  <span className="nt-icon"><Icon size={18} aria-hidden="true" /></span>
                  <div><h3>{isCoachMode ? `Other ${slot.toLowerCase()} entries` : slot}</h3><span>{number(loggedKcal, 0)} kcal</span></div>
                  <button type="button" className="nt-add" aria-label={`Add food to ${slot.toLowerCase()}`} onClick={() => openLogger("Describe", slot)}><Plus size={19} aria-hidden="true" /></button>
                </div>

                {entries.length > 0 && <ul className="nt-log" role="list">
                  {entries.map((entry) => (
                    <li key={entry.id}>
                      <div className="nt-log-row">
                        <button type="button" className="nt-entry-detail" onClick={() => openLoggedMeal(entry)}>
                          {entry.meal ? <span className="nt-recipe-label"><RecipeIcon recipe={entry.meal} />
                            <span><strong>{entry.name}</strong><small>{entry.portion} · {number(entry.nutrients.calories, 0)} kcal</small></span></span> :
                            <><strong>{entry.name}</strong><small>{entry.portion} · {number(entry.nutrients.calories, 0)} kcal</small></>}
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
        <p className="nt-muted nt-local-note">Your diary is saved on this device.
          {foodLibraryBridge() && " Your custom foods and recipes sync privately with your account."}</p>
      </>}

      <MealActions open={openLogger} hidden={!!picker} />
      {mealDialogs}
      {editingTargets && <TargetsEditor targets={diary.targets} editable={canEditTargets} close={() => setEditingTargets(false)}
        save={(targets) => {
          const err = changeDiary((current) => ({ ...current, targets: { ...current.targets, ...targets } }));
          if (!err) publishNativeTargets(targets.calories, targets.protein);
          if (!err) publishNativeEvent("nutrition.diary_targets_edited", { calories: targets.calories, protein: targets.protein, fat: targets.fat ?? null, carbs: targets.carbs ?? null }, "targets", day);
          return err;
        }} />}
    </div>
  );
}
