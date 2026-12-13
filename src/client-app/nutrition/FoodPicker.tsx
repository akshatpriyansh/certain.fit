import { useState, type FormEvent } from "react";
import { Barcode, BookOpen, ChefHat, ChevronLeft, ChevronRight, Plus, Search, Utensils } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import BarcodeLookup from "./BarcodeLookup";
import { findFoods } from "./catalog";
import {
  macros, mealSlots, nutrientInfo, number, recipeNutrients, scaled, youtubeVideoId,
  type Food, type Ingredient, type MealSlot, type Nutrient, type Nutrients, type Recipe,
} from "./model";

export type Catalog = {
  foods: Food[];
  loading: boolean;
  error: string;
  retry: () => void;
};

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

export function FoodSearch({ catalog, onPick, compact = false }: { catalog: Catalog; onPick: (food: Food) => void; compact?: boolean }) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("All");
  const [showAll, setShowAll] = useState(false);
  const results = findFoods(catalog.foods, query, group);
  const categories = [...new Set(catalog.foods.map(({ category }) => category))];
  const limit = compact ? 6 : 12;

  return (
    <div className="nt-stack">
      <label className="nt-search">
        <Search size={18} aria-hidden="true" />
        <input type="search" aria-label="Search Indian foods" placeholder="Search roti, dal, idli…" value={query} onChange={(event) => {
          setQuery(event.currentTarget.value);
          setShowAll(false);
        }} />
      </label>
      {!compact && !catalog.loading && categories.length > 0 && (
        <label className="nt-field nt-category">Category
          <select value={group} onChange={(event) => { setGroup(event.currentTarget.value); setShowAll(false); }}>
            <option>All</option>
            {categories.map((category) => <option key={category}>{category}</option>)}
          </select>
        </label>
      )}
      {catalog.loading && <p className="nt-muted" role="status">Loading Indian foods…</p>}
      {catalog.error && <div role="alert" className="nt-stack"><p className="nt-error">{catalog.error}</p>
        <button type="button" className="nt-text-button" onClick={catalog.retry}>Retry catalogue</button></div>}
      {!catalog.loading && !catalog.error && results.length === 0 && <p className="nt-muted">No match. Try another spelling or add it manually.</p>}
      <ul className="nt-choice-list" role="list">
        {results.slice(0, showAll ? undefined : limit).map((food) => (
          <li key={food.id}>
            <button type="button" className="nt-choice" onClick={() => onPick(food)}>
              <span><strong>{food.name}</strong><small>{food.portionLabel} · {food.portion} {food.unit}</small></span>
              <span className="nt-choice-end">{number(food.nutrients.calories * food.portion / 100, 0)} kcal <Plus size={16} aria-hidden="true" /></span>
            </button>
          </li>
        ))}
      </ul>
      {!showAll && results.length > limit && <button className="nt-text-button" type="button" onClick={() => setShowAll(true)}>Show all {results.length} matches</button>}
      {!compact && <p className="nt-muted">Generic food estimates from <a href="https://fdc.nal.usda.gov/" target="_blank" rel="noreferrer">USDA FoodData Central</a>. Homemade portions and ingredients vary.</p>}
    </div>
  );
}

const labelNutrients: Nutrient[] = ["calories", ...macros, "fiber", "sugar", "saturatedFat", "sodium", "calcium", "iron", "magnesium", "potassium", "zinc", "vitaminC", "vitaminB12", "vitaminD", "folate", "vitaminA"];

