import { useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Barcode, BookOpen, ChefHat, ChevronLeft, ChevronRight, Plus, Search, Utensils } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import BarcodeLookup from "./BarcodeLookup";
import { findIngredients } from "./catalog";
import { recipePlate } from "./meal-card";
import {
  catalogLabels, macros, mealSlots, nutrientInfo, number, recipeNutrients, scaled, youtubeVideoId,
  type Food, type Ingredient, type MealSlot, type Nutrient, type Nutrients, type Recipe,
} from "./model";

export type Catalog = {
  foods: Food[];
  loading: boolean;
  error: string;
  retry: () => void;
};

function RecipeIcon({ recipe }: { recipe: Recipe }) {
  const plate = recipePlate(recipe.name, recipe.ingredients.map(({ food }) => food.name));
  return <i aria-hidden="true" data-plate={plate}>{plate === "dish" && <ChefHat size={24} />}</i>;
}

export function RecipeVideo({ videoId }: { videoId: string }) {
  const [unavailable, setUnavailable] = useState(false);
  return (
    <a className="nt-video" href={`https://www.youtube.com/watch?v=${videoId}`} target="_blank" rel="noreferrer">
      {!unavailable && <img src={`https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`} alt="" loading="lazy"
        referrerPolicy="no-referrer" onError={() => setUnavailable(true)} />}
      <span>Watch on YouTube <ChevronRight size={14} aria-hidden="true" /></span>
    </a>
  );
}

export function MealSelect({ value, onChange, slots = mealSlots }: { value: MealSlot; onChange: (value: MealSlot) => void; slots?: readonly MealSlot[] }) {
  return (
    <label className="nt-field">Meal
      <select value={value} onChange={(event) => {
        const selected = slots.find((slot) => slot === event.currentTarget.value);
        if (selected) onChange(selected);
      }}>
        {slots.map((slot) => <option key={slot}>{slot}</option>)}
      </select>
    </label>
  );
}

