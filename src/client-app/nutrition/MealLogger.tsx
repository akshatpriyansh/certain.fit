import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUp, AudioLines, Barcode, BookOpen, ChevronDown, ChevronLeft, CornerDownRight, Keyboard, Leaf, Mic, Pencil, Plus, Search, Sparkles, Square, Undo2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { setDiarySheetVisible } from "../app-host";
import BarcodeLookup from "./BarcodeLookup";
import { CatalogDetails, FoodSearch, ManualFood, RecipeBuilder, RecipeIcon, RecipeVideo, type Catalog } from "./FoodPicker";
import { IngredientNutrition } from "./IngredientNutrition";
import { draftFromRecipe, lineFor, mealFromText, recipeForMeal, reviewIssue, reviseMeal, type MealDraft, type MealLine } from "./meal-input";
import { mealCardTheme } from "./meal-card";
import { catalogLabels, macros, nutrientInfo, number, recipeNutrients, type Food, type MealSlot, type Recipe } from "./model";
import { useMealInput } from "./use-meal-input";
import "./meal-logger.css";

export type LoggerMode = "Describe" | "Recipes" | "Scan";
type Panel = LoggerMode | "Review" | "Search" | "Manual" | "Ingredient" | "Calories" | "Builder";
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

export function MealActions({ open }: { open: (mode: LoggerMode) => void }) {
  return <nav className="ml-actions" aria-label="Meal actions">
    <button type="button" onClick={() => open("Describe")}><AudioLines />Log food</button>
    <button type="button" onClick={() => open("Recipes")}><BookOpen />Recipes</button>
    <button type="button" onClick={() => open("Scan")}><Barcode />Scan</button>
  </nav>;
}

function IngredientIcon({ item }: { item: MealLine }) {
  const name = item.food?.name ?? item.label;
  const plate = [/\b(goat|mutton|lamb|meat|chicken)\b/i, /\b(curd|yogh?urt)\b/i, /\boil\b/i, /\bonion\b/i, /\btomato\b/i]
    .findIndex(pattern => pattern.test(name));
  return <span className="ml-glyph" aria-hidden="true">{plate === -1 ? <Leaf /> :
    <i style={{ backgroundPositionX: `${plate * 25}%` }} />}</span>;
}

