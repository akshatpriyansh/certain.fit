import { useEffect, useState, type FormEvent } from "react";
import { ArrowDownRight, ArrowUpRight, Barcode, BookOpen, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Coffee, ExternalLink, Flame, Leaf, Play, Plus, SlidersHorizontal, Soup, Sun } from "lucide-react";
import { useLocation, useSearchParams } from "react-router-dom";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { loadCatalog } from "./nutrition/catalog";
import { publishNativeEvent } from "./app-host";
import {
  classifyMealLink, formatTime12h, makeCoachMealDiaryEntry, resolveCoachNutritionDay, visibleMealSlotsForDay,
  type CoachMealLink, type CoachNutritionEnvelope, type CoachPlanMeal,
} from "./nutrition/coach-plan";
import { FoodPicker, RecipeVideo } from "./nutrition/FoodPicker";
import {
  blankDay, dayKey, daysFrom, formatDay, isDayKey, macros, makeFoodEntry, makeRecipeEntry, mealSlots,
  nutrientInfo, nutrientReading, number, otherNutrients, withEntry,
  type Diary, type DiaryEntry, type Food, type MealSlot, type Nutrient, type Nutrients, type Recipe,
} from "./nutrition/model";
import { dailyValuesUrl, lowThreshold, minimumCompleteDays, nutrientTrends, trendWindow } from "./nutrition/trends";
import type { ChangeDiary } from "./nutrition/use-diary";

type Props = { diary: Diary; changeDiary: ChangeDiary; coachPlan?: CoachNutritionEnvelope | null };
type Panel = "Diary" | "Nutrients";

const mealIcons = { Breakfast: Coffee, Lunch: Sun, Dinner: Soup, Snack: Leaf };
const macroClass = { protein: "nt-protein", carbs: "nt-carbs", fat: "nt-fat" };

function useCatalog() {
  const [foods, setFoods] = useState<Food[]>([]);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    loadCatalog().then((items) => {
      if (active) setFoods(items);
    }).catch(() => {
      if (active) setError("The food catalogue couldn't load. Try again or enter food manually.");
    }).finally(() => {
      if (active) setPending(false);
    });
    return () => { active = false; };
  }, [attempt]);
  return { foods, loading: pending, error, retry: () => { setError(""); setPending(true); setAttempt((n) => n + 1); } };
}

function readingLabel(rows: Nutrients[], key: Nutrient) {
  const reading = nutrientReading(rows, key);
  return reading.amount === undefined ? "—" :
    `${!reading.complete ? "≥ " : ""}${number(reading.amount, 2)} ${nutrientInfo[key].unit}`;
}