function FoodSources() {
  return (
    <details className="nt-disclosure">
      <summary>Food data &amp; estimates <ChevronRight size={16} aria-hidden="true" /></summary>
      <p className="nt-muted">Figures are per 100 g of edible ingredient. AI upper estimates are not guaranteed maximums. Provisional estimates need further confirmation.</p>
      <p className="nt-muted">Selected and adapted from <a href="https://fdc.nal.usda.gov/" target="_blank" rel="noreferrer">USDA FoodData Central</a>,{" "}
        <a href="https://www.gov.uk/government/publications/composition-of-foods-integrated-dataset-cofid" target="_blank" rel="noreferrer">UK CoFID</a> © Crown copyright 2021
        (contains public sector information licensed under the <a href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" target="_blank" rel="noreferrer">Open Government Licence v3.0</a>),
        and <a href="https://www.mext.go.jp/a_menu/syokuhinseibun/mext_00001.html" target="_blank" rel="noreferrer">MEXT Japan 2023</a>.</p>
      <p className="nt-muted">Adapted under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>:{" "}
        <a href="https://www.foodstandards.gov.au/science-data/food-nutrient-databases/ausnut/data-files" target="_blank" rel="noreferrer">AUSNUT 2023</a> © Food Standards Australia New Zealand.
        Data: Katori Indian food nutrition dataset, <a href="https://getkatori.com/data" target="_blank" rel="noreferrer">getkatori.com/data</a> (Shivam Verma, 2026.11.17).
        Provisional estimates: <a href="https://doi.org/10.5281/zenodo.24242844" target="_blank" rel="noreferrer">Surya Challa / TheBarbellCrew v2</a>.</p>
    </details>
  );
}

function CatalogDetails({ food }: { food: Food }) {
  const info = food.catalog;
  if (!info) return null;
  const [provider, code] = info.reference.split(":");
  const usda = provider === "usda" || provider === "label";
  const url = usda ? `https://fdc.nal.usda.gov/food-details/${code}/nutrients` :
    provider === "maker" ? "https://www.themakhana.in/products/raw-phool-makhana" :
    provider === "katori" ? `https://getkatori.com/calories/${code}` : undefined;
  return (
    <div className="nt-muted">
      <p>{catalogLabels[info.method]} · {number(food.nutrients.calories, 0)} kcal per 100 g · {info.preparation}</p>
      {info.method === "ai_upper_estimate" && <p>A higher-calorie example, not a maximum.</p>}
      {info.method === "label_only" && <p>Use only for this product{info.gtin ? ` (${info.gtin})` : ""}. Check your pack.</p>}
      {info.note && info.note !== food.name && <p>{info.note}</p>}
      {info.carbBasis !== "total" && <p>{info.carbBasis === "unspecified" ? "Carb definition unspecified" : "Available carbs only"}. Shown here but not added to total carbs.</p>}
      {url ? <a href={url} target="_blank" rel="noreferrer">{usda ? `USDA ${code}` : "Source details"}</a>
        : provider !== "ai-upper" && <p>Source: {provider === "barbell" ? "TheBarbellCrew" : provider.toUpperCase()} · {code}</p>}
    </div>
  );
}

export function FoodSearch({ catalog, onPick, onManual }: {
  catalog: Catalog; onPick: (food: Food) => void; onManual?: (name: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("All");
  const [typing, setTyping] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const pageSize = onManual ? 6 : 12;
  const [limit, setLimit] = useState(pageSize);
  const { matches, alternatives } = useMemo(() => findIngredients(catalog.foods, query, group), [catalog.foods, query, group]);
  const categories = useMemo(() => [...new Set(catalog.foods.map(({ category }) => category))], [catalog.foods]);

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [query, group]);

  function finishTyping() {
    input.current?.blur();
    setTyping(false);
  }

  return (
    <div className="nt-ingredient-search" data-typing={typing || undefined}>
      <div className="nt-search-bar">
        <label className="nt-search">
          <Search size={18} aria-hidden="true" />
          <input ref={input} type="search" aria-label="Search ingredients" placeholder="Search mutton, curd, rice…"
            enterKeyHint="done" autoComplete="off" autoCorrect="off" autoCapitalize="none"
            value={query} onFocus={() => setTyping(true)} onKeyDown={event => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) finishTyping();
            }} onChange={event => {
              setQuery(event.currentTarget.value);
              setLimit(pageSize);
            }} />
        </label>
        {typing && <button type="button" className="nt-text-button" onClick={finishTyping}>Done</button>}
      </div>
      {!onManual && !catalog.loading && categories.length > 0 && (
        <label className="nt-field nt-category">Category
          <select value={group} onChange={(event) => { setGroup(event.currentTarget.value); setLimit(pageSize); }}>
            <option>All</option>
            {categories.map((category) => <option key={category}>{category}</option>)}
          </select>
        </label>
      )}
      <div ref={scroll} className="nt-ingredient-results" role="region" aria-label="Matching ingredients">
        {typing && group !== "All" && <button type="button" className="nt-text-button" onClick={() => setGroup("All")}>Clear filter: {group}</button>}
        {catalog.loading && <p className="nt-muted" role="status">Loading ingredients…</p>}
        {catalog.error && <div role="alert" className="nt-stack"><p className="nt-error">{catalog.error}</p>
          <button type="button" className="nt-text-button" onClick={catalog.retry}>Retry catalogue</button></div>}
        {!catalog.loading && !catalog.error && !matches.length && <p className="nt-muted" role="status">No ingredient found. Try another spelling or enter it manually.</p>}
        {alternatives && <p className="nt-muted" role="status">No exact match. Generic alternatives below use raw meat weight without bones.</p>}
        <ul className="nt-choice-list" role="list">
          {matches.slice(0, limit).map(food => {
            const info = food.catalog;
            const needsLabel = onManual && info && (info.method !== "reference" || info.carbBasis !== "total" || info.excludeFromRecipes);
            return <li key={food.id}>
              <button type="button" className="nt-choice" onClick={() => needsLabel ? onManual(food.name) : onPick(food)}>
                <span><strong>{food.name}</strong><small>Per 100 {food.unit}{info ? ` · ${info.preparation} · ${catalogLabels[info.method]}` :
                  food.source === "barcode" ? " · My scanned product" : food.source === "manual" ? " · My food" : ""}</small></span>
                <span className="nt-choice-end">{needsLabel ? "Enter label" : `${number(food.nutrients.calories, 0)} kcal`} <Plus size={16} aria-hidden="true" /></span>
              </button>
            </li>;
          })}
        </ul>
        {matches.length > limit && <button className="nt-text-button" type="button" onClick={() => setLimit(limit + pageSize)}>Show more ({limit} of {matches.length})</button>}
        {onManual ? <button type="button" className="nt-text-button" onClick={() => onManual(query.trim())}>Enter ingredient manually</button> : <FoodSources />}
      </div>
    </div>
  );
}