function matchLabel(item: MealLine) {
  const food = item.food;
  if (!food) return "Choose a match or enter a label";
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

export default function MealLogger({ catalog, recipes, initialMode, initialSlot, slots, date, existing, close, save, saveRecipe }: Props) {
  const [path, setPath] = useState<Panel[]>([existing ? "Review" : initialMode]);
  const mode = path[path.length - 1];
  const [slot, setSlot] = useState(initialSlot);
  const [description, setDescription] = useState("");
  const pendingDictation = useRef(false);
  const reviewedText = useRef("");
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
  const originalWeight = useRef<MealDraft>();
  const submitted = useRef(false);
  const input = useMealInput();
  const theme = mealCardTheme(document.documentElement.style.getPropertyValue("--certain-ios-accent"));
  const listening = input.state === "listening";
  const busy = input.busy;
  const missing = draft.rows.filter(reviewIssue);
  const needsLabel = draft.rows.find(row => row.food?.catalog?.excludeFromRecipes);
  const ready = !missing.length && draft.rows.length > 0 && (!template || (Number(servings) >= .1 && Number(servings) <= 50));
  const preview = ready ? recipeForMeal(draft, "preview", name ?? "") : undefined;
  const totals = preview && recipeNutrients(preview);
  const inReview = mode === "Review";
  const previous = path[path.length - 2];
  const status = input.state === "interpreting" ? "Reading ingredients…" : listening ? "Listening… Tap Done when you finish." :
    input.state === "transcribing" ? "Transcribing…" :
    mode === "Describe" && description && catalog.loading ? "Loading ingredients…" : input.notice;
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!dialog || !viewport) return;
    let frame: number;
    const revealPortion = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const input = dialog.querySelector<HTMLInputElement>('.ml-weight input:focus, .nt-field:has(+ .nt-ingredient-nutrition) input:focus');
        if (!input || !dialog.hasAttribute("data-compact")) return;
        const area = input.closest<HTMLElement>(".ml-scroll") ?? dialog;
        const line = input.closest("li, form, .ml-scroll")?.querySelector(".nt-nutrition-line");
        if (!line) return;
        const bounds = area.getBoundingClientRect();
        const top = input.getBoundingClientRect().top - bounds.top - 8;
        const bottom = line.getBoundingClientRect().bottom - bounds.bottom + 8;
        // WebKit keeps just the input in view. Scroll its own panel, not the diary behind it.
        if (top < 0) area.scrollTop += top;
        else if (bottom > 0) area.scrollTop += Math.min(top, bottom);
      });
    };
    // WebKit can pan the visual viewport as well as shrink it when focusing an input.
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
  useLayoutEffect(() => {
    setDiarySheetVisible(true);
    return () => setDiarySheetVisible(false);
  }, []);
  useLayoutEffect(() => {
    if (!dialog) return;
    dialog.scrollTop = 0;
    dialog.querySelector(".ml-scroll")?.scrollTo(0, 0);
  }, [mode, dialog]);
  // Dictation can outlive the first catalogue download. Use the latest rendered foods, not those at mic start.
  useEffect(() => {
    if (!pendingDictation.current || busy || catalog.loading) return;
    pendingDictation.current = false;
    if (mode === "Describe" && !catalog.error) void interpret(description);
  });

  function open(panel: Panel) {
    pendingDictation.current = false;
    setError("");
    setPath(current => [...current, panel]);
  }
  function back() {
    pendingDictation.current = false;
    setError("");
    input.setNotice("");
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
    reviewedText.current = "";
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
    setDraft(history[history.length - 1]);
    setHistory(history.slice(0, -1));
    setChange("");
    setError("");
  }
  function useFood(food: Food) {
    const amount = (line?.food?.unit ?? line?.unit) === food.unit ? line.amount : "";
    const replacement = { ...lineFor(food, amount), pack: food.unit === "g" ? line?.pack : undefined };
    if (!path.includes("Review")) {
      review({ title: food.name, rows: [replacement] });
    } else {
      setLine(replacement);
      setPath([...path.slice(0, path.indexOf("Review") + 1), "Ingredient"]);
    }
  }
  function editLine(i: number) {
    setIndex(i);
    setLine(draft.rows[i]);
    open(i === -1 ? "Search" : "Ingredient");
  }
  function applyLine(remove = false) {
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
  function weight(index: number, amount: string) {
    if (originalWeight.current) {
      const before = originalWeight.current;
      setHistory(prior => [...prior.slice(-19), before]);
      originalWeight.current = undefined;
    }
    const rows = draft.rows.map((row, i) => i === index ? { ...row, amount, note: undefined } : row);
    setDraft({ ...draft, rows, kcal: undefined });
    setChange("Weight updated");
    setTemplate(undefined);
    setError("");
  }
  async function interpret(value: string) {
    const text = value.trim();
    if (!text || busy) return;
    if (inReview) followUp.current?.blur();
    else notes.current?.blur();
    if (text.length > 1200) { setError("Use up to 1,200 characters for one meal."); return; }
    if (!inReview && text === reviewedText.current) { open("Review"); return; }
    setError("");
    const result = await input.interpret(text, inReview ? draft.rows.map(row => row.label) : []);
    if (!result) return;
    try {
      if (inReview) {
        const next = reviseMeal(draft, text, catalog.foods, result.ai);
        update(next, text);
        setEdit("");
      } else {
        review(mealFromText(text, catalog.foods, result.ai));
        reviewedText.current = text;
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Check the ingredients and try again.");
    }
  }
  async function dictate() {
    const field = inReview ? followUp.current : notes.current;
    if (!field) return;
    setError("");
    const text = await input.dictate(field);
    if (!text) return;
    const combined = [field.value.trim(), text].filter(Boolean).join(", ");
    if (inReview) setEdit(combined);
    else {
      pendingDictation.current = true;
      setDescription(combined);
    }
  }
  function confirm() {
    if (!ready || submitted.current || busy || edit.trim()) return;
    submitted.current = true;
    const recipe = recipeForMeal(draft, crypto.randomUUID(), name ?? "");
    const problem = save(recipe, slot, keep && !needsLabel);
    if (problem) { submitted.current = false; setError(problem); }
    else close();
  }

  const voiceButton = <button type="button" className="ml-mic" onClick={dictate} disabled={busy && !listening}
    aria-label={listening ? "Finish dictation" : inReview ? "Dictate a change" : "Dictate meal"}>
    {listening ? <Square /> : <Mic />}{!inReview && (listening ? "Done" : "Dictate")}
  </button>;
  const alerts = <>{error && <p role="alert" className="nt-error">{error}</p>}
    {status && <p className="nt-muted" role="status">{status}</p>}</>;
  const tools = <div className="ml-tools">
    <button onClick={() => { setLine(undefined); open("Search"); }}><Search />Find ingredient</button>
    <button onClick={() => { setLine(undefined); setManualName(""); open("Manual"); }}><Pencil />Enter label</button>
  </div>;
  const backLabel = previous === "Describe" ? "Description" : previous ?? "Nutrition";

  return <Dialog open onOpenChange={visible => { if (!visible) close(); }}>
    <DialogContent ref={setDialog} className="nt-dialog nt-food-picker ml-dialog" data-theme={theme} data-mode={mode}
      data-listening={listening || undefined} onOpenAutoFocus={event => event.preventDefault()}>
      <DialogDescription className="sr-only">Check the food matches and measured quantities before saving.</DialogDescription>
      {mode !== "Builder" && <div className="ml-header">
        <button className="ml-link" disabled={busy} onClick={back}><ChevronLeft />{backLabel}</button>
        <label className="ml-slot">{date} · {slot}<ChevronDown />
          <select aria-label="Meal" value={slot} disabled={busy || slots.length === 1}
            onChange={event => setSlot(slots.find(s => s === event.target.value) ?? slot)}>
            {slots.map(s => <option key={s}>{s}</option>)}
          </select>
        </label>
      </div>}
      {mode === "Describe" && <>
        <div className="ml-scroll">
          <div className="ml-hero"><div><DialogTitle>Describe your meal</DialogTitle><p>List everything in one go.</p></div>
            <span className="ml-art" aria-hidden="true" /></div>
          <div className="ml-notes">
            <div className="ml-between"><span className="ml-kicker">{input.support.interpret ? <Sparkles /> : <AudioLines />}
              {input.support.interpret ? "Apple Intelligence" : "Meal notes"}</span>
              <button disabled={busy} onClick={() => { pendingDictation.current = false; setDescription(""); notes.current?.focus(); }}>Clear</button></div>
            <textarea aria-label="Meal description" ref={notes} value={description} readOnly={busy} maxLength={1200}
              onChange={event => { pendingDictation.current = false; setDescription(event.target.value); }}
              placeholder="e.g. 240 g mutton, 40 g curd and 10 g mustard oil" />
            <Wave />
            <div className="ml-modes">{voiceButton}<button disabled={busy} onClick={() => notes.current?.focus()}><Keyboard />Type</button></div>
          </div>
          <p className="nt-muted ml-tip">Use grams and include cooking oil. For bone-in cuts, give the meat-only weight too.</p>
          {!busy && tools}
          {!busy && slots.length === 1 && <div className="ml-tools">
            <button onClick={() => open("Recipes")}><BookOpen />Recipes</button>
            <button onClick={() => open("Scan")}><Barcode />Scan</button>
          </div>}
        </div>
        <div className="ml-footer">{alerts}
          {catalog.error && <p className="nt-error" role="alert">{catalog.error}{" "}
            <button className="ml-link" onClick={catalog.retry}>Retry catalogue</button></p>}
          <button className="ca-button" disabled={!description.trim() || busy || catalog.loading} onClick={() => interpret(description)}>
            {input.support.interpret && <Sparkles />}Review meal <ArrowRight /></button>
        </div>
      </>}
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
      {mode === "Manual" && <div className="ml-scroll nt-stack">
        <DialogTitle>Enter a label</DialogTitle><ManualFood initialName={manualName} onFood={useFood} />
      </div>}
      {mode === "Scan" && <div className="ml-scroll nt-stack">
        <DialogTitle>Scan a barcode</DialogTitle>
        <BarcodeLookup onFood={useFood} onManual={() => { setManualName(""); open("Manual"); }} />
      </div>}
      {inReview && <>
        <div className="ml-scroll">
          <DialogTitle className="sr-only">Review meal</DialogTitle>
          <label className="ml-name">
            <span className="ml-kicker">{name === undefined && !existing && !template ? <><Sparkles />Suggested name</> : "Meal name"}</span>
            <span><input aria-label="Meal name (optional)" maxLength={100} value={name ?? draft.title}
              placeholder={draft.title} onFocus={event => event.target.select()} onChange={event => setName(event.target.value)} /><Pencil /></span>
          </label>
          {template && <label className="nt-field ml-servings">Servings today<input aria-label="Servings today" inputMode="decimal" type="number"
            min="0.1" max="50" step="any" value={servings} onChange={event => {
              const value = event.target.value;
              setServings(value);
              if (+value >= .1 && +value <= 50) setDraft(draftFromRecipe(template, +value));
            }} /></label>}
          {totals ? <div className="ml-summary" aria-live="polite">
            <button disabled={busy} aria-label={`Edit calories, ${number(totals.calories, 0)} kcal`}
              onClick={() => { setCalories(String(+totals.calories.toFixed(2))); open("Calories"); }}>
              <strong>{number(totals.calories, 0)}</strong><small>{draft.kcal != null && "Edited · "}kcal <Pencil /></small></button>
            {macros.map(key => <div className={`nt-${key}`} key={key}><small>{nutrientInfo[key].label}</small>
              <strong>{totals[key] === undefined ? "—" : `${number(totals[key], 1)} g`}</strong></div>)}
          </div> : <p className="nt-notice" role="status">{!draft.rows.length ? "Add an ingredient to continue." :
            missing.length ? "Check the highlighted ingredients before saving." : "Enter 0.1 to 50 servings."}</p>}
          <div className="ml-between ml-subhead">
            <span>{change || `${draft.rows.length} ingredient${draft.rows.length !== 1 ? "s" : ""}`}</span>
            {history.length > 0 && <button className="ml-link" disabled={busy} onClick={undo}><Undo2 /> Undo</button>}
            <button className="ml-link" disabled={busy || draft.rows.length >= 40} onClick={() => editLine(-1)}><Plus /> Add</button>
          </div>
          {draft.rows.length > 0 && <ul className="ml-lines">
            {draft.rows.map((row, i) => {
              const issue = reviewIssue(row);
              const unit = row.food?.unit ?? row.unit ?? "g";
              return <li key={i} data-missing={!!issue || undefined} data-changed={history.length && history[history.length - 1].rows[i] !== row || undefined}>
                <div className="ml-between">
                  <button className="ml-identity" disabled={busy} onClick={() => editLine(i)} aria-label={`Edit ${row.label}`}>
                    <IngredientIcon item={row} /><span><strong>{row.label}</strong><small>{matchLabel(row)}</small></span>
                  </button>
                  <label className="ml-weight"><input aria-label={`${row.label} ${row.pack !== undefined ? "meat only " : ""}(${unit})`}
                    type="number" inputMode="decimal" enterKeyHint="done" min="0.1" max="5000" step="any" value={row.amount} placeholder="Enter" disabled={busy}
                    onFocus={event => { originalWeight.current = draft; event.target.select(); }}
                    onChange={event => weight(i, event.target.value)} />{unit}</label>
                </div>
                {row.food && <IngredientNutrition food={row.food} amount={issue ? undefined : Number(row.amount)} />}
                {row.pack !== undefined && <button className="ml-pack" disabled={busy} onClick={() => editLine(i)}><CornerDownRight />
                  {row.pack ? `${row.pack} g bone-in pack` : "Pack weight"} · meat only <Pencil /></button>}
                {issue && <p>{issue}</p>}
              </li>;
            })}
          </ul>}
          {draft.videoId && <RecipeVideo videoId={draft.videoId} />}
          {!!history.length && !draft.kcal && history[history.length - 1].kcal != null &&
            <p className="nt-muted">Calories recalculated from your ingredients.</p>}
        </div>
        {needsLabel ? <button className="ml-keep" onClick={() => editLine(draft.rows.indexOf(needsLabel))} disabled={busy}>
          <BookOpen />Enter a label for {needsLabel.label} to save a recipe</button> :
          <button className="ml-keep" role="switch" aria-checked={keep} disabled={busy}
            onClick={() => setKeep(!keep)}><BookOpen />{previous === "Recipes" || existing ? "Save as a new recipe" : "Save to Recipes"}<i /></button>}
        <div className="ml-footer">
          {alerts}
          {!edit && !busy && <div className="ml-suggestions">
            {["Change", "Add", "Remove"].map(label =>
              <button type="button" key={label} onClick={() => {
                setEdit(`${label} `);
                followUp.current?.focus();
              }}>{label === "Change" ? "Change weight" : `${label} food`}</button>)}
          </div>}
          <form className="ml-follow" onSubmit={event => { event.preventDefault(); void interpret(edit); }}
            onPointerDown={event => {
              // In WebKit, blurring the text field can move Apply between touch-down and click.
              if (event.target instanceof Element && event.target.closest("button") && document.activeElement === followUp.current) {
                event.preventDefault();
              }
            }}>
            {voiceButton}
            <textarea ref={followUp} aria-label="Describe a change" rows={1} value={edit} maxLength={1200} readOnly={busy}
              placeholder="Say or type a change…" enterKeyHint="send" onChange={event => setEdit(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void interpret(edit);
                }
              }} />
            <button type="submit" aria-label="Apply edits" disabled={busy || !edit.trim()}>{edit.trim() ? "Apply" : <ArrowUp />}</button>
          </form>
          <button className="ca-button ml-save" disabled={!ready || busy || !!edit.trim()} onClick={confirm}>
            {existing ? "Save changes" : "Save meal"}</button>
        </div>
      </>}
      {mode === "Ingredient" && line && <div className="ml-scroll nt-stack">
        <DialogTitle>Edit ingredient</DialogTitle><h3>{line.label}</h3>
        {line.food && line.food.name !== line.label && <p>{line.food.name}</p>}
        {line.pack !== undefined && <label className="nt-field">Pack including bones (g)<input type="number" inputMode="decimal"
          value={line.pack} onChange={event => setLine({ ...line, pack: event.target.value })} /></label>}
        <label className="nt-field">{line.pack !== undefined ? "Meat without bone" : "Weight"} ({line.food?.unit ?? line.unit ?? "g"})
          <input type="number" min="0.1" max="5000" step="any" inputMode="decimal" value={line.amount}
            onChange={event => setLine({ ...line, amount: event.target.value, note: undefined })} /></label>
        {line.food && <IngredientNutrition food={line.food} amount={reviewIssue(line) ? undefined : Number(line.amount)} detailed />}
        {alerts}
        {line.food && <button className="ca-button" onClick={() => applyLine()}>Apply changes</button>}
        {line.food && <><CatalogDetails food={line.food} />
          {line.food.source === "barcode" && <a className="nt-muted" href={`https://world.openfoodfacts.org/product/${line.food.sourceId}`}
            target="_blank" rel="noreferrer">Open Food Facts package label</a>}</>}
        <button className="ca-button ca-button-secondary" onClick={() => open("Search")}>Choose another match</button>
        <button className="ml-link" onClick={() => { setManualName(line.label); open("Manual"); }}>Enter label instead</button>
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
  </Dialog>;
}