function NutritionSummary({ entries, targets }: { entries: DiaryEntry[]; targets: Diary["targets"] }) {
  const rows = entries.map((entry) => entry.nutrients);
  const calories = rows.reduce((total, row) => total + row.calories, 0);
  const protein = nutrientReading(rows, "protein");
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
          <div className="nt-ring-copy"><strong>{number(calories, 0)}</strong><span>kcal logged</span></div>
        </div>
        <div>
          <p className="nt-kicker"><Flame size={15} aria-hidden="true" /> Daily energy</p>
          <h2>{remaining > 0 ? `${number(remaining, 0)} kcal left` : remaining < 0 ? `${number(-remaining, 0)} kcal over target` : "At your calorie target"}</h2>
          <p className="nt-muted">Target: {number(targets.calories, 0)} kcal</p>
        </div>
      </div>
      <dl className="nt-macros">
        {macros.map((key) => {
          const macroTarget = key === "protein" ? targets.protein : key === "carbs" ? targets.carbs : targets.fat;
          const reading = nutrientReading(rows, key);
          return (
            <div className={macroClass[key]} key={key}>
              <dt><span />{nutrientInfo[key].label}</dt>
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
        <p className="nt-muted">{completedDays} of {trendWindow} days logged. “Low” means an average below {Math.round(lowThreshold * 100)}% of the <a href={dailyValuesUrl} target="_blank" rel="noreferrer">FDA Daily Value</a> across at least {minimumCompleteDays} days with data. This is a general food-log signal, not a diagnosis or a personal requirement.</p>
      </section>
    </div>
  );
}

function TargetsEditor({ targets, close, save }: { targets: Diary["targets"]; close: () => void; save: (value: Diary["targets"]) => string | null }) {
  const [error, setError] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const result = save({ calories: Number(data.get("calories")), protein: Number(data.get("protein")) });
    if (result) setError(result);
    else close();
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="nt-dialog">
        <DialogTitle>Daily targets</DialogTitle>
        <DialogDescription>Enter the targets you use for your diary.</DialogDescription>
        <form className="nt-stack" onSubmit={submit}>
          <label className="nt-field">Calories (kcal)<input type="number" name="calories" min={1} max={10000} step={1} defaultValue={targets.calories} required /></label>
          <label className="nt-field">Protein (g)<input type="number" name="protein" min={1} max={1000} step={1} defaultValue={targets.protein} required /></label>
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

export default function Nutrition({ diary, changeDiary, coachPlan = null }: Props) {
  const catalog = useCatalog();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const [view, setView] = useState<Panel>("Diary");
  const [picker, setPicker] = useState<{ slot: MealSlot; mode: "Foods" | "Recipes" | "Barcode" }>();
  const [editingTargets, setEditingTargets] = useState(false);
  const [expandedSlots, setExpandedSlots] = useState<Partial<Record<MealSlot, boolean>>>({});
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const selected = params.get("day");
  const today = dayKey();
  const day = isDayKey(selected) ? selected : today;
  const data = diary.days[day] ?? blankDay;
  const coachDay = resolveCoachNutritionDay(coachPlan, day);
  const activeSlots = visibleMealSlotsForDay(coachDay, data.entries);
  const defaultPickerSlot: MealSlot = activeSlots[0] ?? "Lunch";
  const transferred = location.state?.mealAdded as { day?: string; name?: string } | null;
  const transferMessage = transferred?.day === day && typeof transferred.name === "string" ? `${transferred.name} added to this day's diary.` : "";
  const alertCount = nutrientTrends(diary.days, day > today ? today : day).metrics.filter((item) => item.low).length;

  function toggleSlotExpanded(slot: MealSlot, slotMeals: CoachPlanMeal[]) {
    setExpandedSlots((prev) => {
      const nextOpen = !prev[slot];
      if (nextOpen && slotMeals[0]) {
        const m = slotMeals[0];
        publishNativeEvent(
          "nutrition.meal_opened",
          { day, slot, meal_name: m.name, kcal: m.totals.kcal },
          "coach_meal",
          m.meal_id,
        );
      }
      return { ...prev, [slot]: nextOpen };
    });
  }

  function isCoachMealLogged(meal: CoachPlanMeal): boolean {
    return data.entries.some((e) => e.plannedMeal === meal.meal_id || e.id === `coach-${meal.meal_id}`);
  }

  function toggleCoachMealLogged(meal: CoachPlanMeal) {
    const currentlyLogged = isCoachMealLogged(meal);
    if (currentlyLogged) {
      const err = changeDiary((current) => ({
        ...current,
        days: {
          ...current.days,
          [day]: {
            complete: false,
            entries: (current.days[day]?.entries ?? []).filter(
              (e) => e.plannedMeal !== meal.meal_id && e.id !== `coach-${meal.meal_id}`,
            ),
          },
        },
      }));
      if (err) setError(err);
      else {
        setError("");
        setStatus(`${meal.name} unchecked.`);
        publishNativeEvent(
          "nutrition.meal_uncompleted",
          { day, slot: meal.slot, meal_name: meal.name, kcal: meal.totals.kcal },
          "coach_meal",
          meal.meal_id,
        );
      }
    } else {
      const entry = makeCoachMealDiaryEntry(meal);
      const err = changeDiary((current) => withEntry(current, day, entry));
      if (err) setError(err);
      else {
        setError("");
        setStatus(`${meal.name} logged to ${meal.slot.toLowerCase()}.`);
        publishNativeEvent(
          "nutrition.meal_completed",
          { day, slot: meal.slot, meal_name: meal.name, kcal: meal.totals.kcal },
          "coach_meal",
          meal.meal_id,
        );
      }
    }
  }

  function selectDay(next: string) {
    if (!isDayKey(next)) return;
    const updated = new URLSearchParams(params);
    updated.set("day", next);
    setParams(updated, { replace: true });
    setError("");
    setStatus("");
  }

  function addEntry(entry: DiaryEntry) {
    const result = changeDiary((current) => withEntry(current, day, entry));
    if (!result) {
      setStatus(`${entry.name} added to ${entry.slot.toLowerCase()}.`);
      publishNativeEvent(
        "nutrition.diary_food_added",
        {
          day,
          slot: entry.slot,
          name: entry.name,
          portion: entry.portion,
          calories: Math.round(entry.nutrients.calories || 0),
          protein_g: Math.round((entry.nutrients.protein || 0) * 10) / 10,
          carbs_g: Math.round((entry.nutrients.carbs || 0) * 10) / 10,
          fat_g: Math.round((entry.nutrients.fat || 0) * 10) / 10,
        },
        "diary_entry",
        entry.id,
      );
    }
    return result;
  }

  return (
    <div className="nt-page">
      <header className="nt-page-head">
        <div><p className="ca-kicker">Food diary</p><h1>Nutrition</h1></div>
        <button className="nt-icon-button" type="button" onClick={() => setEditingTargets(true)} aria-label="Edit daily targets"><SlidersHorizontal size={19} aria-hidden="true" /></button>
      </header>

      <div className="nt-date-bar">
        <button className="nt-icon-button" type="button" aria-label="Previous day" onClick={() => selectDay(daysFrom(day, -1))}><ChevronLeft size={18} aria-hidden="true" /></button>
        <label className="nt-date" aria-label="Diary date"><CalendarDays size={16} aria-hidden="true" />
          <span>{day === today ? "Today" : formatDay(day)}</span>
          <input type="date" aria-label="Diary date" value={day} onChange={(event) => selectDay(event.currentTarget.value)} />
        </label>
        <button className="nt-icon-button" type="button" aria-label="Next day" onClick={() => selectDay(daysFrom(day, 1))}><ChevronRight size={18} aria-hidden="true" /></button>
      </div>

      <NutritionSummary entries={data.entries} targets={diary.targets} />
      {view === "Diary" && alertCount > 0 && (
        <button type="button" className="nt-trend-alert" onClick={() => setView("Nutrients")}>
          <ArrowDownRight size={17} aria-hidden="true" />
          {alertCount} {alertCount === 1 ? "nutrient" : "nutrients"} trending low in your log
          <ChevronRight className="nt-alert-arrow" size={16} aria-hidden="true" />
        </button>
      )}
      <div className="nt-switch" role="group" aria-label="Nutrition view">
        {(["Diary", "Nutrients"] as const).map((item) => <button key={item} type="button" aria-pressed={view === item} onClick={() => setView(item)}>{item}</button>)}
      </div>
      {(status || transferMessage) && <p className="nt-notice" role="status">{status || transferMessage}</p>}
      {error && <p className="nt-error" role="alert">{error}</p>}

      {view === "Nutrients" ? <NutrientBreakdown diary={diary} day={day} entries={data.entries} /> : <>
        <div className="nt-diary-toolbar">
          <div>
            <h2>Meals</h2>
            {coachDay && (
              <p className="nt-plan-kicker">
                {coachPlan?.planTitle || "Coach meal plan"}
                {coachDay.template_name && (coachDay.template_count ?? 1) > 1 ? ` · ${coachDay.template_name}` : ""}
              </p>
            )}
          </div>
          <div className="nt-actions">
            <button type="button" className="nt-chip" onClick={() => setPicker({ slot: defaultPickerSlot, mode: "Recipes" })}><BookOpen size={16} aria-hidden="true" /> Recipes</button>
            <button type="button" className="nt-chip" onClick={() => setPicker({ slot: defaultPickerSlot, mode: "Barcode" })}><Barcode size={17} aria-hidden="true" /> Scan</button>
          </div>
        </div>

        {coachPlan?.mealsText && (
          <details className="nt-disclosure nt-coach-guidance">
            <summary>
              <span>Coach nutrition guidance</span>
              <span>Read <ChevronRight size={15} aria-hidden="true" /></span>
            </summary>
            <p>{coachPlan.mealsText}</p>
          </details>
        )}

        <div className="nt-meal-grid">
          {activeSlots.map((slot) => {
            const Icon = mealIcons[slot];
            const slotPlanMeals = coachDay ? coachDay.meals.filter((m) => m.slot === slot) : [];
            const hasCoachMeal = slotPlanMeals.length > 0;
            const isExpanded = Boolean(expandedSlots[slot]);
            const entries = data.entries.filter((entry) => entry.slot === slot);
            const manualEntries = hasCoachMeal
              ? entries.filter((entry) => !slotPlanMeals.some((m) => entry.plannedMeal === m.meal_id || entry.id === `coach-${m.meal_id}`))
              : entries;
            const loggedKcal = Math.round(entries.reduce((total, entry) => total + entry.nutrients.calories, 0));
            const plannedKcal = slotPlanMeals.reduce((sum, m) => sum + m.totals.kcal, 0);
            const firstTime = formatTime12h(slotPlanMeals[0]?.time);

            return (
              <section className={`nt-panel nt-meal ${hasCoachMeal ? "nt-meal-coached" : ""}`} key={slot} aria-label={slot}>
                <div className="nt-meal-title">
                  {hasCoachMeal ? (
                    <button
                      type="button"
                      className="nt-slot-trigger"
                      aria-expanded={isExpanded}
                      onClick={() => toggleSlotExpanded(slot, slotPlanMeals)}
                    >
                      <span className="nt-icon"><Icon size={18} aria-hidden="true" /></span>
                      <div className="nt-slot-heading">
                        <div className="nt-slot-eyebrow">
                          <h3>{slot}</h3>
                          {firstTime && <span className="nt-slot-time">{firstTime}</span>}
                        </div>
                        <span className="nt-slot-subtitle">
                          {slotPlanMeals.map((m) => m.name).join(" + ")}
                        </span>
                        <span className="nt-slot-meta">
                          {loggedKcal > 0 ? `${number(loggedKcal, 0)} kcal logged · ` : ""}
                          Plan {number(plannedKcal, 0)} kcal · {Math.round(slotPlanMeals.reduce((s, m) => s + m.totals.protein_g, 0))}g P
                        </span>
                      </div>
                      <span className="nt-slot-chevron" aria-hidden="true">
                        {isExpanded ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
                      </span>
                    </button>
                  ) : (
                    <>
                      <span className="nt-icon"><Icon size={18} aria-hidden="true" /></span>
                      <div><h3>{slot}</h3><span>{number(loggedKcal, 0)} kcal</span></div>
                    </>
                  )}

                  <div className="nt-slot-actions">
                    {slotPlanMeals.length === 1 && (
                      <button
                        type="button"
                        className={`nt-log-plan-btn ${isCoachMealLogged(slotPlanMeals[0]) ? "is-logged" : ""}`}
                        onClick={() => toggleCoachMealLogged(slotPlanMeals[0])}
                        aria-pressed={isCoachMealLogged(slotPlanMeals[0])}
                        aria-label={isCoachMealLogged(slotPlanMeals[0]) ? `Uncheck ${slotPlanMeals[0].name}` : `Log ${slotPlanMeals[0].name}`}
                      >
                        {isCoachMealLogged(slotPlanMeals[0]) ? <><Check size={15} aria-hidden="true" /> Logged</> : "Log"}
                      </button>
                    )}
                    <button type="button" className="nt-add" aria-label={`Add food to ${slot.toLowerCase()}`} onClick={() => setPicker({ slot, mode: "Foods" })}><Plus size={19} aria-hidden="true" /></button>
                  </div>
                </div>

                {hasCoachMeal && isExpanded && (
                  <div className="nt-coach-drawer">
                    {slotPlanMeals.map((meal) => {
                      const logged = isCoachMealLogged(meal);
                      const mealTime = formatTime12h(meal.time);
                      return (
                        <div className="nt-coach-meal-block" key={meal.meal_id}>
                          <div className="nt-coach-meal-head">
                            <div>
                              <strong>{meal.name}</strong>
                              <small>
                                {mealTime ? `${mealTime} · ` : ""}
                                {meal.totals.kcal} kcal · {Math.round(meal.totals.protein_g)}g P · {Math.round(meal.totals.carbs_g)}g C · {Math.round(meal.totals.fat_g)}g F
                                {meal.totals.fiber_g != null ? ` · ${number(meal.totals.fiber_g, 1)}g Fibre` : ""}
                              </small>
                            </div>
                            {slotPlanMeals.length > 1 && (
                              <button
                                type="button"
                                className={`nt-log-plan-btn ${logged ? "is-logged" : ""}`}
                                onClick={() => toggleCoachMealLogged(meal)}
                                aria-pressed={logged}
                              >
                                {logged ? <><Check size={14} aria-hidden="true" /> Logged</> : "Log meal"}
                              </button>
                            )}
                          </div>

                          {meal.items && meal.items.length > 0 ? (
                            <ul className="nt-coach-items" role="list">
                              {meal.items.map((item, idx) => (
                                <li key={`${meal.meal_id}-item-${idx}`}>
                                  <div className="nt-coach-item-row">
                                    <span>
                                      {item.display}
                                      {item.kind === "recipe" ? (
                                        <em className="nt-state-badge is-recipe">Recipe</em>
                                      ) : item.state ? (
                                        <em className="nt-state-badge">{item.state}</em>
                                      ) : null}
                                    </span>
                                    <span>{Math.round(item.kcal)} kcal</span>
                                  </div>
                                  {item.components && item.components.length > 0 && (
                                    <ul className="nt-coach-subitems" role="list">
                                      {item.components.map((comp, cIdx) => (
                                        <li key={`${meal.meal_id}-comp-${idx}-${cIdx}`}>
                                          <span>↳ {comp.display}</span>
                                          {comp.kcal != null && <span>{Math.round(comp.kcal)} kcal</span>}
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </li>
                              ))}
                            </ul>
                          ) : meal.portions && meal.portions.length > 0 ? (
                            <ul className="nt-coach-items" role="list">
                              {meal.portions.map((portion, pIdx) => (
                                <li key={`${meal.meal_id}-portion-${pIdx}`}>
                                  <div className="nt-coach-item-row"><span>{portion}</span></div>
                                </li>
                              ))}
                            </ul>
                          ) : null}

                          {meal.links.length > 0 && (
                            <div className="nt-embed-list">
                              {meal.links.map((lnk, lIdx) => (
                                <EmbeddedMealLink key={`${meal.meal_id}-lnk-${lIdx}`} link={lnk} meal={meal} day={day} />
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {manualEntries.length > 0 && <ul className="nt-log" role="list">
                  {manualEntries.map((entry) => (
                    <li key={entry.id}>
                      <div className="nt-log-row">
                        <div><strong>{entry.name}</strong><small>{entry.portion} · {number(entry.nutrients.calories, 0)} kcal</small></div>
                        <button className="nt-text-button" type="button" aria-label={`Remove ${entry.name}`} onClick={() => {
                          const result = changeDiary((current) => ({
                            ...current,
                            days: { ...current.days, [day]: { complete: false, entries: (current.days[day]?.entries ?? []).filter(({ id }) => id !== entry.id) } },
                          }));
                          if (result) setError(result);
                          else {
                            setError("");
                            setStatus(`${entry.name} removed.`);
                            publishNativeEvent(
                              "nutrition.diary_food_removed",
                              { day, slot: entry.slot, name: entry.name, calories: Math.round(entry.nutrients.calories || 0) },
                              "diary_entry",
                              entry.id,
                            );
                          }
                        }}>Remove</button>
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
        <p className="nt-muted nt-local-note">Your diary is saved on this device.</p>
      </>}

      {picker && <FoodPicker catalog={catalog} recipes={diary.recipes} initialMode={picker.mode} initialSlot={picker.slot} availableSlots={activeSlots}
        close={() => setPicker(undefined)} addFood={(food, amount, slot) => addEntry(makeFoodEntry(food, amount, slot))}
        addRecipe={(recipe, servings, slot) => addEntry(makeRecipeEntry(recipe, servings, slot))}
        saveRecipe={(recipe) => {
          const err = changeDiary((current) => ({ ...current, recipes: current.recipes.some(({ id }) => id === recipe.id)
            ? current.recipes.map((item) => item.id === recipe.id ? recipe : item) : [...current.recipes, recipe] }));
          if (!err) publishNativeEvent("nutrition.recipe_saved", { name: recipe.name, servings: recipe.servings }, "recipe", recipe.id);
          return err;
        }} />}
      {editingTargets && <TargetsEditor targets={diary.targets} close={() => setEditingTargets(false)}
        save={(targets) => {
          const err = changeDiary((current) => ({ ...current, targets }));
          if (!err) publishNativeEvent("nutrition.diary_targets_edited", { calories: targets.calories, protein: targets.protein, fat: targets.fat ?? null, carbs: targets.carbs ?? null }, "targets", day);
          return err;
        }} />}
    </div>
  );
}
