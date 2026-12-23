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

// These are optional prompt references, not a fallback resolver or a source of nutrients.
export function packImageHints(text, context) {
  const words = new Set(labelWords([text, ...(context?.items.map(row => row.name) ?? [])].join(" ")).split(" "));
  const hints = [];
  if (words.has("amul") && words.has("cheese")) {
    hints.push("Amul Cheese Slices: https://images.openfoodfacts.org/images/products/890/126/202/0015/front_en.17.200.jpg",
      "Amul A+ Cheese Slices: https://images.openfoodfacts.org/images/products/890/126/202/0367/front_en.3.200.jpg");
  }
  if (words.has("amul") && words.has("koko")) {
    hints.push("Amul Kool Koko Chocolate Flavoured Milk: https://images.openfoodfacts.org/images/products/890/126/215/1313/front_en.11.200.jpg");
  }
  if (words.has("moreish")) {
    hints.push("Moreish Bread (regular / classic sliced): https://moreishfoods.com/images/bread/classic-sliced-bread.png",
      "Moreish Multigrain Bread: https://cdn.grofers.com/da/cms-assets/cms/product/d3fe834d-faf3-4f0a-8878-cc888fdddb66.jpg",
      "Moreish Brown Bread: https://moreishfoods.com/images/bread/brown-bread.png",
      "Moreish Premium Sliced Bread: https://moreishfoods.com/images/bread/premium-sliced-bread.png",
      "Moreish Fruit Bread: https://moreishfoods.com/images/bread/fruit-bread.png");
  }
  if (words.has("borges") || words.has("bores")) {
    for (const [name, url] of borgesPacks) {
      if (name.split(" ").some(word => ["fusilli", "penne", "spaghetti", "farfalle"].includes(word) && words.has(word))) {
        hints.push(`Borges ${name}: ${url}`);
      }
    }
  }
  return hints.length ? `\nVerified direct image URLs. For a matching branded food, copy its URL verbatim into imageUrl.
Singular and plural match. An unqualified product matches its regular version, not A+ or other special variants.
These links are only for photos; do not infer foods, brands or nutrients from them.\n${hints.join("\n")}` : "";
}

export function publicPackImage(value) {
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
