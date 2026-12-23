import { useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ChefHat, ChevronLeft, ChevronRight, Plus, Search } from "lucide-react";
import { DialogTitle } from "@/components/ui/dialog";
import { countUnits, packageLabel, type CountUnit } from "../../../lib/food-package.js";
import { publicPackImage } from "../../../lib/food-label-search.js";
import { lunaCategory } from "../../../lib/luna-nutrition.js";
import { findIngredients } from "./catalog";
import { ApproximateTag, IngredientNutrition, NutritionLine } from "./IngredientNutrition";
import { normalizeLabel, type LabelReading } from "./nutrition-label";
import { recipePlate } from "./meal-card";
import {
  catalogLabels, ingredientPortion, mealSlots, nutrientInfo, nutrientKeys as labelNutrients, number, portionNutrition, recipeNutrients, youtubeVideoId,
  type Food, type Ingredient, type MealSlot, type Nutrients, type Recipe,
} from "./model";

export type Catalog = {
  foods: Food[];
  loading: boolean;
  error: string;
  retry: () => void;
};

export function SavedPackPhotos({ ingredients }: { ingredients: Ingredient[] }) {
  const [photos, setPhotos] = useState<Record<string, "loaded" | "failed">>({});
  const urls = [...new Set(ingredients.filter(item => item.food.category === lunaCategory)
    .map(item => item.imageUrl).filter((url): url is string => !!publicPackImage(url) && photos[url] !== "failed"))].slice(0, 2);
  if (!urls.length) return null;
  return <i className="nt-pack-photos" aria-hidden="true">
    {urls.map(url => <img key={url} src={url} alt="" loading="lazy" referrerPolicy="no-referrer" decoding="async"
      data-loaded={photos[url] === "loaded" || undefined}
      onLoad={event => {
        const { naturalWidth, naturalHeight } = event.currentTarget;
        setPhotos(current => ({ ...current, [url]: naturalWidth >= 32 && naturalHeight >= 32 ? "loaded" : "failed" }));
      }}
      onError={() => setPhotos(current => ({ ...current, [url]: "failed" }))} />)}
  </i>;
}

