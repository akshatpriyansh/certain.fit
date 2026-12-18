import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { getPageSeo, publishedEditorials, render, renderSeoHead, seoPages, siteOrigin } from "../dist-ssr/entry-server.js";

const dist = new URL("../dist/", import.meta.url);
const template = await readFile(new URL("index.html", dist), "utf8");
const appTemplate = await readFile(new URL("app.html", dist), "utf8");
if (!template.includes("<!-- seo-head:start -->") || !template.includes('<div id="root"></div>')) {
  throw new Error("The prerender template is missing its SEO or root placeholder.");
}
for (const path of [...seoPages.map(page => page.path), "/404", "/app"]) {
  const page = getPageSeo(path);
  const baseHtml = path === "/app" ? appTemplate : template;
  const html = baseHtml
    .replace(/<!-- seo-head:start -->[\s\S]*?<!-- seo-head:end -->/, () => `<!-- seo-head:start -->\n    ${renderSeoHead(page)}\n    <!-- seo-head:end -->`)
    .replace('<div id="root"></div>', () => `<div id="root">${path === "/app" ? "" : render(path)}</div>`);
  const outUrl = new URL(path === "/" ? "index.html" : `${path.slice(1)}.html`, dist);
  await mkdir(dirname(fileURLToPath(outUrl)), { recursive: true });
  await writeFile(outUrl, html);
}
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${seoPages.map(page => `  <url><loc>${siteOrigin}${page.path}</loc></url>`).join("\n")}\n</urlset>\n`;
await writeFile(new URL("sitemap.xml", dist), sitemap);
await writeFile(new URL("sitemap-pages.xml", dist), sitemap);

const xmlEscape = s => String(s || "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[ch]);
const rssItems = (publishedEditorials || []).map(post => {
  const url = `${siteOrigin}/editorials/${post.slug}`;
  const pubDate = post.publishedAt ? new Date(`${post.publishedAt}T12:00:00Z`).toUTCString() : new Date().toUTCString();
  return `    <item>
      <title>${xmlEscape(post.title)}</title>
      <link>${url}</link>
      <guid isPermaLink="true">${url}</guid>
      <pubDate>${pubDate}</pubDate>
      <description>${xmlEscape(post.summary || post.subtitle || "")}</description>
    </item>`;
}).join("\n");
const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Certain Health · Editorials &amp; Essays</title>
    <link>${siteOrigin}/editorials</link>
    <description>Long-form editorials and essays by Akshat on metabolism, bloodwork, and sustainable nutrition.</description>
    <language>en</language>
${rssItems}
  </channel>
</rss>\n`;
await writeFile(new URL("rss.xml", dist), rss);
console.log(`Prerendered ${seoPages.length} public pages, an app shell, rss.xml, and a 404 page; generated sitemap.xml and sitemap-pages.xml.`);
