// Retail listings are leads, never a source of nutrition without a readable package.
const stores = new Map([
  ["blinkit.com", { path: /^\/prn\/([a-z0-9-]+)\/prid\/\d+\/?$/, images: ["cdn.grofers.com"] }],
  ["www.bigbasket.com", { path: /^\/pd\/\d+\/([a-z0-9-]+)\/?$/, images: ["www.bbassets.com"] }],
  ["www.zepto.com", { path: /^\/pn\/([a-z0-9-]+)\/pvid\/[\da-f-]{36}\/?$/, images: ["cdn.zeptonow.com", "cdn.zepto.com"] }],
]);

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