export function RecipeIcon({ recipe }: { recipe: Recipe }) {
  const plate = recipePlate(recipe.name, recipe.ingredients.map(({ food }) => food.name));
  return <>
    <SavedPackPhotos ingredients={recipe.ingredients} />
    <i aria-hidden="true" data-plate={plate}>{plate === "dish" && <ChefHat size={24} />}</i>
  </>;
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
      <p className="nt-muted">Pack photos: <a href="https://world.openfoodfacts.org/" target="_blank" rel="noreferrer">Open Food Facts contributors</a> (<a href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noreferrer">CC BY-SA</a>) and <a href="https://borges1896.com/in-en/products/pasta-india/" target="_blank" rel="noreferrer">Borges India</a>. A photo does not verify nutrition.</p>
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

export function CatalogDetails({ food }: { food: Food }) {
  const info = food.catalog;
  if (!info) return null;
  const [provider, code] = info.reference.split(":");
  const usda = provider === "usda" || provider === "label";
  const url = info.sourceUrl ?? (usda ? `https://fdc.nal.usda.gov/food-details/${code}/nutrients` :
    provider === "maker" ? "https://www.themakhana.in/products/raw-phool-makhana" :
    provider === "katori" ? `https://getkatori.com/calories/${code}` : undefined);
  return (
    <div className="nt-muted">
      <p>{catalogLabels[info.method]} · {number(food.nutrients.calories, 0)} kcal per 100 g · {info.preparation}</p>
      {info.method === "ai_upper_estimate" && <p>A higher-calorie example, not a maximum.</p>}
      {info.method === "label_only" && <p>Use only for this product{info.gtin ? ` (${info.gtin})` : ""}. Check your pack.</p>}
      {info.note && info.note !== food.name && <p>{food.id === "in-goat-meat-raw" ? "Generic raw goat meat." : info.note}</p>}
      {info.carbBasis !== "total" && <p>{info.carbBasis === "unspecified" ? "Carb definition unspecified" : "Available carbs only"}. Shown here but not added to total carbs.</p>}
      {url ? <a href={url} target="_blank" rel="noreferrer">{usda ? `USDA ${code}` : "Source details"}</a>
        : provider !== "ai-upper" && <p>Source: {provider === "barbell" ? "TheBarbellCrew" : provider.toUpperCase()} · {code}</p>}
    </div>
  );
}

export function FoodSearch({ catalog, onPick, onManual, initialQuery = "", recipeOnly = false }: {
  catalog: Catalog; onPick: (food: Food) => void; onManual?: (name: string) => void; initialQuery?: string; recipeOnly?: boolean;
}) {
  const [query, setQuery] = useState(initialQuery);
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
        {alternatives && <p className="nt-muted" role="status">No exact match. These are generic raw meat options.</p>}
        <ul className="nt-choice-list" role="list">
          {matches.slice(0, limit).map(food => {
            const info = food.catalog;
            const needsLabel = recipeOnly && onManual && info && (info.method !== "reference" || info.carbBasis !== "total" || info.excludeFromRecipes);
            return <li key={food.id}>
              <button type="button" className="nt-choice" onClick={() => needsLabel ? onManual(food.name) : onPick(food)}>
                <span>
                  <strong>{food.name}</strong>
                  <small><ApproximateTag food={food} />Per 100 {food.unit}{info ? ` · ${info.preparation} · ${catalogLabels[info.method]}` :
                    food.source === "barcode" ? " · My scanned product" : food.source === "manual" ? " · My food" : ""}</small>
                </span>
                <span className="nt-choice-end">{needsLabel && "Enter label"} <Plus size={16} aria-hidden="true" /></span>
                <NutritionLine values={portionNutrition(food, 100).nutrients} />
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

export function ManualFood({ onFood, initialName = "", reading }: {
  onFood: (food: Food) => void; initialName?: string; reading?: LabelReading;
}) {
  const [unit, setUnit] = useState<Food["unit"] | "">(reading ? reading.unit ?? "" : "g");
  const [units, setUnits] = useState<(CountUnit | "")[]>(() => reading?.servings?.length ? reading.servings.map(item => item.unit) : [""]);
  const [error, setError] = useState("");
  function chooseUnit(value: string) {
    setUnit(value === "ml" ? "ml" : "g");
    setUnits([""]);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!unit) { event.currentTarget.reportValidity(); return; }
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
    const basis = reading ? Number(data.get("basis")) : 100;
    const counts = data.getAll("pack-count");
    const weights = data.getAll("pack-amount");
    const servings = units.filter(Boolean).map((key, i) => ({
      unit: key, count: Number(counts[i]), amount: Number(weights[i]), evidence: "label",
    }));
    const parsed = packageLabel.safeParse({ version: 1, market: "IN", basis, servings,
      net: data.get("pack-net") ? Number(data.get("pack-net")) : undefined,
      servingSize: data.get("pack-size") ? Number(data.get("pack-size")) : undefined });
    if (!parsed.success) { setError("Check the printed serving count, unit and weight."); return; }
    onFood({ id: crypto.randomUUID(), name, category: "Manual", unit, aliases: [],
      portion: 100, portionLabel: `100 ${unit}`, source: "manual", nutrients: normalizeLabel(nutrients, basis), pack: parsed.data });
  }
  return (
    <form className="nt-stack" onSubmit={submit}>
      <label className="nt-field">Food name<input name="name" defaultValue={initialName.slice(0, 100)} required maxLength={100} onChange={(event) => event.currentTarget.setCustomValidity("")} /></label>
      {reading ? <>
        <p className="nt-notice">Check each value against a single column. Leave missing nutrients blank.</p>
        <div className="nt-fields">
          <label className="nt-field">Values per
            <input type="number" name="basis" inputMode="decimal" step="any" min={0.1} max={5000} required
              defaultValue={reading.basis} placeholder="Printed amount" />
          </label>
          <label className="nt-field">Label unit
            <select value={unit} required onChange={event => chooseUnit(event.currentTarget.value)}>
              <option value="" disabled>Choose unit</option><option value="g">grams (g)</option><option value="ml">millilitres (ml)</option>
            </select>
          </label>
        </div>
      </> : <>
        <label className="nt-field">Label basis
          <select value={unit} onChange={event => chooseUnit(event.currentTarget.value)}>
            <option value="g">Per 100 g</option><option value="ml">Per 100 ml</option>
          </select>
        </label>
        <p className="nt-muted">Enter calories per 100 {unit} from the label. Other nutrients are optional.</p>
      </>}
      <div className="nt-fields">
        {labelNutrients.slice(0, 4).map((key) => (
          <label className="nt-field" key={key}>{nutrientInfo[key].label} ({nutrientInfo[key].unit})
            <input name={key} type="number" inputMode="decimal" min={0} step="any" max={100000} required={key === "calories"}
              defaultValue={reading?.values[key]} />
          </label>
        ))}
      </div>
      <details className="nt-disclosure" open={units.some(Boolean) || !!reading?.net || !!reading?.servingSize}>
        <summary>Serving on the pack <ChevronRight size={16} aria-hidden="true" /></summary>
        <p>Optional. For “2 slices (40 g)”, enter 2 and 40. Don’t assume a serving means one slice.</p>
        {units.map((countUnit, i) => {
          const printed = reading?.unit === unit ? reading.servings?.find(f => f.unit === countUnit) : undefined;
          return <div key={`${unit}-${i}`}>
            <label className="nt-field">Printed unit
              <select value={countUnit} onChange={event => {
                const value = countUnits.find(key => key === event.currentTarget.value) ?? "";
                setUnits(units.map((key, index) => index === i ? value : key));
              }}>
                <option value="">No named unit</option>
                {countUnits.map(key => <option value={key} key={key} disabled={key !== countUnit && units.includes(key)}>{key}</option>)}
              </select>
            </label>
            {countUnit && <div className="nt-fields" key={countUnit}>
              <label className="nt-field">Count<input name="pack-count" type="number" inputMode="decimal" step="any" min=".001" max="5000"
                required defaultValue={printed?.count} /></label>
              <label className="nt-field">Total ({unit})<input name="pack-amount" type="number" inputMode="decimal" step="any" min=".1" max="5000"
                required defaultValue={printed?.amount} /></label>
            </div>}
          </div>;
        })}
        {units.every(Boolean) && units.length < countUnits.length &&
          <button type="button" className="nt-text-button" onClick={() => setUnits([...units, ""])}>Add another unit</button>}
        {unit && <div className="nt-fields" key={`net-${unit}`}>
          <label className="nt-field">Net quantity ({unit})<input name="pack-net" type="number" inputMode="decimal"
            step="any" min=".1" max="5000" defaultValue={reading?.unit === unit ? reading.net : undefined} /></label>
          <label className="nt-field">Serving size ({unit})<input name="pack-size" type="number" inputMode="decimal"
            step="any" min=".1" max="5000" defaultValue={reading?.unit === unit ? reading.servingSize : undefined} /></label>
        </div>}
      </details>
      <details className="nt-disclosure">
        <summary>More nutrients{reading && ` (${labelNutrients.slice(4).filter(key => reading.values[key] !== undefined).length} read)`} <ChevronRight size={16} aria-hidden="true" /></summary>
        <div className="nt-fields">
          {labelNutrients.slice(4).map((key) => (
            <label className="nt-field" key={key}>{nutrientInfo[key].label} ({nutrientInfo[key].unit})
              <input name={key} type="number" inputMode="decimal" min={0} max={100000} step="any" defaultValue={reading?.values[key]} />
            </label>
          ))}
        </div>
      </details>
      {error && <p role="alert" className="nt-error">{error}</p>}
      <button className="ca-button" type="submit">{reading ? "Confirm label" : "Continue to portion"}</button>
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
    const result = onSave({ id: existing?.id ?? crypto.randomUUID(), name: name.trim(), servings: Number(servings), ingredients,
      calorieOverride: ingredients === existing?.ingredients ? existing.calorieOverride : undefined, videoId: id });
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
        <IngredientNutrition food={selected} amount={+quantity >= 0.1 && +quantity <= 5000 ? +quantity : undefined} detailed />
        {selected.catalog && <CatalogDetails food={selected} />}
        <button className="ca-button" type="submit">Confirm ingredient</button>
      </form> : manualName !== undefined ? <>
        <p className="nt-muted">Enter the product label values to use this ingredient in your recipe.</p>
        <ManualFood onFood={pick} initialName={manualName} />
      </> : <FoodSearch catalog={catalog} onPick={pick} onManual={setManualName} recipeOnly />}
    </>;
  }

  const preview = ingredients.length > 0 && Number(servings) > 0 ? recipeNutrients({
    id: "", name, ingredients, servings: Number(servings),
    calorieOverride: ingredients === existing?.ingredients ? existing.calorieOverride : undefined,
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
          {ingredients.map((item, index) => (
            <li className="nt-choice nt-static-choice" key={`${item.food.id}-${index}`}>
              <span className="nt-recipe-label"><SavedPackPhotos ingredients={[item]} />
                <span><strong>{item.label ?? item.food.name}</strong><small><ApproximateTag food={item.food} />{ingredientPortion(item)}</small></span>
              </span>
              <button className="nt-text-button" type="button" aria-label={`Remove ${item.food.name} ingredient ${index + 1}`} onClick={() => setIngredients(ingredients.filter((_, n) => n !== index))}>Remove</button>
              <IngredientNutrition food={item.food} amount={item.amount} />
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