const labelNutrients: Nutrient[] = ["calories", ...macros, "fiber", "sugar", "saturatedFat", "sodium", "calcium", "iron", "magnesium", "potassium", "zinc", "vitaminC", "vitaminB12", "vitaminD", "folate", "vitaminA"];

function ManualFood({ onFood, initialName = "" }: { onFood: (food: Food) => void; initialName?: string }) {
  const [unit, setUnit] = useState<Food["unit"]>("g");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    if (!name) {
      const input = event.currentTarget.elements.namedItem("name");
      if (input instanceof HTMLInputElement) { input.setCustomValidity("Enter a food name."); input.reportValidity(); }
      return;
    }
    const nutrients: Nutrients = { calories: Number(data.get("calories")) };
    for (const key of labelNutrients) {
      const value = data.get(key);
      if (typeof value === "string" && value.trim()) nutrients[key] = Number(value);
    }
    onFood({ id: crypto.randomUUID(), name, category: "Manual", unit, aliases: [],
      portion: 100, portionLabel: `100 ${unit}`, source: "manual", nutrients });
  }
  return (
    <form className="nt-stack" onSubmit={submit}>
      <label className="nt-field">Food name<input name="name" defaultValue={initialName.slice(0, 100)} required maxLength={100} onChange={(event) => event.currentTarget.setCustomValidity("")} /></label>
      <label className="nt-field">Label basis
        <select value={unit} onChange={(event) => setUnit(event.currentTarget.value === "ml" ? "ml" : "g")}>
          <option value="g">Per 100 g</option><option value="ml">Per 100 ml</option>
        </select>
      </label>
      <p className="nt-muted">Enter the label values per 100 {unit}. Leave unreported nutrients blank.</p>
      <div className="nt-fields">
        {labelNutrients.slice(0, 4).map((key) => (
          <label className="nt-field" key={key}>{nutrientInfo[key].label} ({nutrientInfo[key].unit})
            <input name={key} type="number" inputMode="decimal" min={0} step="any" max={100000} required={key === "calories"} />
          </label>
        ))}
      </div>
      <details className="nt-disclosure">
        <summary>More nutrients <ChevronRight size={16} aria-hidden="true" /></summary>
        <div className="nt-fields">
          {labelNutrients.slice(4).map((key) => (
            <label className="nt-field" key={key}>{nutrientInfo[key].label} ({nutrientInfo[key].unit})
              <input name={key} type="number" inputMode="decimal" min={0} max={100000} step="any" />
            </label>
          ))}
        </div>
      </details>
      <button className="ca-button" type="submit">Continue to portion</button>
    </form>
  );
}

