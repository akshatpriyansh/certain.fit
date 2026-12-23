// Retail listings are leads, never a source of nutrition without a readable package.
const stores = new Map([
  ["blinkit.com", { path: /^\/prn\/([a-z0-9-]+)\/prid\/\d+\/?$/, images: ["cdn.grofers.com"] }],
  ["www.bigbasket.com", { path: /^\/pd\/\d+\/([a-z0-9-]+)\/?$/, images: ["www.bbassets.com"] }],
  ["www.zepto.com", { path: /^\/pn\/([a-z0-9-]+)\/pvid\/[\da-f-]{36}\/?$/, images: ["cdn.zeptonow.com", "cdn.zepto.com"] }],
]);

const packImageHosts = new Set([
  "images.openfoodfacts.org", "borges1896.com", "amul.com", "www.amul.com", "shop.amul.com", "moreishfoods.com",
  "m.media-amazon.com", ...[...stores.values()].flatMap(store => store.images),
]);

// For new manufacturer hosts approve only the reviewed front shots.
const indiaDrinks = "https://www.coca-cola.com/content/dam/onexp/in/en/";
const brandImages = `${indiaDrinks}home-page-test-img/brands/`;
const drinkPhotos = {
  diet: `${brandImages}coca-cola/Diet-coke234-700.png`,
  dietGlass: "https://cdn.grofers.com/da/cms-assets/cms/product/rc-upload-1778823645645-375.jpg",
  zero: `${brandImages}coca-cola/tccc-cokemeals-packshot-coke-zero.png`,
  classic: `${brandImages}coca-cola/Coke_234x700.png`,
  sprite: `${brandImages}sprite/sprite-750ml-fizz-v1.jpg`,
  spriteZero: `${brandImages}sprite/sprite-300ml-can.png`,
  fanta: `${indiaDrinks}brands/fanta/fanta-packshot-750ml.png`,
  maaza: `${brandImages}maaza/maaza-bottles/maaza-packshot-600ml.jpg`,
};
const reviewedDrinkImages = new Set(Object.values(drinkPhotos));
const wafer = {
  two: "https://cdn.grofers.com/da/cms-assets/cms/product/0341edd0-0037-420b-800a-f9b7d28bbedd.jpg",
  four: "https://cdn.grofers.com/da/cms-assets/cms/product/3a7e7249-11e4-4683-9786-6f7848516346.jpg",
};
const alternatePacks = [
  [{ format: "can", sizes: [300, 330], unit: "ml", url: drinkPhotos.diet },
    { format: "glass bottle", sizes: [200], unit: "ml", url: drinkPhotos.dietGlass }],
  [{ format: "bar", sizes: [18], unit: "g", url: wafer.two },
    { format: "bar", sizes: [38.5], unit: "g", url: wafer.four }],
];

// Only an explicit size change within the exact product Luna returned can switch its picture.
export function selectedPackImage(url, choice) {
  const family = alternatePacks.find(variants => variants.some(pack => pack.url === url));
  return family?.find(pack => pack.format === choice.format && pack.unit === choice.unit &&
    pack.sizes.includes(choice.size))?.url ?? url;
}

// Reviewed small front images from https://borges1896.com/in-en/products/pasta-india/.
export const borgesPacks = new Map([
  ["spaghetti", "Spaghetti-Front-1-300x73.png"],
  ["farfalle", "Farfelle-Front-300x262.png"],
  ["fusilli", "DW-Fusilli-Front-300x262.png"],
  ["penne rigate", "Penne-Rigate-300x262.png"],
  ["whole wheat fusilli", "WW-Fusilli-Front-300x262.png"],
  ["whole wheat penne rigate", "Penne-Rigate-Front-300x262.png"],
  ["tricolor fusilli", "web_3D_PQ_F_PA_FS_TRI_BG_500G_FL_IND_SAP_8410179009889_ED3_1-300x262.png"],
  ["mini fusilli for kids", "web_3D_F_P_MFS_BG_350G_IND_ENG_1-300x262.png"],
  ["mini penne rigate for kids", "web_3D_F_P_MPR_BG_350G_IND_ENG_1-300x262.png"],
].map(([name, file]) => [name, `https://borges1896.com/app/uploads/${file}`]));

