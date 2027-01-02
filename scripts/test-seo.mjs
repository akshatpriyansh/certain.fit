import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { DomUtils, parseDocument } from "htmlparser2";
import { getPageSeo, publishedEditorials, renderSeoHead, seoPages, siteOrigin } from "../dist-ssr/entry-server.js";

test("public pages have distinct crawlable HTML and self-canonical metadata", async () => {
  const titles = new Set();
  const descriptions = new Set();
  for (const page of seoPages) {
    const html = await readFile(new URL(`../dist/${page.path === "/" ? "index" : page.path.slice(1)}.html`, import.meta.url), "utf8");
    assert.equal((html.match(/<title>/g) || []).length, 1);
    assert.equal((html.match(/name="description"/g) || []).length, 1);
    assert.equal((html.match(/rel="canonical"/g) || []).length, 1);
    assert.ok(html.includes(`href="${siteOrigin}${page.path}"`));
    assert.ok(html.includes('content="index, follow, max-image-preview:large"'));
    assert.equal((html.match(/<h1\b/g) || []).length, 1, page.path);
    assert.ok(!html.includes('<div id="root"></div>'));
    assert.ok(!html.includes("twitter:site"), "Do not claim an unverified social account");
    const data = JSON.parse(html.match(/<script id="seo-structured-data" type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    assert.ok(data["@graph"].some(node => node["@type"] === "Organization"));
    assert.ok(data["@graph"].some(node => node["@type"] === "WebSite"));
    assert.ok(!JSON.stringify(data).includes("AggregateRating"), "Do not invent ratings");
    titles.add(page.title);
    descriptions.add(page.description);
  }
  assert.equal(titles.size, seoPages.length);
  assert.equal(descriptions.size, seoPages.length);
});

test("the mobile menu reaches every top-level public page and both home programme sections", async () => {
  const home = await readFile(new URL("../dist/index.html", import.meta.url), "utf8");
  const menu = home.match(/<nav\b[^>]*id="mobile-menu"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
  assert.ok(menu);
  const links = new Set([...menu.matchAll(/href="([^"]+)"/g)].map(match => match[1]));
  for (const { path } of seoPages) {
    if (/^\/[^/]+$/.test(path) && !["/certain-app", "/how-it-works", "/programme"].includes(path)) {
      assert.ok(links.has(path), `Missing mobile link: ${path}`);
    }
  }
});

test("phone photo sources ship smaller files than their desktop fallbacks", async () => {
  for (const page of ["index", "coach", "our-process"]) {
    const html = await readFile(new URL(`../dist/${page}.html`, import.meta.url), "utf8");
    const photos = [...html.matchAll(/<picture><source\b[^>]*srcset="([^"]+)"[^>]*><img\b[^>]*src="([^"]+)"/gi)];
    if (page === "index") {
      assert.match(html, /assets\/akshat-then-and-now-/);
      continue;
    }
    assert.ok(photos.length > 0, `Missing mobile photos on ${page}`);
    for (const [, mobile, desktop] of photos) {
      const [small, full] = await Promise.all([mobile, desktop].map(file => stat(new URL(`../dist${file}`, import.meta.url))));
      assert.ok(small.size > 0 && small.size < full.size, `${mobile} must be smaller than ${desktop}`);
    }
  }
});

test("the homepage contains only the coaching hero and recommendations, with no Certain App section", async () => {
  const home = parseDocument(await readFile(new URL("../dist/index.html", import.meta.url), "utf8"));
  const main = DomUtils.findOne(node => node.name === "main", home.children);
  const intro = DomUtils.getElementById("top", main.children);
  const pitch = DomUtils.textContent(intro).replace(/\s+/g, " ");
  assert.ok(pitch.includes("Health & Wellness Coaching Designed for Technology Professionals"));
  assert.ok(pitch.includes("Former Senior Software Engineer at Microsoft"));
  assert.ok(!DomUtils.textContent(main).includes("Certain App"));
  assert.ok(!DomUtils.textContent(main).includes("Illustrative profile"));
  assert.ok(DomUtils.findOne(node => node.name === "h2" && DomUtils.textContent(node) === "Recommendations", main));
  assert.ok(DomUtils.textContent(main).includes("Client recommendations will appear here once they’re approved for publication."));
  const paths = DomUtils.findOne(node => node.name === "nav", intro.children);
  const pages = new Set(seoPages.map(page => page.path));
  const links = DomUtils.getElementsByTagName("a", paths);
  const contact = DomUtils.findOne(node => node.attribs.class === "home-contact", DomUtils.getElementById("site-header", home.children).children);
  assert.ok(contact.attribs.href.startsWith("https://wa.me/"));
  assert.deepEqual(links.map(node => [DomUtils.textContent(node).trim(), node.attribs.href]), [
    ["Our process", "/our-process"],
    ["Book a Free Call", contact.attribs.href],
  ]);
  assert.ok(pages.has(links[0].attribs.href));
  const providers = DomUtils.getElementsByClassName("home-qualifications", main);
  const providerLinks = DomUtils.getElementsByClassName("home-provider-logo", providers[0]);
  assert.deepEqual(providerLinks.map(node => node.attribs.href), [
    "https://www.precisionnutrition.com/nutrition-certification",
    "https://www.nfna.in/diploma-nutrition-course/",
  ]);
  const instagramLinks = DomUtils.getElementsByClassName("home-provider-instagram", providers[0]);
  assert.deepEqual(instagramLinks.map(node => node.attribs.href), [
    "https://www.instagram.com/precisionnutrition/",
    "https://www.instagram.com/nfna.education/",
  ]);
  assert.ok(DomUtils.textContent(providers[0]).includes("Certified by"));
  assert.ok(DomUtils.textContent(providers[0]).includes("Precision Nutrition, Canada"));
  assert.ok(DomUtils.textContent(providers[0]).includes("National Fitness & Nutrition Academy"));
  assert.ok(!DomUtils.textContent(providers[0]).includes("Qualifications"));
});

test("the editorial keepsake previews a detail without moving or repeating the inline photographs", async () => {
  for (const post of publishedEditorials) {
    const page = parseDocument(await readFile(new URL(`../dist/editorials/${post.slug}.html`, import.meta.url), "utf8"));
    const source = parseDocument(post.html);
    const [prose] = DomUtils.getElementsByClassName("editorial-prose", page);
    const [teaser] = DomUtils.getElementsByClassName("reader-keepsake", page);
    const sequence = root => DomUtils.findAll(node => node.name === "img" || node.name === "h2", root.children)
      .map(node => node.attribs.src || node.attribs.id || DomUtils.textContent(node));
    assert.deepEqual(sequence(prose), sequence(source), post.slug);
    const originals = DomUtils.getElementsByClassName("ed-figure", source);
    if (!originals.length) {
      assert.equal(teaser, undefined);
      continue;
    }
    assert.equal(DomUtils.textContent(teaser), `${originals.length} ${originals.length === 1 ? "photo" : "photos"} in this story`);
    const previews = DomUtils.getElementsByTagName("img", teaser);
    assert.ok(previews.length <= 1 && previews.every(img => !sequence(source).includes(img.attribs.src)));
    if (post.slug === "rethinking-weight-loss") {
      assert.equal(previews.length, 1);
      assert.ok((await stat(new URL(`../dist${previews[0].attribs.src}`, import.meta.url))).size > 0);
    }
    const figures = DomUtils.getElementsByClassName("ed-figure", prose);
    assert.deepEqual(figures.map(node => DomUtils.textContent(node)), originals.map(node => DomUtils.textContent(node)));
    for (const [i, figure] of figures.entries()) {
      const [opener] = DomUtils.getElementsByTagName("button", figure);
      assert.equal(opener.attribs["aria-haspopup"], "dialog");
      assert.equal(opener.attribs["data-reader-photo"], String(i));
    }
  }
});

test("the app page shows its key features and full plan comparison without controls or hydration", async () => {
  const html = await readFile(new URL("../dist/certain-app.html", import.meta.url), "utf8");
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)?.[1];
  assert.ok(main);
  const title = main.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/)?.[1];
  assert.ok(title);
  const text = markup => markup.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  assert.equal(text(title), "Serious goals need Smarter tools");
  assert.ok(text(main).includes("Remove the guesswork with the Certain App."));
  assert.ok(text(main).includes("Log meals with AI. Know exactly what to lift next. See which habits are working."));
  assert.doesNotMatch(main, /<button\b|<dialog\b|role="switch"|Give it.*?a whirl|Differences only|href="#playground"/);
  assert.doesNotMatch(main, /The everyday essentials|Certain on iPad|A look inside/i);
  const hero = main.split('id="app-plans"')[0];
  const phone = hero.match(/<div class="app-device-display">([\s\S]*?)<\/div>/)?.[1];
  assert.ok(phone);
  assert.equal((phone.match(/<img\b/g) || []).length, 1, "The phone should show a single Home screen");
  assert.match(phone, /alt="Certain Home[^"]*tulip/i);
  for (const feature of ["AI meal log", "Drag to select", "Workout builder", "Habit tracker"]) {
    assert.ok(hero.includes(feature), `Missing highlighted feature: ${feature}`);
  }
  for (const [, id] of main.matchAll(/(?:href="#|aria-controls=")([^"]+)"/g)) {
    assert.ok(main.includes(`id="${id}"`), `Missing app playground target: ${id}`);
  }
  const table = main.match(/<table aria-label="Compare Certain Free and Premium">([\s\S]*?)<\/table>/)?.[1];
  assert.ok(table);
  assert.match(table, /<thead>.*Free.*Premium.*<\/thead>/s);
  assert.doesNotMatch(table, /<tbody\b[^>]*\bhidden/);
  assert.match(table, /Drag to select exercises/);
  assert.ok(table.includes('href="/start-journey"'));
  const beta = table.match(/href="(https:\/\/testflight\.apple\.com\/join\/[^"]+)"/)?.[1];
  assert.ok(beta);
  assert.ok(hero.includes(`href="${beta}"`) && hero.includes('href="#app-plans"'));
  assert.ok(main.includes('href="/app"'));
});

test("client app, unknown pages and 404 HTML do not inherit homepage indexing", async () => {
  for (const path of ["/app", "/app/nutrition", "/missing-page"]) {
    const page = getPageSeo(path);
    assert.equal(page.canonical, undefined);
    const head = renderSeoHead(page);
    assert.ok(head.includes('name="robots" content="noindex, follow"'));
    assert.ok(!head.includes('rel="canonical"'));
    assert.ok(!head.includes("seo-structured-data"));
  }
  for (const file of ["app", "404"]) {
    const html = await readFile(new URL(`../dist/${file}.html`, import.meta.url), import.meta.url ? "utf8" : "utf8");
    assert.ok(html.includes('content="noindex, follow"'));
    assert.ok(!html.includes('rel="canonical"'));
  }
  const appHtml = await readFile(new URL("../dist/app.html", import.meta.url), "utf8");
  assert.ok(appHtml.includes("maximum-scale=1.0") && appHtml.includes("user-scalable=no"), "app.html must lock pinch-to-zoom viewport");
  assert.ok(appHtml.includes("box-sizing: border-box") && appHtml.includes("touch-action: pan-y"), "app.html must lock native box-sizing and vertical pan");
  assert.ok(!appHtml.includes(">Skip to content<"), "app.html shell must never prerender visible Skip to content");
});

test("the sitemap contains only the canonical public routes and is advertised in robots", async () => {
  const sitemap = await readFile(new URL("../dist/sitemap.xml", import.meta.url), "utf8");
  const sitemapPages = await readFile(new URL("../dist/sitemap-pages.xml", import.meta.url), "utf8");
  assert.equal(sitemapPages, sitemap, "Uncached fallback sitemap must match canonical sitemap.xml");
  assert.ok(sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'));
  const urls = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1]);
  assert.deepEqual(urls, seoPages.map(page => siteOrigin + page.path));
  assert.equal(new Set(urls).size, seoPages.length);
  assert.ok(!sitemap.includes("<lastmod>"), "Do not claim every page changed on each build");
  const vercelConfig = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  const sitemapRoute = vercelConfig.routes.find(route => route.src?.includes("sitemap"));
  assert.equal(sitemapRoute?.headers?.["Content-Type"], "application/xml; charset=utf-8");
  const robots = await readFile(new URL("../dist/robots.txt", import.meta.url), "utf8");
  assert.ok(robots.includes(`Sitemap: ${siteOrigin}/sitemap.xml`));
  assert.ok(!robots.includes("Disallow"), "Allow crawlers to read the client app's noindex");
});

test("social previews are correctly sized and the homepage preloads its actual hero image", async () => {
  const image = await readFile(new URL("../dist/social-preview.png", import.meta.url));
  assert.equal(image.subarray(1, 4).toString(), "PNG");
  assert.equal(image.readUInt32BE(16), 1200);
  assert.equal(image.readUInt32BE(20), 630);
  const faviconPng = await readFile(new URL("../dist/favicon.png", import.meta.url));
  assert.equal(faviconPng.readUInt32BE(16), 512);
  assert.equal(faviconPng.readUInt32BE(20), 512);
  const appleIcon = await readFile(new URL("../dist/apple-touch-icon.png", import.meta.url));
  assert.equal(appleIcon.readUInt32BE(16), 180);
  assert.equal(appleIcon.readUInt32BE(20), 180);
  const faviconSvg = await readFile(new URL("../dist/favicon.svg", import.meta.url), "utf8");
  assert.ok(faviconSvg.includes('fill="#2C251B"') && faviconSvg.includes("<path d="));
  const faviconIco = await readFile(new URL("../dist/favicon.ico", import.meta.url));
  assert.equal(faviconIco.readUInt16LE(2), 1);
  assert.equal(faviconIco.readUInt16LE(4), 3);
  const html = await readFile(new URL("../dist/index.html", import.meta.url), "utf8");
  assert.ok(html.includes("?v=certain-editorial") && !html.includes("?v=rhythm"));
  const preload = html.match(/id="seo-hero-preload"[^>]+href="([^"]+)"/)[1];
  assert.ok(html.includes(`src="${preload}"`));
  assert.ok(html.includes('fetchpriority="high"'));
  const album = html.match(/<a\b[^>]*class="home-album"[^>]*>([\s\S]*?)<\/a>/)?.[1];
  assert.ok(album?.includes(`src="${preload}"`), "Preload the displayed then-and-now photo, not a previous portrait");
});

