import { useEffect, useState, type FormEvent } from "react";
import { ArrowDownRight, ArrowUpRight, Barcode, BookOpen, CalendarDays, Check, ChefHat, ChevronLeft, ChevronRight, Clock, Coffee, Copy, ExternalLink, Flame, Leaf, Play, Plus, Share2, ShoppingBag, SlidersHorizontal, Soup, Sun, Utensils } from "lucide-react";
import { useLocation, useSearchParams } from "react-router-dom";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { loadCatalog } from "./nutrition/catalog";
import { publishNativeEvent } from "./app-host";
import {
  approxWeightMass, buildWeeklyShoppingList, classifyMealLink, cleanIngredientName, flattenMealIngredients,
  formatCompactWeight, formatScaledTotal, macroCalorieShares, makeCoachMealDiaryEntry, mondayOfWeek,
  parseRecipeSteps, resolveCoachNutritionDay, visibleMealSlotsForDay,
  type CoachMealItem, type CoachMealLink, type CoachNutritionEnvelope, type CoachPlanMeal, type WeeklyShoppingItem,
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
type Panel = "Diary" | "Shopping" | "Nutrients";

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

function NutritionSummary({ entries, targets, isCoachPlan = false }: { entries: DiaryEntry[]; targets: Diary["targets"]; isCoachPlan?: boolean }) {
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
            <span>{isCoachPlan ? "kcal plan" : "kcal logged"}</span>
          </div>
        </div>
        <div>
          <p className="nt-kicker"><Flame size={15} aria-hidden="true" /> Daily energy</p>
          <h2>
            {isCoachPlan
              ? `${number(calories, 0)} kcal daily plan`
              : remaining > 0 ? `${number(remaining, 0)} kcal left` : remaining < 0 ? `${number(-remaining, 0)} kcal over target` : "At your calorie target"}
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

function CoachMealModal({
  slot,
  meals,
  day,
  isAteAsPlanned,
  swappedEntries,
  onClose,
  onToggleAteAsPlanned,
  onSwapOffPlan,
  onRemoveSwap,
}: {
  slot: MealSlot;
  meals: CoachPlanMeal[];
  day: string;
  isAteAsPlanned: boolean;
  swappedEntries: DiaryEntry[];
  onClose: () => void;
  onToggleAteAsPlanned: () => void;
  onSwapOffPlan: () => void;
  onRemoveSwap: (id: string) => void;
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

  // Merge flattened ingredients across meals in the slot
  const mergedMap = new Map<string, ReturnType<typeof flattenMealIngredients>[number]>();
  for (const m of meals) {
    for (const ing of flattenMealIngredients(m)) {
      const cur = mergedMap.get(ing.key);
      if (cur) {
        cur.amount = Math.round((cur.amount + ing.amount) * 100) / 100;
        cur.weightLabel = formatScaledTotal(cur.amount, cur.unit);
        cur.massScore += ing.massScore;
      } else {
        mergedMap.set(ing.key, { ...ing });
      }
    }
  }
  const ingredients = [...mergedMap.values()];
  const maxMass = Math.max(1, ...ingredients.map((i) => i.massScore));

  const recipeItems: CoachMealItem[] = meals.flatMap((m) =>
    (m.items ?? []).filter((it) => it.kind === "recipe"),
  );

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="nt-dialog nt-meal-modal">
        <div className="nt-modal-head">
          <span className="nt-slot-tag">{slot}</span>
          <DialogTitle className="nt-modal-title">{combinedName}</DialogTitle>
          <DialogDescription className="sr-only">Ingredients, recipe preparation, and meal check-in actions.</DialogDescription>
          <VisualMacroStrip proteinG={totalProt} carbsG={totalCarbs} fatG={totalFat} />
        </div>

        {allLinks.length > 0 && (
          <div className="nt-embed-list nt-modal-links">
            {allLinks.map(({ link, meal }, idx) => (
              <EmbeddedMealLink key={`modal-lnk-${idx}`} link={link} meal={meal} day={day} />
            ))}
          </div>
        )}

        <div className="nt-modal-tabs" role="tablist" aria-label="Meal details">
          {(["Ingredients", "Recipe"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={modalTab === tab}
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

        {swappedEntries.length > 0 && (
          <div className="nt-swap-box">
            <span className="nt-slot-tag">LOGGED SWAP</span>
            {swappedEntries.map((sw) => (
              <div className="nt-log-row" key={sw.id}>
                <div><strong>{sw.name}</strong><small>{sw.portion}</small></div>
                <button type="button" className="nt-text-button" onClick={() => onRemoveSwap(sw.id)}>Remove</button>
              </div>
            ))}
          </div>
        )}

        <div className="nt-modal-actions">
          <button
            type="button"
            className={`ca-button nt-ate-btn ${isAteAsPlanned ? "is-done" : ""}`}
            onClick={onToggleAteAsPlanned}
          >
            <Check size={16} aria-hidden="true" />
            {isAteAsPlanned ? "Ate as planned" : "Ate as planned"}
          </button>
          <button
            type="button"
            className="ca-button ca-button-secondary nt-swap-btn"
            onClick={onSwapOffPlan}
          >
            <Utensils size={15} aria-hidden="true" /> Had something else
          </button>
        </div>
      </DialogContent>
    </Dialog>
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
  const items: WeeklyShoppingItem[] = coachShopping.items.length > 0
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
              const unit = ing.food.unit === "ml" ? "ml" : "g";
              const amt = ing.amount * mult;
              const key = `${ing.food.name.toLowerCase()}::${unit}`;
              const cur = agg.get(key);
              if (cur) {
                cur.totalAmount = Math.round((cur.totalAmount + amt) * 100) / 100;
                cur.quantityLabel = formatScaledTotal(cur.totalAmount, unit);
                cur.occurrences += 1;
                cur.massScore += amt;
              } else {
                agg.set(key, {
                  key,
                  name: ing.food.name,
                  totalAmount: Math.round(amt * 100) / 100,
                  bucket: unit,
                  quantityLabel: formatScaledTotal(amt, unit),
                  occurrences: 1,
                  massScore: amt,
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

  const maxMass = Math.max(1, ...items.map((i) => i.massScore));
  const doneCount = items.filter((i) => checkedKeys.includes(i.key)).length;

  return (
    <section className="nt-panel nt-shopping-panel" aria-label="Weekly shopping list">
      <div className="nt-shopping-head">
        <div>
          <p className="nt-kicker"><ShoppingBag size={15} aria-hidden="true" /> This week’s kitchen list</p>
          <h2>{formatDay(monday)} – {formatDay(sunday)}</h2>
          {items.length > 0 && (
            <p className="nt-muted">{doneCount} of {items.length} items checked · Summed across 7 days</p>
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
          Once your weekly meal plan is published, every ingredient and exact weight to buy for the week appears here automatically.
        </p>
      ) : (
        <ul className="nt-shopping-list" role="list">
          {items.map((item) => {
            const checked = checkedKeys.includes(item.key);
            const fillPct = Math.max(10, Math.round((item.massScore / maxMass) * 100));
            return (
              <li key={item.key}>
                <button
                  type="button"
                  className={`nt-shopping-row ${checked ? "is-checked" : ""}`}
                  aria-pressed={checked}
                  onClick={() => toggleItem(item.key)}
                >
                  <span className="nt-ing-fill" style={{ width: `${fillPct}%` }} aria-hidden="true" />
                  <span className={`nt-shop-check ${checked ? "is-checked" : ""}`} aria-hidden="true">
                    {checked && <Check size={12} strokeWidth={3} />}
                  </span>
                  <span className="nt-shop-name">
                    <strong>{item.name}</strong>
                    {item.state && <em>{item.state}</em>}
                  </span>
                  <strong className="nt-ing-weight">{item.quantityLabel}</strong>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default function Nutrition({ diary, changeDiary, coachPlan = null }: Props) {
  const catalog = useCatalog();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const [view, setView] = useState<Panel>("Diary");
  const [picker, setPicker] = useState<{ slot: MealSlot; mode: "Foods" | "Recipes" | "Barcode"; offplanTag?: string }>();
  const [activeModalSlot, setActiveModalSlot] = useState<MealSlot | null>(null);
  const [editingTargets, setEditingTargets] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const selected = params.get("day");
  const today = dayKey();
  const day = isDayKey(selected) ? selected : today;
  const data = diary.days[day] ?? blankDay;
  const coachDay = resolveCoachNutritionDay(coachPlan, day);
  const isCoachMode = Boolean(coachDay && coachDay.meals.length > 0);
  const activeSlots = visibleMealSlotsForDay(coachDay, isCoachMode ? [] : data.entries);
  const defaultPickerSlot: MealSlot = activeSlots[0] ?? "Lunch";
  const coachPlannedEntries = isCoachMode && coachDay
    ? coachDay.meals.map(makeCoachMealDiaryEntry)
    : [];
  // Summary tracks logged meals (filled via 1-tap "Ate as planned" or "Had something else"); Nutrients falls back to planned meals if none logged yet
  const summaryEntries = data.entries;
  const nutrientEntries = data.entries.length > 0 ? data.entries : coachPlannedEntries;
  const transferred = location.state?.mealAdded as { day?: string; name?: string } | null;
  const transferMessage = transferred?.day === day && typeof transferred.name === "string" ? `${transferred.name} added to this day's diary.` : "";
  const alertCount = !isCoachMode
    ? nutrientTrends(diary.days, day > today ? today : day).metrics.filter((item) => item.low).length
    : 0;

  function openMealModal(slot: MealSlot, slotMeals: CoachPlanMeal[]) {
    setActiveModalSlot(slot);
    if (slotMeals[0]) {
      const m = slotMeals[0];
      publishNativeEvent(
        "nutrition.meal_opened",
        { day, slot, meal_name: m.name },
        "coach_meal",
        m.meal_id,
      );
    }
  }

  function isSlotAteAsPlanned(slotMeals: CoachPlanMeal[]): boolean {
    return slotMeals.length > 0 && slotMeals.every((m) =>
      data.entries.some((e) => e.plannedMeal === m.meal_id || e.id === `coach-${m.meal_id}`),
    );
  }

  function toggleSlotAteAsPlanned(slot: MealSlot, slotMeals: CoachPlanMeal[]) {
    if (slotMeals.length === 0) return;
    const alreadyDone = isSlotAteAsPlanned(slotMeals);
    const mealIds = new Set(slotMeals.map((m) => m.meal_id));
    const coachIds = new Set(slotMeals.map((m) => `coach-${m.meal_id}`));
    const offplanTags = new Set(slotMeals.map((m) => `offplan:${m.meal_id}`));

    if (alreadyDone) {
      const err = changeDiary((current) => ({
        ...current,
        days: {
          ...current.days,
          [day]: {
            complete: false,
            entries: (current.days[day]?.entries ?? []).filter(
              (e) => !coachIds.has(e.id) && (!e.plannedMeal || !mealIds.has(e.plannedMeal)),
            ),
          },
        },
      }));
      if (err) setError(err);
      else {
        setError("");
        setStatus(`${slot} unchecked.`);
        for (const m of slotMeals) {
          publishNativeEvent("nutrition.meal_uncompleted", { day, slot, meal_name: m.name }, "coach_meal", m.meal_id);
        }
      }
    } else {
      const newEntries = slotMeals.map(makeCoachMealDiaryEntry);
      const err = changeDiary((current) => {
        const cleaned = (current.days[day]?.entries ?? []).filter(
          (e) => !coachIds.has(e.id) && (!e.plannedMeal || (!mealIds.has(e.plannedMeal) && !offplanTags.has(e.plannedMeal))),
        );
        return {
          ...current,
          days: {
            ...current.days,
            [day]: { complete: false, entries: [...cleaned, ...newEntries] },
          },
        };
      });
      if (err) setError(err);
      else {
        setError("");
        setStatus(`${slot} logged as planned.`);
        for (const m of slotMeals) {
          publishNativeEvent(
            "nutrition.meal_completed",
            { day, slot, meal_name: m.name, kcal: m.totals.kcal },
            "coach_meal",
            m.meal_id,
          );
        }
        setActiveModalSlot(null);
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

  function addEntry(entry: DiaryEntry, offplanTag?: string) {
    const taggedEntry: DiaryEntry = offplanTag
      ? { ...entry, plannedMeal: offplanTag.slice(0, 70) }
      : entry;
    const result = changeDiary((current) => {
      let base = current;
      if (offplanTag) {
        const targetMealId = offplanTag.replace(/^offplan:/, "");
        base = {
          ...current,
          days: {
            ...current.days,
            [day]: {
              complete: false,
              entries: (current.days[day]?.entries ?? []).filter(
                (e) => e.plannedMeal !== targetMealId && e.id !== `coach-${targetMealId}`,
              ),
            },
          },
        };
      }
      return withEntry(base, day, taggedEntry);
    });
    if (!result) {
      setStatus(offplanTag ? `Logged swap (${taggedEntry.name}) for ${taggedEntry.slot.toLowerCase()}.` : `${taggedEntry.name} added to ${taggedEntry.slot.toLowerCase()}.`);
      publishNativeEvent(
        offplanTag ? "nutrition.offplan_swap_logged" : "nutrition.diary_food_added",
        {
          day,
          slot: taggedEntry.slot,
          name: taggedEntry.name,
          portion: taggedEntry.portion,
          calories: Math.round(taggedEntry.nutrients.calories || 0),
          protein_g: Math.round((taggedEntry.nutrients.protein || 0) * 10) / 10,
          carbs_g: Math.round((taggedEntry.nutrients.carbs || 0) * 10) / 10,
          fat_g: Math.round((taggedEntry.nutrients.fat || 0) * 10) / 10,
        },
        offplanTag ? "coach_meal" : "diary_entry",
        taggedEntry.id,
      );
    }
    return result;
  }

  const modalSlotMeals = activeModalSlot && coachDay
    ? coachDay.meals.filter((m) => m.slot === activeModalSlot)
    : [];

  return (
    <div className="nt-page">
      <header className="nt-page-head">
        <div><p className="ca-kicker">Food diary</p><h1>Nutrition</h1></div>
        {!isCoachMode && (
          <button className="nt-icon-button" type="button" onClick={() => setEditingTargets(true)} aria-label="Edit daily targets"><SlidersHorizontal size={19} aria-hidden="true" /></button>
        )}
      </header>

      <div className="nt-date-bar">
        <button className="nt-icon-button" type="button" aria-label="Previous day" onClick={() => selectDay(daysFrom(day, -1))}><ChevronLeft size={18} aria-hidden="true" /></button>
        <label className="nt-date" aria-label="Diary date"><CalendarDays size={16} aria-hidden="true" />
          <span>{day === today ? "Today" : formatDay(day)}</span>
          <input type="date" aria-label="Diary date" value={day} onChange={(event) => selectDay(event.currentTarget.value)} />
        </label>
        <button className="nt-icon-button" type="button" aria-label="Next day" onClick={() => selectDay(daysFrom(day, 1))}><ChevronRight size={18} aria-hidden="true" /></button>
      </div>

      <NutritionSummary entries={summaryEntries} targets={diary.targets} isCoachPlan={false} />
      {view === "Diary" && alertCount > 0 && (
        <button type="button" className="nt-trend-alert" onClick={() => setView("Nutrients")}>
          <ArrowDownRight size={17} aria-hidden="true" />
          {alertCount} {alertCount === 1 ? "nutrient" : "nutrients"} trending low in your log
          <ChevronRight className="nt-alert-arrow" size={16} aria-hidden="true" />
        </button>
      )}
      <div className="nt-switch nt-switch-three" role="group" aria-label="Nutrition view">
        {(["Diary", "Shopping", "Nutrients"] as const).map((item) => (
          <button key={item} type="button" aria-pressed={view === item} onClick={() => setView(item)}>{item}</button>
        ))}
      </div>
      {(status || transferMessage) && <p className="nt-notice" role="status">{status || transferMessage}</p>}
      {error && <p className="nt-error" role="alert">{error}</p>}

      {view === "Shopping" ? (
        <WeeklyShoppingPanel coachPlan={coachPlan} diary={diary} day={day} />
      ) : view === "Nutrients" ? (
        <NutrientBreakdown diary={diary} day={day} entries={nutrientEntries} />
      ) : <>
        {!isCoachMode && (
          <div className="nt-diary-toolbar">
            <h2>Meals</h2>
            <div className="nt-actions">
              <button type="button" className="nt-chip" onClick={() => setPicker({ slot: defaultPickerSlot, mode: "Recipes" })}><BookOpen size={16} aria-hidden="true" /> Recipes</button>
              <button type="button" className="nt-chip" onClick={() => setPicker({ slot: defaultPickerSlot, mode: "Barcode" })}><Barcode size={17} aria-hidden="true" /> Scan</button>
            </div>
          </div>
        )}

        <div className="nt-meal-grid">
          {activeSlots.map((slot) => {
            const Icon = mealIcons[slot];
            const slotPlanMeals = coachDay ? coachDay.meals.filter((m) => m.slot === slot) : [];
            const hasCoachMeal = slotPlanMeals.length > 0;
            const entries = data.entries.filter((entry) => entry.slot === slot);
            const loggedKcal = Math.round(entries.reduce((total, entry) => total + entry.nutrients.calories, 0));

            if (hasCoachMeal) {
              const combinedName = slotPlanMeals.map((m) => m.name).join(" + ");
              const slotProt = slotPlanMeals.reduce((s, m) => s + m.totals.protein_g, 0);
              const slotCarbs = slotPlanMeals.reduce((s, m) => s + m.totals.carbs_g, 0);
              const slotFat = slotPlanMeals.reduce((s, m) => s + m.totals.fat_g, 0);
              const atePlanned = isSlotAteAsPlanned(slotPlanMeals);
              const swappedEntries = entries.filter(
                (e) => !slotPlanMeals.some((m) => e.plannedMeal === m.meal_id || e.id === `coach-${m.meal_id}`),
              );

              return (
                <section className="nt-panel nt-meal nt-meal-coached" key={slot} aria-label={slot}>
                  <button
                    type="button"
                    className="nt-slot-trigger"
                    onClick={() => openMealModal(slot, slotPlanMeals)}
                  >
                    <span className={`nt-icon ${atePlanned ? "is-ate-planned" : ""}`}>
                      {atePlanned ? <Check size={18} strokeWidth={2.6} aria-hidden="true" /> : <Icon size={18} aria-hidden="true" />}
                    </span>
                    <div className="nt-slot-heading">
                      <span className="nt-slot-tag">
                        {slot}
                        {swappedEntries.length > 0 ? ` · Swapped (${swappedEntries.map((s) => s.name).join(", ")})` : ""}
                      </span>
                      <h3 className="nt-meal-headline">{combinedName}</h3>
                      <VisualMacroStrip proteinG={slotProt} carbsG={slotCarbs} fatG={slotFat} />
                    </div>
                    <span className="nt-slot-chevron" aria-hidden="true">
                      <ChevronRight size={17} />
                    </span>
                  </button>
                </section>
              );
            }

            return (
              <section className="nt-panel nt-meal" key={slot} aria-label={slot}>
                <div className="nt-meal-title">
                  <span className="nt-icon"><Icon size={18} aria-hidden="true" /></span>
                  <div><h3>{slot}</h3><span>{number(loggedKcal, 0)} kcal</span></div>
                  <button type="button" className="nt-add" aria-label={`Add food to ${slot.toLowerCase()}`} onClick={() => setPicker({ slot, mode: "Foods" })}><Plus size={19} aria-hidden="true" /></button>
                </div>

                {entries.length > 0 && <ul className="nt-log" role="list">
                  {entries.map((entry) => (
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
        {!isCoachMode && <p className="nt-muted nt-local-note">Your diary is saved on this device.</p>}
      </>}

      {activeModalSlot && modalSlotMeals.length > 0 && (
        <CoachMealModal
          slot={activeModalSlot}
          meals={modalSlotMeals}
          day={day}
          isAteAsPlanned={isSlotAteAsPlanned(modalSlotMeals)}
          swappedEntries={data.entries.filter(
            (e) => e.slot === activeModalSlot && !modalSlotMeals.some((m) => e.plannedMeal === m.meal_id || e.id === `coach-${m.meal_id}`),
          )}
          onClose={() => setActiveModalSlot(null)}
          onToggleAteAsPlanned={() => toggleSlotAteAsPlanned(activeModalSlot, modalSlotMeals)}
          onSwapOffPlan={() => {
            const targetSlot = activeModalSlot;
            const firstMealId = modalSlotMeals[0].meal_id;
            setActiveModalSlot(null);
            setPicker({ slot: targetSlot, mode: "Foods", offplanTag: `offplan:${firstMealId}` });
          }}
          onRemoveSwap={(entryId) => {
            changeDiary((current) => ({
              ...current,
              days: {
                ...current.days,
                [day]: { complete: false, entries: (current.days[day]?.entries ?? []).filter((e) => e.id !== entryId) },
              },
            }));
          }}
        />
      )}

      {picker && <FoodPicker catalog={catalog} recipes={diary.recipes} initialMode={picker.mode} initialSlot={picker.slot} availableSlots={activeSlots}
        close={() => setPicker(undefined)} addFood={(food, amount, slot) => addEntry(makeFoodEntry(food, amount, slot), picker.offplanTag)}
        addRecipe={(recipe, servings, slot) => addEntry(makeRecipeEntry(recipe, servings, slot), picker.offplanTag)}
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