// Trigger words select references for the prompt, never a food or an amount for the diary.
const references = [
  [["coke", "dietcoke", "cocacola", "cola", "cokezero", "कोक", "कोला"], [
    ["Diet Coke (Coca-Cola Diet, diet cola): can 300 or 330 ml; glass bottle 200 ml. Default photo for Diet Coke", drinkPhotos.diet],
    ["Diet Coke only when a glass bottle is specified", drinkPhotos.dietGlass],
    ["Coke Zero (Coca-Cola Zero Sugar): can 180, 300 or 330 ml; bottle 600 or 750 ml", drinkPhotos.zero],
    ["Coca-Cola Original (regular Coke): can 180 or 300 ml; bottle 250, 600 or 750 ml", drinkPhotos.classic],
  ]],
  [["sprite"], [
    ["Sprite Original: can 300 ml; bottle 250, 500 or 750 ml", drinkPhotos.sprite],
    ["Sprite Zero Sugar: can 200 or 300 ml; bottle 250 or 750 ml", drinkPhotos.spriteZero],
  ]],
  [["fanta"], [["Fanta Orange", drinkPhotos.fanta]]],
  [["maaza"], [["Maaza Mango: carton 200 ml; bottle 250, 400 or 600 ml", drinkPhotos.maaza]]],
  [["kitkat", "kit kat"], [
    ["Nestle KitKat original 2 finger bar 18 g", wafer.two],
    ["Nestle KitKat original 4 finger bar 38.5 g", wafer.four],
  ]],
  [["maggi", "maggie"], [
    ["MAGGI 2-Minute Masala instant noodles (regular dry packet 70 g)", "https://cdn.grofers.com/da/cms-assets/cms/product/b13acf1f-b060-4b57-81a6-fa5562871b20.jpg"],
  ]],
  [["lays masala", "lay masala"], [
    ["Lay's India's Magic Masala chips (blue packet)", "https://cdn.grofers.com/da/cms-assets/cms/product/rc-upload-1776224931608-155.jpg"],
  ]],
  [["amul cheese"], [
    ["Amul Cheese Slices", "https://images.openfoodfacts.org/images/products/890/126/202/0015/front_en.17.200.jpg"],
    ["Amul A+ Cheese Slices", "https://images.openfoodfacts.org/images/products/890/126/202/0367/front_en.3.200.jpg"],
  ]],
  [["amul koko"], [
    ["Amul Kool Koko Chocolate Flavoured Milk", "https://images.openfoodfacts.org/images/products/890/126/215/1313/front_en.11.200.jpg"],
  ]],
  [["moreish"], [
    ["Moreish Bread (regular / classic sliced)", "https://moreishfoods.com/images/bread/classic-sliced-bread.png"],
    ["Moreish Multigrain Bread", "https://cdn.grofers.com/da/cms-assets/cms/product/d3fe834d-faf3-4f0a-8878-cc888fdddb66.jpg"],
    ["Moreish Brown Bread", "https://moreishfoods.com/images/bread/brown-bread.png"],
    ["Moreish Premium Sliced Bread", "https://moreishfoods.com/images/bread/premium-sliced-bread.png"],
    ["Moreish Fruit Bread", "https://moreishfoods.com/images/bread/fruit-bread.png"],
  ]],
  ...Array.from(borgesPacks, ([name, url]) => {
    const shape = name.split(" ").find(word => ["fusilli", "penne", "spaghetti", "farfalle"].includes(word));
    return [[`borges ${shape}`, `bores ${shape}`], [[`Borges ${name}`, url]]];
  }),
];

export function reviewedPackImages() {
  return references.flatMap(([, entries]) => entries);
}

export function packImageHints(text, context) {
  const words = new Set(labelWords([text, ...(context?.items.map(row => row.name) ?? [])].join(" ")).split(" "));
  const hints = references.filter(([triggers]) => triggers.some(trigger => trigger.split(" ").every(word => words.has(word))))
    .flatMap(([, entries]) => entries.map(([name, url]) => `${name}: ${url}`));
  return hints.length ? `\nReviewed Indian pack references. For an exact product use its real URL verbatim in imageUrl, NOT the placeholder.
Singular and plural match. An unqualified product matches its regular version, not A+ or other special variants.
Do not confuse Diet Coke, Zero Sugar and Original. Sizes are choices, not amounts consumed.
Do not infer extra foods, brands or nutrients from this list.\n${hints.join("\n")}` : "";
}

export function publicPackImage(value) {
  if (reviewedDrinkImages.has(value)) return value;
  const url = pageUrl(value);
  if (!url || url.href !== value || !packImageHosts.has(url.hostname) ||
      !/^\/[a-z0-9_./+-]+\.(?:png|jpe?g|webp|avif)$/i.test(url.pathname)) return;
  if (url.hostname === "moreishfoods.com" && !url.pathname.startsWith("/images/bread/")) return;
  if (url.hostname === "images.openfoodfacts.org" && !/^\/images\/products\/[\d/]+\/front(?:_[a-z]{2})?\.\d+\.(?:100|200|400)\.jpg$/.test(url.pathname)) return;
  return url.href;
}

function hosts(value = "") {
  return value.split(",").map(host => host.trim().toLowerCase())
    .filter(host => /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(host));
}