test("trailing slashes resolve to the same canonical and head values are HTML-escaped", () => {
  assert.equal(getPageSeo("/coach/").canonical, `${siteOrigin}/coach`);
  const head = renderSeoHead({ ...getPageSeo("/"), title: 'Nutrition & "Fitness" <Coaching>' });
  assert.ok(head.includes("Nutrition &amp; &quot;Fitness&quot; &lt;Coaching&gt;"));
});

test("the process page exposes five accessible starting points and deployable chapter links", async () => {
  const html = await readFile(new URL("../dist/our-process.html", import.meta.url), "utf8");
  const choices = html.match(/<button\b[^>]*class="process-choice"[^>]*>/g) || [];
  assert.equal(choices.length, 5);
  assert.equal(choices.filter(button => button.includes('aria-pressed="true"')).length, 1);
  assert.ok(choices.every(button => button.includes('type="button"') && button.includes('aria-controls="process-recognition-detail"')));
  assert.ok(html.includes('id="process-recognition-detail" aria-live="polite"'));
  for (const match of html.matchAll(/href="#(process-[^"]+)"/g)) {
    assert.ok(html.includes(`id="${match[1]}"`), `Missing chapter: ${match[1]}`);
  }
});

test("visitors can reach the strategy example and read the process before hydration", async () => {
  const readMain = async name => {
    const doc = parseDocument(await readFile(new URL(`../dist/${name}.html`, import.meta.url), "utf8"));
    return DomUtils.findOne(node => node.name === "main", doc.children);
  };
  for (const page of ["our-process", "how-it-works"]) {
    const main = await readMain(page);
    assert.ok(DomUtils.existsOne(node => node.name === "a" && node.attribs.href === "/your-strategy", main.children), page);
  }
  const main = await readMain("your-strategy");
  const links = DomUtils.getElementsByTagName("a", main).map(link => link.attribs.href);
  for (const target of links.filter(link => link.startsWith("#"))) {
    assert.ok(DomUtils.getElementById(target.slice(1), main.children), target);
  }
  assert.ok(links.includes("/certain-app"));
  const [timeline] = DomUtils.getElementsByTagName("ol", main);
  const chapters = DomUtils.getElementsByTagName("li", timeline);
  assert.ok(chapters.every(chapter => DomUtils.getElementsByTagName("h2", chapter).length === 1));
  assert.match(DomUtils.textContent(main), /Fictional example/);
  assert.match(DomUtils.textContent(timeline), /blood report[\s\S]+AI-assisted draft[\s\S]+Coach review[\s\S]+strategy document[\s\S]+Certain App[\s\S]+check-in/i);
  assert.equal(DomUtils.getElementsByTagName("details", timeline).length, 0);
  assert.equal(DomUtils.getElementsByTagName("button", timeline).length, 0);
});

