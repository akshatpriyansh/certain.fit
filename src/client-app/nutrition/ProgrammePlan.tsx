import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ArrowDownToLine, ArrowUpFromLine, ChevronLeft, ChevronRight, ClipboardList, Dumbbell, Plus, Utensils } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { isProgrammeWorkoutId, programme, programmeWorkouts } from "../content";
import { isEmbeddedClient, observe, openNativeDiary, publishNativeCoachWeek, shareNativePlan } from "../app-host";
import { MealSelect } from "./FoodPicker";
import {
  dayKey, daysFrom, formatDay, makeRecipeEntry, number, planForDay, programmeWeekSchema, recipeNutrients, savedRoutineName, withEntry, withImportedProgramme, workoutLinks,
  type Diary, type MealSlot, type Movement, type PlanDay,
} from "./model";
import type { ChangeDiary } from "./use-diary";

type Props = { diary: Diary; changeDiary: ChangeDiary; showExamples?: boolean };
const maxPlanFileBytes = 10 * 1024 * 1024;

function mondayOf(day: string) {
  return daysFrom(day, -(new Date(`${day}T12:00:00`).getDay() + 6) % 7);
}

function weekDates(monday: string) {
  return Array.from({ length: 7 }, (_, index) => daysFrom(monday, index));
}

function exampleMovement(day: string): Movement | null {
  switch (new Date(`${day}T12:00:00`).getDay()) {
    case 1: return "push";
    case 3: return "pull";
    case 5: return "legs";
    default: return null;
  }
}