function PortionForm({ food, recipe, slot, setSlot, availableSlots = mealSlots, onSave }: {
  food?: Food; recipe?: Recipe; slot: MealSlot; setSlot: (slot: MealSlot) => void;
  availableSlots?: readonly MealSlot[];
  onSave: (quantity: number) => void;
}) {
  const [quantity, setQuantity] = useState(food?.catalog ? "" : String(food?.portion ?? 1));
  const amount = Number(quantity);
  const valid = amount >= 0.1 && amount <= (recipe ? 50 : 5000);
  const value = food ? scaled(food.nutrients, valid ? amount / 100 : 0) : recipe ? recipeNutrients(recipe, valid ? amount : 0) : undefined;
  const source = food?.source === "usda" ? `https://fdc.nal.usda.gov/food-details/${food.sourceId}/nutrients` :
    food?.source === "barcode" ? `https://world.openfoodfacts.org/product/${food.sourceId}` : undefined;

  return (
    <form className="nt-stack" onSubmit={(event) => { event.preventDefault(); if (valid) onSave(amount); }}>
      <h3 className="nt-form-heading">{food?.name ?? recipe?.name}</h3>
      {food?.catalog && <CatalogDetails food={food} />}
      {recipe?.videoId && <RecipeVideo videoId={recipe.videoId} />}
      <div className="nt-fields">
        <label className="nt-field">{food?.catalog ? "Weight (g)" : food ? `Portion (${food.unit})` : "Servings"}
          <input type="number" min={0.1} max={recipe ? 50 : 5000} step="any" inputMode="decimal" required value={quantity}
            onChange={(event) => setQuantity(event.currentTarget.value)} />
        </label>
        <MealSelect value={slot} onChange={setSlot} slots={availableSlots} />
      </div>
      {value && valid && <div className="nt-portion-summary">
        <strong>{number(value.calories, 0)} kcal</strong>
        {macros.map((key) => <span key={key}>{nutrientInfo[key].label} {value[key] === undefined ? "—" : `${number(value[key])} g`}</span>)}
      </div>}
      {source && <a className="nt-muted" href={source} target="_blank" rel="noreferrer">{food?.source === "barcode" ? "Open Food Facts package label" : "USDA food record"}</a>}
      <button className="ca-button" type="submit" disabled={!valid}>Add to {slot.toLowerCase()}</button>
    </form>
  );
}