export function labelSources(env) {
  const manufacturers = hosts(env.FOOD_LOOKUP_SOURCE_DOMAINS);
  const approved = new Set(hosts(env.FOOD_LOOKUP_RETAILER_DOMAINS));
  const supported = [...approved].filter(host => stores.has(host));
  if (supported.length !== approved.size) console.warn("Unsupported retailer excluded from food lookup.");
  const domains = [...new Set([...manufacturers.filter(host => !approved.has(host)), ...supported])].sort().slice(0, 100);
  const retailers = domains.filter(host => approved.has(host) || stores.has(host));
  return { domains, retailers };
}

export function labelSearch(service, photos) {
  return {
    tools: [{
      type: "web_search", search_context_size: "low", external_web_access: true,
      filters: { allowed_domains: service.domains },
      ...(photos && { search_content_types: ["text", "image"], image_settings: { max_results: 6, caption: true } }),
    }],
    tool_choice: "required", max_tool_calls: 1,
    include: ["web_search_call.action.sources", ...(photos ? ["web_search_call.results"] : [])],
  };
}

function pageUrl(value) {
  if (typeof value !== "string" || value.length > 1024 || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.pathname === "/") return;
  for (const key of [...url.searchParams.keys()]) {
    if (!/^utm_(source|medium|campaign)$/i.test(key)) return;
    url.searchParams.delete(key);
  }
  url.hash = "";
  if (url.href.length <= 512) return url;
}

export const labelWords = text => text.normalize("NFKC").toLowerCase()
  .replace(/\ba\s*\+/g, "aplus").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()
  .replace(/\b(slice|piece|scoop|sachet|biscuit|packet)s\b/g, "$1");

export function matchesTitle(title, brand, product) {
  const name = labelWords(title.split(/\s+(?:\||[–—-]\s+(?:buy|shop|price)\b)/i)[0]).replace(/^buy /, "")
    .replace(/ (?:online|nutrition facts|nutrition information)$/, "").replace(/ \d+\s*(?:g|gm|kg|ml)$/, "");
  return name === `${labelWords(brand)} ${labelWords(product)}` || name === `${labelWords(product)} by ${labelWords(brand)}`;
}

function galleryCandidate(slug, brand, product) {
  if (matchesTitle(slug, brand, product)) return true;
  // Retailers sometimes insert shelf descriptors ("open loaf") between maker and product.
  // This can nominate a gallery, never a label: the printed name still has to match exactly.
  return labelWords(slug) === `${labelWords(brand)} open loaf ${labelWords(product)}`;
}

export function approvedImage(raw, page) {
  const image = pageUrl(raw);
  return image && image.href === raw &&
    (image.hostname === page.hostname || stores.get(page.hostname)?.images.includes(image.hostname));
}

function listingPhotos(search, page) {
  const images = new Set();
  for (const result of search.results ?? []) {
    if (result.type !== "image_result" || pageUrl(result.source_website_url)?.href !== page.href ||
        result.image_width < 320 || result.image_height < 320 || result.thumbnail_url === result.image_url) continue;
    if (approvedImage(result.image_url, page)) images.add(result.image_url);
    if (images.size === 3) break;
  }
  return [...images];
}

export function labelEvidence(output, annotations, rawUrl, service, { brand, product }, photos) {
  const page = pageUrl(rawUrl);
  if (rawUrl && (!page || !service.domains.includes(page.hostname))) return;
  const retailer = page && service.retailers?.includes(page.hostname);
  const galleries = new Map();
  for (const part of output) {
    if (part.type !== "web_search_call" || part.status !== "completed" || part.action?.type !== "search") continue;
    // Only registered, product-specific routes returned by the tool may be opened.
    if (photos && (!page || retailer)) {
      const links = (part.action.sources ?? []).map(source => source.url);
      for (const hit of part.results ?? []) if (hit.type === "image_result") links.push(hit.source_website_url);
      for (const link of links) {
        const candidate = pageUrl(link);
        if (!candidate || !service.retailers.includes(candidate.hostname) ||
            (page && candidate.href !== page.href)) continue;
        const slug = stores.get(candidate.hostname)?.path.exec(candidate.pathname)?.[1];
        if (slug && galleryCandidate(slug, brand, product)) {
          galleries.set(candidate.href, { url: candidate.href, images: listingPhotos(part, candidate) });
        }
      }
    }
    if (!page || retailer || !part.action.sources?.some(source => pageUrl(source.url)?.href === page.href)) continue;
    if (annotations?.some(citation => citation.type === "url_citation" &&
        pageUrl(citation.url)?.href === page.href && typeof citation.title === "string" &&
        matchesTitle(citation.title, brand, product))) return { url: page.href };
  }
  if (galleries.size === 1) return galleries.values().next().value;
}
