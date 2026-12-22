import type { Food, Nutrients } from "./model";

// Inspected Indian pack panels, 2026-12-21. Local pilot, not a catalogue publication.
export function pilotPackages(): Food[] {
  function slices(slug: string, revision: string, product: string, aliases: string[], count: number, each: number,
    nutrients: Nutrients, declaredServing?: number): Food {
    const net = count * each;
    return {
      id: `pilot-${slug}-${net}`, name: `Amul ${product}`, aliases: ["Amul cheese", "Amul processed cheese", ...aliases],
      category: "Packaged", unit: "g", source: "catalog", portion: 100, portionLabel: "100 g", nutrients,
      catalog: { brand: "Amul", product, method: "label_only", preparation: "as-sold", carbBasis: "total",
        reference: `maker:${slug}`, revision, sourceUrl: `https://amul.com/product/${slug}`, note: `${net} g pack · ${count} × ${each} g` },
      pack: { version: 1, market: "IN", basis: 100, net, servingSize: declaredServing,
        servings: [{ unit: "slice", count: 1, amount: each, evidence: "label" }] },
    };
  }
  return [
    slices("pure-milk-cheese-slice", "753e2d1f37ff48bd00665e97f81ee65ca816105892bcff486255b6bd0b2df6d6",
      "Pure Milk Cheese Slices", ["Amul regular cheese", "Amul pure milk cheese", "Amul regular processed cheese"], 5, 20,
      { calories: 311, fat: 25, saturatedFat: 16, transFat: 0, cholesterol: 75, carbs: 1.5, sugar: 1.5, addedSugar: 0, protein: 20, sodium: 1200 }, 20),
    slices("a-cheese-slices", "f13daddcbc6f437c4632598842283dfbfea1545c21b90cd3d292a67f2de35245",
      "A+ Cheese Slices", ["Amul Aplus cheese", "Amul cheese Aplus"], 10, 20,
      { calories: 316, fat: 25, saturatedFat: 16, transFat: 0, cholesterol: 75, carbs: 4.8, sugar: 4.8, addedSugar: 0, protein: 18, sodium: 1040, calcium: 950 }, 20),
    slices("slice-on-slice", "fcc8a13e97fb4b194aa50b348ce2840be0c63331d081d49d0152af599419f0fc",
      "Slice-on-Slice", ["Amul slice-on-slice cheese", "Amul cheese slice-on-slice"], 5, 15,
      { calories: 358, fat: 30, saturatedFat: 20, transFat: 1, carbs: 1, addedSugar: 0, protein: 21 }),
    {
      id: "pilot-moreish-multigrain-400", name: "Moreish Multigrain Bread", aliases: [], category: "Packaged",
      unit: "g", source: "catalog", portion: 100, portionLabel: "100 g",
      nutrients: { calories: 278, protein: 10, carbs: 47, fat: 4.9, sugar: 3, addedSugar: 1.2, fiber: 8.2,
        saturatedFat: 1.4, transFat: .1, cholesterol: 0, calcium: 59, sodium: 165 },
      catalog: { brand: "Moreish", product: "Multigrain Bread", method: "label_only", preparation: "as-sold",
        carbBasis: "total", reference: "maker:moreish-multigrain-400",
        revision: "4d9ee47d4879965bdffd8d559203cb53c6d02c5445c0190ef4dec83bb450c43d",
        sourceUrl: "https://blinkit.com/prn/moreish-open-loaf-multigrain-bread/prid/639783",
        note: "400 g pack · 50 g serving. The pack does not specify the weight of one slice." },
      pack: { version: 1, market: "IN", basis: 100, net: 400, servingSize: 50, fromPhoto: true, servings: [],
        other: [{ name: "Monounsaturated fat", value: 1.3, unit: "g" }, { name: "Polyunsaturated fat", value: 2.2, unit: "g" }] },
    },
  ];
}