export function RecipeBuilder({ catalog, existing, onSave, onBack }: {
  catalog: Catalog; existing?: Recipe; onSave: (recipe: Recipe) => string | null; onBack: () => void;
}) {
  const [name, setName] = useState(existing?.name ?? "");
  const [servings, setServings] = useState(String(existing?.servings ?? 1));
  const [video, setVideo] = useState(existing?.videoId ? `https://www.youtube.com/watch?v=${existing.videoId}` : "");
  const [ingredients, setIngredients] = useState<Ingredient[]>(existing?.ingredients ?? []);
  const [selected, setSelected] = useState<Food>();
  const [quantity, setQuantity] = useState("");
  const [adding, setAdding] = useState(false);
  const [manualName, setManualName] = useState<string>();
  const [error, setError] = useState("");
  const id = youtubeVideoId(video);

  function addIngredient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(quantity);
    if (!selected || !Number.isFinite(amount) || amount < 0.1 || amount > 5000) return;
    // Keep v1 recipe files readable by older clients. The catalog metadata carries the exact provenance.
    const snapshot: Food = selected.source === "catalog" ? { ...selected, aliases: [], source: "manual" } : selected;
    setIngredients([...ingredients, { food: snapshot, amount }]);
    setSelected(undefined);
    setAdding(false);
    setManualName(undefined);
    setError("");
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (video.trim() && !id) { setError("Paste a link to a single YouTube video."); return; }
    if (!ingredients.length) { setError("Add at least one ingredient to calculate nutrition."); return; }
    if (!name.trim()) { setError("Enter a recipe name."); return; }
    const result = onSave({ id: existing?.id ?? crypto.randomUUID(), name: name.trim(), servings: Number(servings), ingredients, videoId: id });
    if (result) setError(result);
  }

  function pick(food: Food) {
    setSelected(food);
    setQuantity(food.catalog ? "" : String(food.portion));
    setManualName(undefined);
  }

  if (adding) {
    return <>
      <DialogTitle>Add ingredient</DialogTitle>
      <button type="button" className="nt-text-button nt-picker-back" onClick={() => {
        if (selected || manualName !== undefined) {
          setSelected(undefined);
          setManualName(undefined);
        } else setAdding(false);
      }}><ChevronLeft size={15} aria-hidden="true" /> {selected || manualName !== undefined ? "Choose another" : "Back to recipe"}</button>
      {selected ? <form className="nt-stack" onSubmit={addIngredient}>
        <label className="nt-field">{selected.name} ({selected.unit})
          <input type="number" min={0.1} max={5000} step="any" required inputMode="decimal" value={quantity}
            onChange={(event) => setQuantity(event.currentTarget.value)} />
        </label>
        {selected.catalog && <CatalogDetails food={selected} />}
        <button className="ca-button" type="submit">Confirm ingredient</button>
      </form> : manualName !== undefined ? <>
        <p className="nt-muted">Enter the product label values to use this ingredient in your recipe.</p>
        <ManualFood onFood={pick} initialName={manualName} />
      </> : <FoodSearch catalog={catalog} onPick={pick} onManual={setManualName} />}
    </>;
  }

  const preview = ingredients.length > 0 && Number(servings) > 0 ? recipeNutrients({
    id: "", name, ingredients, servings: Number(servings),
  }) : undefined;

  return (
    <>
      <DialogTitle>{existing ? "Edit recipe" : "New recipe"}</DialogTitle>
      <button type="button" className="nt-text-button" aria-label="Back to food picker" onClick={onBack}><ChevronLeft size={15} aria-hidden="true" /> Back</button>
      <form className="nt-stack" onSubmit={save}>
        <div className="nt-fields">
          <label className="nt-field">Recipe name<input required value={name} onChange={(event) => setName(event.currentTarget.value)} maxLength={100} /></label>
          <label className="nt-field">Total servings<input type="number" min={1} max={50} step={1} required value={servings} onChange={(event) => setServings(event.currentTarget.value)} /></label>
        </div>
        <label className="nt-field">YouTube link <span className="nt-muted">(optional)</span>
          <input type="url" maxLength={500} placeholder="https://youtu.be/…" value={video} onChange={(event) => setVideo(event.currentTarget.value)} />
        </label>
        {id && <RecipeVideo key={id} videoId={id} />}
        <ul className="nt-choice-list" role="list">
          {ingredients.map(({ food, amount }, index) => (
            <li className="nt-choice nt-static-choice" key={`${food.id}-${index}`}>
              <span><strong>{food.name}</strong><small>{number(amount)} {food.unit}</small></span>
              <button className="nt-text-button" type="button" aria-label={`Remove ${food.name} ingredient ${index + 1}`} onClick={() => setIngredients(ingredients.filter((_, n) => n !== index))}>Remove</button>
            </li>
          ))}
        </ul>
        {preview && <p className="nt-muted">{number(preview.calories, 0)} kcal per serving</p>}
        {error && <p role="alert" className="nt-error">{error}</p>}
        <div className="nt-actions">
          <button type="button" className="ca-button ca-button-secondary" onClick={() => setAdding(true)}
            disabled={ingredients.length >= 40}><Plus size={16} aria-hidden="true" /> Add ingredient</button>
          <button className="ca-button" type="submit">Save recipe</button>
        </div>
      </form>
    </>
  );
}

type PickerMode = "Foods" | "Recipes" | "Barcode" | "Manual";
const pickerModes = [
  { name: "Foods", icon: Utensils }, { name: "Recipes", icon: BookOpen },
  { name: "Barcode", icon: Barcode }, { name: "Manual", icon: ChefHat },
] as const;

function usePickerViewport(dialog: HTMLDivElement | null) {
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!dialog || !viewport) return;
    // WebKit can pan the visual viewport as well as shrink it when focusing an input.
    const sync = () => {
      dialog.style.setProperty("--nt-visible-top", `${Math.max(0, viewport.offsetTop)}px`);
      dialog.style.setProperty("--nt-visible-height", `${viewport.height}px`);
    };
    sync();
    viewport.addEventListener("resize", sync);
    viewport.addEventListener("scroll", sync);
    return () => {
      viewport.removeEventListener("resize", sync);
      viewport.removeEventListener("scroll", sync);
    };
  }, [dialog]);
}