function ManualFood({ onFood }: { onFood: (food: Food) => void }) {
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
      <label className="nt-field">Food name<input name="name" required maxLength={100} onChange={(event) => event.currentTarget.setCustomValidity("")} /></label>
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
  const [quantity, setQuantity] = useState(String(food?.portion ?? 1));
  const amount = Number(quantity);
  const valid = amount >= 0.1 && amount <= (recipe ? 50 : 5000);
  const value = food ? scaled(food.nutrients, valid ? amount / 100 : 0) : recipe ? recipeNutrients(recipe, valid ? amount : 0) : undefined;
  const source = food?.source === "usda" ? `https://fdc.nal.usda.gov/food-details/${food.sourceId}/nutrients` :
    food?.source === "barcode" ? `https://world.openfoodfacts.org/product/${food.sourceId}` : undefined;

  return (
    <form className="nt-stack" onSubmit={(event) => { event.preventDefault(); if (valid) onSave(amount); }}>
      <h3 className="nt-form-heading">{food?.name ?? recipe?.name}</h3>
      {recipe?.videoId && <RecipeVideo videoId={recipe.videoId} />}
      <div className="nt-fields">
        <label className="nt-field">{food ? `Portion (${food.unit})` : "Servings"}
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

export function RecipeBuilder({ catalog, existing, onSave }: {
  catalog: Catalog; existing?: Recipe; onSave: (recipe: Recipe) => string | null;
}) {
  const [name, setName] = useState(existing?.name ?? "");
  const [servings, setServings] = useState(String(existing?.servings ?? 1));
  const [video, setVideo] = useState(existing?.videoId ? `https://www.youtube.com/watch?v=${existing.videoId}` : "");
  const [ingredients, setIngredients] = useState<Ingredient[]>(existing?.ingredients ?? []);
  const [selected, setSelected] = useState<Food>();
  const [quantity, setQuantity] = useState("");
  const [adding, setAdding] = useState(false);
  const [manual, setManual] = useState(false);
  const [error, setError] = useState("");
  const id = youtubeVideoId(video);

  function addIngredient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(quantity);
    if (!selected || amount < 0.1 || amount > 5000) return;
    setIngredients([...ingredients, { food: selected, amount }]);
    setSelected(undefined);
    setAdding(false);
    setManual(false);
    setError("");
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (video.trim() && !id) { setError("Use a YouTube video link, not a playlist or channel."); return; }
    if (!ingredients.length) { setError("Add at least one ingredient to calculate nutrition."); return; }
    if (!name.trim()) { setError("Enter a recipe name."); return; }
    const result = onSave({ id: existing?.id ?? crypto.randomUUID(), name: name.trim(), servings: Number(servings), ingredients, videoId: id });
    if (result) setError(result);
  }

  function pick(food: Food) {
    setSelected(food);
    setQuantity(String(food.portion));
    setManual(false);
  }

  const preview = ingredients.length > 0 && Number(servings) > 0 ? recipeNutrients({
    id: "", name, ingredients, servings: Number(servings),
  }) : undefined;

  return (
    <div className="nt-stack">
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
          <button type="button" className="ca-button ca-button-secondary" onClick={() => { setAdding(!adding); setSelected(undefined); setManual(false); }}
            disabled={!adding && ingredients.length >= 40}><Plus size={16} aria-hidden="true" /> {adding ? "Close ingredient picker" : "Add ingredient"}</button>
          <button className="ca-button" type="submit">Save recipe</button>
        </div>
      </form>
      {adding && <div className="nt-inset nt-stack">
        {selected ? <form className="nt-stack" onSubmit={addIngredient}>
          <label className="nt-field">{selected.name} ({selected.unit})
            <input type="number" min={0.1} max={5000} step="any" required inputMode="decimal" value={quantity}
              onChange={(event) => setQuantity(event.currentTarget.value)} />
          </label>
          <div className="nt-actions"><button className="ca-button" type="submit">Confirm ingredient</button>
            <button className="nt-text-button" type="button" onClick={() => setSelected(undefined)}>Choose another</button></div>
        </form> : manual ? <ManualFood onFood={pick} /> : <>
          <FoodSearch catalog={catalog} compact onPick={pick} />
          <button type="button" className="nt-text-button" onClick={() => setManual(true)}>Enter ingredient manually</button>
        </>}
      </div>}
    </div>
  );
}

type PickerMode = "Foods" | "Recipes" | "Barcode" | "Manual";
const pickerModes = [
  { name: "Foods", icon: Utensils }, { name: "Recipes", icon: BookOpen },
  { name: "Barcode", icon: Barcode }, { name: "Manual", icon: ChefHat },
] as const;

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

  function submit(quantity: number) {
    const result = food ? addFood(food, quantity, slot) : recipe ? addRecipe(recipe, quantity, slot) : "Select food or a recipe first.";
    if (result) setError(result);
    else close();
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="nt-dialog">
        <DialogTitle>{editing ? (editing.recipe ? "Edit recipe" : "New recipe") : food || recipe ? "Log a portion" : "Add to diary"}</DialogTitle>
        <DialogDescription className="sr-only">Choose food or a saved recipe, scan a barcode, or enter a nutrition label.</DialogDescription>
        {(food || recipe || editing) && <button className="nt-text-button" aria-label="Back to food picker" type="button" onClick={() => {
          setFood(undefined); setRecipe(undefined); setEditing(undefined); setError("");
        }}><ChevronLeft size={15} aria-hidden="true" /> Back</button>}
        {editing ? <RecipeBuilder catalog={catalog} existing={editing.recipe} onSave={(value) => {
          const result = saveRecipe(value);
          if (!result) { setEditing(undefined); setRecipe(value); }
          return result;
        }} /> : food || recipe ? <PortionForm key={food?.id ?? recipe?.id} food={food} recipe={recipe} slot={slot} setSlot={setSlot} availableSlots={availableSlots} onSave={submit} /> : <>
          <div className="nt-picker-modes" role="group" aria-label="How to add food">
            {pickerModes.map(({ name, icon: Icon }) => <button key={name} type="button" aria-pressed={mode === name} onClick={() => setMode(name)}>
              <Icon size={16} aria-hidden="true" /> {name}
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
                  <span><strong>{item.name}</strong><small>{number(recipeNutrients(item).calories, 0)} kcal per serving</small></span>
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
