"""Create a static food release from a reviewed local catalog, not member diaries."""

import argparse
import hashlib
import json
import sqlite3
from contextlib import closing
from pathlib import Path


OUTPUT = Path(__file__).resolve().parents[1] / "public" / "foods"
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
        FROM foods f JOIN profiles p ON p.food_id = f.id ORDER BY f.rowid
    """):
        key, name = row["id"], row["name"]
        aliases = names.get(key, [])
        info = dict(preparation=row["preparation"], method=row["method"],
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
        elif row["method"] == "recipe_estimate":
            info["note"] = ("Home recipe with potato and peanuts; uses rice as a proxy for rice flakes."
                            if row["reference"] == "katori:poha" else row["description"])
        elif row["method"] != "reference":
            raise ValueError(f"{key}: unknown evidence type")
        items.append(dict(id=key, name=name, category=row["category"], aliases=aliases,
                          catalog=info, nutrients=nutrients))
    if not items or len({item["id"] for item in items}) != len(items):
        raise ValueError("Empty catalog or duplicate release ID")

    # Preserve the familiar starter foods at the top of the unfiltered picker.
    starters = json.loads((OUTPUT / "indian-foods.json").read_text(encoding="utf-8"))
    priority = {food["id"]: i for i, food in enumerate(starters)}
    if not priority.keys() <= {item["id"] for item in items}:
        raise ValueError("Release dropped a starter ID")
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
    manifest = dict(schemaVersion=1, basisGrams=100, count=len(items), sha256=digest)
    (OUTPUT / f"india-{digest}.json").write_bytes(data)
    (OUTPUT / "catalog.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"{len(items)} foods, {len(data)} bytes, SHA-256 {digest}")


if __name__ == "__main__":
    main()