export function FoodPicker({ catalog, recipes, initialSlot, initialMode, availableSlots = mealSlots, close, addFood, addRecipe, saveRecipe }: {
  catalog: Catalog; recipes: Recipe[]; initialSlot: MealSlot; initialMode: PickerMode;
  availableSlots?: readonly MealSlot[];
  close: () => void; addFood: (food: Food, amount: number, slot: MealSlot) => string | null;
  addRecipe: (recipe: Recipe, servings: number, slot: MealSlot) => string | null;
  saveRecipe: (recipe: Recipe) => string | null;
}) {
  const [mode, setMode] = useState(initialMode);
  const [slot, setSlot] = useState(initialSlot);
  const [food, setFood] = useState<Food>();
  const [recipe, setRecipe] = useState<Recipe>();
  const [editing, setEditing] = useState<{ recipe?: Recipe }>();
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<HTMLDivElement | null>(null);
  usePickerViewport(dialog);

  function back() {
    setFood(undefined);
    setRecipe(undefined);
    setEditing(undefined);
    setError("");
  }

  function submit(quantity: number) {
    const result = food ? addFood(food, quantity, slot) : recipe ? addRecipe(recipe, quantity, slot) : "Select food or a recipe first.";
    if (result) setError(result);
    else close();
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent ref={setDialog} className="nt-dialog nt-food-picker">
        {!editing && <DialogTitle>{food || recipe ? "Log a portion" : "Add to diary"}</DialogTitle>}
        <DialogDescription className="sr-only">Choose an ingredient or a saved recipe, scan a barcode, or enter a nutrition label.</DialogDescription>
        {(food || recipe) && <button className="nt-text-button" aria-label="Back to food picker" type="button" onClick={back}>
          <ChevronLeft size={15} aria-hidden="true" /> Back</button>}
        {editing ? <RecipeBuilder catalog={catalog} existing={editing.recipe} onBack={back} onSave={(value) => {
          const result = saveRecipe(value);
          if (!result) { setEditing(undefined); setRecipe(value); }
          return result;
        }} /> : food || recipe ? <PortionForm key={food?.id ?? recipe?.id} food={food} recipe={recipe} slot={slot} setSlot={setSlot} availableSlots={availableSlots} onSave={submit} /> : <>
          <div className="nt-picker-modes" role="group" aria-label="How to add food">
            {pickerModes.map(({ name, icon: Icon }) => <button key={name} type="button" aria-pressed={mode === name} onClick={() => setMode(name)}>
              <Icon size={16} aria-hidden="true" /> {name === "Foods" ? "Ingredients" : name}
            </button>)}
          </div>
          {mode === "Foods" && <FoodSearch catalog={catalog} onPick={setFood} />}
          {mode === "Barcode" && <BarcodeLookup onFood={setFood} onManual={() => setMode("Manual")} />}
          {mode === "Manual" && <ManualFood onFood={setFood} />}
          {mode === "Recipes" && <div className="nt-stack">
            <button className="ca-button" type="button" onClick={() => setEditing({})}><Plus size={16} aria-hidden="true" /> New recipe</button>
            {!recipes.length && <p className="nt-muted">Save a favourite meal to log it again in one step.</p>}
            <ul className="nt-choice-list" role="list">
              {recipes.map((item) => <li className="nt-recipe-choice" key={item.id}>
                <button className="nt-choice" type="button" onClick={() => setRecipe(item)}>
                  <span className="nt-recipe-label">
                    <RecipeIcon recipe={item} />
                    <span><strong>{item.name}</strong><small>{number(recipeNutrients(item).calories, 0)} kcal per serving</small></span>
                  </span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
                <button className="nt-text-button" type="button" aria-label={`Edit ${item.name}`} onClick={() => setEditing({ recipe: item })}>Edit</button>
              </li>)}
            </ul>
          </div>}
        </>}
        {error && <p className="nt-error" role="alert">{error}</p>}
      </DialogContent>
    </Dialog>
  );
}
