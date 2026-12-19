"""Create a static single-ingredient release from a reviewed local catalog."""

import argparse
import hashlib
import json
import sqlite3
from contextlib import closing
from pathlib import Path


OUTPUT = Path(__file__).resolve().parents[1] / "public" / "foods"
# The authoring database also calls some ready-made mixtures pantry ingredients.
BLENDS_AND_PREPARED = {
    "in-curry-powder", "in-garam-masala", "in-chaat-masala", "in-sambar-powder",
    "in-pav-bhaji-masala", "in-panch-phoron", "in-goda-masala", "in-asafoetida",
    "in-sweetened-condensed-milk", "in-salted-butter", "in-dark-chocolate-70-85-cocoa",
    "in-canned-tomato-puree-unsalted", "in-canned-tomato-paste-unsalted",
    "in-tomato-ketchup", "in-regular-mayonnaise", "in-soy-sauce-soy-and-wheat",
    "in-plain-breadcrumbs", "in-unsweetened-soy-milk", "in-unsweetened-almond-milk-shelf-stable",
}
NUTRIENTS = (
    "calories", "protein", "carbs", "fat", "fiber", "sugar", "saturatedFat", "sodium",
    "calcium", "iron", "magnesium", "potassium", "zinc", "vitaminC", "vitaminB12",
    "vitaminD", "folate", "vitaminA",
)


def release(db):
    db.row_factory = sqlite3.Row
    names = {}
    for row in db.execute("SELECT food_id, name FROM food_names WHERE is_alias ORDER BY normalized"):
        names.setdefault(row["food_id"], []).append(row["name"])
    flags = dict(db.execute("SELECT food_id, reason FROM review_flags"))
    items = []
    for row in db.execute("""
        SELECT f.id, f.name, f.category, f.preparation, p.*
        FROM foods f JOIN profiles p ON p.food_id = f.id
        WHERE f.kind = 'ingredient' AND f.preparation IN ('raw', 'dry', 'as-sold')
          AND f.category <> 'Breads'
        ORDER BY f.rowid
    """):
        key, name = row["id"], row["name"]
        if key in BLENDS_AND_PREPARED:
            continue
        aliases = names.get(key, [])
        info = dict(kind="ingredient", preparation=row["preparation"], method=row["method"],
                    reference=row["reference"], carbBasis=row["carb_basis"])
        nutrients = {k: row[k] for k in NUTRIENTS if row[k] is not None}
        if row["basis_g"] != 100 or any(k not in nutrients for k in NUTRIENTS[:4]):
            raise ValueError(f"{key}: missing 100 g profile or core nutrients")
        if key in flags:
            # Keep reported energy for fibre-rich foods. Do not publish a conflicting sugar breakdown.
            if flags[key] == "components":
                nutrients.pop("sugar", None)
            elif flags[key] != "energy" or nutrients.get("fiber", 0) < 15:
                raise ValueError(f"{key}: unresolved nutrient discrepancy")
            info["excludeFromRecipes"] = True
            info["note"] = "USDA estimate. Check your label if the ingredients or formulation differ."
        if key == "in-goat-meat-raw":
            info["note"] = "Generic goat meat. Weigh only the raw edible meat, without bones."
        if row["method"] == "label_only":
            if not row["brand"]:
                raise ValueError(f"{key}: a package must identify its brand")
            aliases = [name, *aliases]
            product = row["description"].removeprefix(row["brand"] + ", ").removeprefix(row["brand"] + " ")
            name = f"{row['brand']} · {product.lower().capitalize() if product.isupper() else product}"
            key = "product-" + row["reference"].replace(":", "-")
            if row["gtin"]:
                info["gtin"] = row["gtin"]
        elif row["method"] == "ai_upper_estimate":
            if not row["detail"]:
                raise ValueError(f"{key}: missing upper-estimate assumption")
            info["note"] = row["detail"]
        elif row["method"] == "secondary_estimate":
            info["note"] = row["description"]
        elif row["method"] != "reference":
            raise ValueError(f"{key}: unknown evidence type")
        items.append(dict(id=key, name=name, category=row["category"], aliases=aliases,
                          catalog=info, nutrients=nutrients))
    if not items or len({item["id"] for item in items}) != len(items):
        raise ValueError("Empty catalog or duplicate release ID")

    priority = {key: i for i, key in enumerate((
        "in-white-rice-long-grain-dry", "usda-168893", "in-whole-hen-egg-without-shell",
        "in-chicken-breast-skinless-raw", "in-goat-meat-raw", "usda-171284", "in-mustard-oil",
        "usda-2705740", "in-split-toor-dal-dry", "usda-170000", "usda-170457", "usda-173944",
    ))}
    items.sort(key=lambda item: priority.get(item["id"], len(priority)))
    return items


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    args = parser.parse_args()
    with closing(sqlite3.connect(args.database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        items = release(db)
    data = json.dumps(items, allow_nan=False, ensure_ascii=False, separators=(",", ":")).encode()
    digest = hashlib.sha256(data).hexdigest()
    manifest = dict(schemaVersion=1, scope="ingredients", basisGrams=100, count=len(items), sha256=digest)
    (OUTPUT / f"india-{digest}.json").write_bytes(data)
    (OUTPUT / "catalog.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"{len(items)} foods, {len(data)} bytes, SHA-256 {digest}")


if __name__ == "__main__":
    main()
