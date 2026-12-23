// Explicit network smoke check for the public references; no credentials or meal requests.
import { chromium } from "playwright-core";
import { publicPackImage, reviewedPackImages } from "../lib/food-label-search.js";

const packs = reviewedPackImages();
const browser = await chromium.launch({ channel: "chrome" });
let passed = 0;
try {
  const page = await browser.newPage();
  await page.route("**/*", route => {
    const request = route.request();
    return request.redirectedFrom() || !publicPackImage(request.url()) ||
      request.headers().referer || request.headers().cookie ? route.abort() : route.continue();
  });
  for (let i = 0; i < packs.length; i += 3) {
    await Promise.all(packs.slice(i, i + 3).map(async ([name, url]) => {
      const readable = await page.evaluate(async source => {
        const image = new Image();
        image.referrerPolicy = "no-referrer";
        image.src = source;
        const decoded = image.decode().then(() => image.naturalWidth >= 32 && image.naturalHeight >= 32, () => false);
        return Promise.race([decoded, new Promise(resolve => setTimeout(() => resolve(false), 12000))]);
      }, url);
      if (readable) passed++;
      else console.error(`No usable direct image: ${name} (${new URL(url).host})`);
    }));
  }
} finally {
  await browser.close();
}
console.log(`${passed}/${packs.length} reviewed pack photos decoded without credentials or redirects.`);
if (!packs.length || passed !== packs.length) process.exitCode = 1;