function SessionEditor({ diary, changeDiary, date, close, showExamples = true }: Props & { date: string; close: () => void }) {
  const saved = planForDay(diary, date, showExamples ? exampleMovement(date) : null);
  const [form, setForm] = useState<PlanDay>(saved);
  const [custom, setCustom] = useState(Boolean(saved.routineName));
  const [recipe, setRecipe] = useState("");
  const [slot, setSlot] = useState<MealSlot>("Lunch");
  const [servings, setServings] = useState("1");
  const [error, setError] = useState("");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const routineName = custom ? savedRoutineName(form.routineName ?? null) : undefined;
    if (custom && !routineName) { setError("Enter the name of the saved workout in Certain."); return; }
    const result = changeDiary((current) => ({ ...current, plan: { ...current.plan, [date]: { ...form, routineName } } }));
    if (!showExamples) observe("programme_action", { surface: "programme", action: "save", outcome: result ? "failed" : "saved" });
    if (result) setError(result);
    else close();
  }

  function addMeal() {
    const selected = diary.recipes.find((item) => item.id === recipe);
    if (!selected) { setError("Choose a saved recipe to add to the plan."); return; }
    const portions = Number(servings);
    if (portions < 0.1 || portions > 50 || !Number.isFinite(portions)) { setError("Enter between 0.1 and 50 servings."); return; }
    if (form.meals.length >= 10) { setError("This date already has 10 planned meals."); return; }
    setForm({ ...form, meals: [...form.meals, { id: crypto.randomUUID(), slot, recipe: selected, servings: portions }] });
    setRecipe("");
    setError("");
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="nt-dialog">
        <DialogTitle>Plan {formatDay(date)}</DialogTitle>
        <DialogDescription>Set a workout, add saved meals and keep a note.</DialogDescription>
        <form className="nt-stack" onSubmit={submit}>
          <fieldset className="nt-workout-choices">
            <legend>Workout</legend>
            {[["", "Rest day"], ...Object.entries(programmeWorkouts).map(([id, item]) => [id, item.title]),
              ["custom", "Another saved workout"]].map(([id, title]) =>
              <button key={id} type="button" className="nt-chip" aria-pressed={(custom ? "custom" : form.movement ?? "") === id}
                onClick={() => {
                  setCustom(id === "custom");
                  setForm({ ...form, movement: isProgrammeWorkoutId(id) ? id : null });
                }}>{title}</button>)}
          </fieldset>
          {custom && <label className="nt-field">Saved workout name
            <input maxLength={100} required placeholder="Use the name shown in Workouts" value={form.routineName ?? ""}
              onChange={(event) => setForm({ ...form, routineName: event.currentTarget.value })} />
          </label>}
          <label className="nt-field">Other movement
            <input maxLength={300} placeholder="e.g. 20-minute walk after lunch" value={form.movementNote ?? ""} onChange={(event) => setForm({ ...form, movementNote: event.currentTarget.value })} />
          </label>
          <label className="nt-field">Day note
            <textarea maxLength={500} rows={3} value={form.directive} onChange={(event) => setForm({ ...form, directive: event.currentTarget.value })} />
          </label>
          <h3 className="nt-form-heading">Meal plan</h3>
          {form.meals.map((item) => (
            <div className="nt-plan-row" key={item.id}>
              <span><strong>{item.recipe.name}</strong><small>{item.slot} · {number(item.servings)} {item.servings === 1 ? "serving" : "servings"}</small></span>
              <button type="button" className="nt-text-button" aria-label={`Remove planned ${item.recipe.name}`} onClick={() => setForm({
                ...form, meals: form.meals.filter(({ id }) => id !== item.id),
              })}>Remove</button>
            </div>
          ))}
          {diary.recipes.length > 0 ? <>
            <div className="nt-fields">
              <label className="nt-field">Saved recipe
                <select value={recipe} onChange={(event) => setRecipe(event.currentTarget.value)}>
                  <option value="">Choose a recipe</option>
                  {diary.recipes.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
                </select>
              </label>
              <MealSelect value={slot} onChange={setSlot} />
              <label className="nt-field">Planned servings<input type="number" min={0.1} max={50} step="any" inputMode="decimal" value={servings}
                onChange={(event) => setServings(event.currentTarget.value)} /></label>
            </div>
            <button type="button" className="ca-button ca-button-secondary" disabled={!recipe} onClick={addMeal}><Plus size={16} aria-hidden="true" /> Add meal to plan</button>
          </> : <p className="nt-muted">Create a recipe in {isEmbeddedClient
            ? <button className="nt-text-button" type="button" onClick={() => openNativeDiary(date)}>Nutrition</button>
            : <Link to="/app/nutrition">Nutrition</Link>} before adding a meal to this plan.</p>}
          {error && <p className="nt-error" role="alert">{error}</p>}
          <button type="submit" className="ca-button">Save day plan</button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PlanDisclosure({ title, icon: Icon, children, open }: {
  title: string; icon: typeof Dumbbell; children: ReactNode; open?: boolean;
}) {
  return <details className="nt-disclosure" open={open}>
    <summary><span><Icon size={18} aria-hidden="true" />{title}</span><ChevronRight size={17} aria-hidden="true" /></summary>
    <div className="nt-plan-inner">{children}</div>
  </details>;
}

export default function ProgrammePlan({ diary, changeDiary, showExamples = true }: Props) {
  const [monday, setMonday] = useState(() => diary.coachWeekStart ?? mondayOf(dayKey()));
  const [date, setDate] = useState(() => {
    const today = dayKey();
    return diary.coachWeekStart && diary.coachWeekStart !== mondayOf(today) ? diary.coachWeekStart : today;
  });
  const [editing, setEditing] = useState(false);
  const [incoming, setIncoming] = useState<ReturnType<typeof programmeWeekSchema.parse>>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const navigate = useNavigate();
  const dates = weekDates(monday);
  const current = planForDay(diary, date, showExamples ? exampleMovement(date) : null);
  const logged = new Set(diary.days[date]?.entries.map((entry) => entry.plannedMeal));

  useEffect(() => {
    publishNativeCoachWeek(diary.coachWeekStart ?? null);
  }, [diary.coachWeekStart]);

  function showDiary(name?: string) {
    if (openNativeDiary(date)) return;
    navigate(`/app/nutrition?day=${date}`, { state: name ? { mealAdded: { day: date, name } } : null });
  }

  function moveWeek(direction: number) {
    if (!showExamples) observe("programme_action", { surface: "programme", action: "week" });
    setMonday(daysFrom(monday, 7 * direction));
    setDate(daysFrom(date, 7 * direction));
    setError("");
    setStatus("");
  }

  function saveFile() {
    const days = Object.fromEntries(dates.map((day) => [day, planForDay(diary, day, showExamples ? exampleMovement(day) : null)]));
    const data = programmeWeekSchema.safeParse({ version: 1, monday, days });
    if (!data.success) { setError("Can't export this week because the plan is invalid."); return; }
    const filename = `certain-programme-${monday}.json`;
    const text = JSON.stringify(data.data, null, 2);
    if (!showExamples) observe("programme_action", { surface: "programme", action: "export", outcome: "pending" });
    if (!shareNativePlan(filename, text)) {
      const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    setError("");
    setStatus("The file includes only this week’s plan. Your diary stays private.");
  }

  async function selectFile(file: File) {
    setIncoming(undefined);
    setError("");
    setStatus("");
    if (file.size > maxPlanFileBytes) { setError("Choose a Certain programme file up to 10 MB."); return; }
    try {
      const parsed = programmeWeekSchema.safeParse(JSON.parse(await file.text()));
      if (!parsed.success) { setError("Choose a valid Certain weekly programme file."); return; }
      setIncoming(parsed.data);
    } catch {
      setError("Couldn't read that programme file.");
    }
  }

  function importWeek() {
    if (!incoming) return;
    const result = changeDiary((value) => withImportedProgramme(value, incoming));
    if (!showExamples) observe("programme_action", { surface: "programme", action: "import", outcome: result ? "failed" : "saved" });
    if (result) setError(result);
    else {
      setMonday(incoming.monday);
      setDate(incoming.monday);
      setIncoming(undefined);
      setError("");
      setStatus("Programme imported. Your food diary is unchanged.");
    }
  }

  function logMeal(id: string) {
    const meal = current.meals.find((item) => item.id === id);
    if (!meal) { setError("This meal is no longer in the plan."); return; }
    const entry = { ...makeRecipeEntry(meal.recipe, meal.servings, meal.slot), plannedMeal: meal.id };
    const result = changeDiary((value) => value.days[date]?.entries.some((logged) => logged.plannedMeal === id)
      ? value : withEntry(value, date, entry), showExamples ? undefined : {
        day: date, id: entry.id, flow: { action_id: crypto.randomUUID(), method: "planned", action: "log", surface: "programme" },
      });
    if (result) setError(result);
    else showDiary(meal.recipe.name);
  }

  return (
    <div className="nt-plan">
      <section className="nt-panel nt-stack" aria-label="Week overview">
        <div className="nt-diary-toolbar">
          <div><h2>Training week</h2><p className="nt-muted">{formatDay(monday, { day: "numeric", month: "short" })} – {formatDay(dates[6], { day: "numeric", month: "short" })} · On this device</p></div>
          <div className="nt-actions">
            <button className="nt-icon-button" type="button" aria-label="Previous week" onClick={() => moveWeek(-1)}><ChevronLeft size={17} aria-hidden="true" /></button>
            <button className="nt-icon-button" type="button" aria-label="Next week" onClick={() => moveWeek(1)}><ChevronRight size={17} aria-hidden="true" /></button>
          </div>
        </div>
        <div className="nt-week-picker" role="group" aria-label="Select programme day">
          {dates.map((day) => {
            const plan = planForDay(diary, day, showExamples ? exampleMovement(day) : null);
            const hasPlan = plan.movement || plan.routineName || plan.meals.length || plan.directive || plan.movementNote;
            return <button type="button" key={day} aria-label={formatDay(day, { weekday: "long", day: "numeric", month: "long" })}
              aria-pressed={day === date} aria-current={day === dayKey() ? "date" : undefined} onClick={() => {
                if (day !== date && !showExamples) observe("programme_action", { surface: "programme", action: "day" });
                setDate(day); setError(""); setStatus("");
              }}>
              <span>{formatDay(day, { weekday: "short" }).slice(0, 3)}</span>
              <strong>{Number(day.slice(-2))}</strong>
              <i className={hasPlan ? "nt-day-planned" : undefined} aria-hidden="true" />
            </button>;
          })}
        </div>
        <div className="nt-diary-toolbar"><strong>{formatDay(date, { weekday: "long", day: "numeric", month: "short" })}</strong>
          <button className="nt-chip" type="button" onClick={() => setEditing(true)}>Edit day plan</button></div>
      </section>
      {status && <p className="nt-muted" role="status">{status}</p>}
      {error && <p className="nt-error" role="alert">{error}</p>}
      <PlanDisclosure title="Exercise" icon={Dumbbell} open>
        {current.movement || current.routineName ? <WorkoutLink workout={current.movement} savedName={current.routineName} /> :
          <p className="nt-muted">No workout planned.</p>}
        {current.movementNote && <p className="nt-plan-note">{current.movementNote}</p>}
      </PlanDisclosure>
      <PlanDisclosure title="Nutrition" icon={Utensils} open>
        {current.meals.length ? current.meals.map((meal) => (
          <div className="nt-plan-row" key={meal.id}>
            <span><strong>{meal.recipe.name}</strong><small>{meal.slot} · {number(recipeNutrients(meal.recipe, meal.servings).calories, 0)} kcal</small></span>
            {logged.has(meal.id) ? <button className="nt-text-button" type="button" onClick={() => showDiary()}>View in diary</button> :
              <button type="button" className="nt-text-button" aria-label={`Log ${meal.recipe.name}`} onClick={() => logMeal(meal.id)}>Log meal <ChevronRight size={15} aria-hidden="true" /></button>}
          </div>
        )) : <p className="nt-muted">No meals planned for this day.</p>}
      </PlanDisclosure>
      <PlanDisclosure title="Day note" icon={ClipboardList}>
        {current.directive ? <p className="nt-plan-note">{current.directive}</p> : diary.plan[date] || !showExamples
          ? <p className="nt-muted">No directive for this day.</p>
          : <p className="nt-muted">{programme.directive} <strong>Example.</strong></p>}
      </PlanDisclosure>
      <div className="nt-actions">
        <button type="button" className="nt-chip" onClick={saveFile}><ArrowDownToLine size={16} aria-hidden="true" /> Export week</button>
        <label className="nt-chip nt-file"><ArrowUpFromLine size={16} aria-hidden="true" /> Import week
          <input type="file" className="sr-only" accept=".json,application/json" onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void selectFile(file);
          }} />
        </label>
      </div>
      {incoming && <div className="nt-panel nt-stack">
        <p>Replace the plan for the week of {formatDay(incoming.monday)}? Existing diary entries will stay as they are.</p>
        <div className="nt-actions"><button type="button" className="ca-button" onClick={importWeek}>Import programme</button>
          <button type="button" className="nt-text-button" onClick={() => setIncoming(undefined)}>Cancel</button></div>
      </div>}
      {editing && <SessionEditor key={date} diary={diary} changeDiary={changeDiary} date={date}
        showExamples={showExamples} close={() => setEditing(false)} />}
    </div>
  );
}

function WorkoutLink({ workout, savedName }: { workout: Movement | null; savedName?: string }) {
  const links = workoutLinks(workout ?? undefined, savedName);
  if (!links) return <p className="nt-error">The planned workout name isn't valid.</p>;
  const content = <><span><strong>{workout ? programmeWorkouts[workout].title : savedName}</strong><small>Open workout details</small></span><ChevronRight size={17} aria-hidden="true" /></>;
  return isEmbeddedClient
    ? <a className="nt-plan-row" href={links.native}>{content}</a>
    : <Link className="nt-plan-row" to={links.web}>{content}</Link>;
}