test("process and strategy routes serve prerendered HTML and redirect alternate URLs", async () => {
  const config = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  const routeFor = path => config.routes.find(route => route.src && new RegExp(route.src).test(path));
  for (const path of ["/our-process", "/your-strategy"]) {
    assert.equal(routeFor(path)?.dest, "/$1.html");
    assert.equal(routeFor(`${path}/`)?.headers?.Location, "/$1");
    assert.equal(routeFor(`${path}.html`)?.headers?.Location, "/$1");
  }
});

test("account API endpoints enforce WORKOS_CLIENT_ID precedence and safe JSON parsing", async () => {
  const { default: profileHandler } = await import("../api/account/profile.js");
  const { default: deleteHandler } = await import("../api/account/delete.js");

  const makeRes = () => {
    const out = { statusCode: 200, headers: {}, body: null };
    return {
      out,
      setHeader(k, v) { out.headers[k] = v; },
      status(code) { out.statusCode = code; return this; },
      json(payload) { out.body = payload; return this; },
    };
  };

  // Malformed JSON in delete.js returns 400 rather than throwing 500
  const badJsonRes = makeRes();
  await deleteHandler({ method: "POST", headers: { authorization: "Bearer a.b.c" }, body: "{invalid" }, badJsonRes);
  assert.equal(badJsonRes.out.statusCode, 400);
  assert.equal(badJsonRes.out.body.error, "Invalid JSON request body.");

  // Configured WORKOS_CLIENT_ID rejects mismatched caller client_id with 401
  const prevClientId = process.env.WORKOS_CLIENT_ID;
  process.env.WORKOS_CLIENT_ID = "client_01PRODVALID12345";
  try {
    const mismatchProfile = makeRes();
    await profileHandler(
      { method: "GET", headers: { authorization: "Bearer a.b.c", "x-workos-client-id": "client_01ATTACKER99999" } },
      mismatchProfile
    );
    assert.equal(mismatchProfile.out.statusCode, 401);

    const mismatchDelete = makeRes();
    await deleteHandler(
      { method: "POST", headers: { authorization: "Bearer a.b.c" }, body: { client_id: "client_01ATTACKER99999" } },
      mismatchDelete
    );
    assert.equal(mismatchDelete.out.statusCode, 401);
  } finally {
    if (prevClientId === undefined) delete process.env.WORKOS_CLIENT_ID;
    else process.env.WORKOS_CLIENT_ID = prevClientId;
  }
});
