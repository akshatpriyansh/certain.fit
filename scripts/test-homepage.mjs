import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

async function openHomepage(t) {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "no-preference" });
  const origin = "https://www.certain.fit";
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const file = url.pathname === "/" ? "/index.html" : url.pathname;
    return route.fulfill({ path: fileURLToPath(new URL(`../dist${file}`, import.meta.url)) });
  });
  await page.goto(origin);
  return page;
}

test("the mobile headline stacks beside the app, with full-width coaching details below", async t => {
  const page = await openHomepage(t);
  const title = page.locator("#home-story-title");
  for (const height of [681, 783, 874]) {
    await page.setViewportSize({ width: 402, height });
    const layout = await title.evaluate(heading => {
      const bounds = selector => document.querySelector(selector).getBoundingClientRect();
      const preview = bounds(".home-preview");
      const details = bounds(".home-pitch p");
      const pitch = heading.getBoundingClientRect();
      const lines = [...heading.children].map(phrase => {
        const text = document.createRange();
        text.selectNodeContents(phrase);
        return [...text.getClientRects()].filter(rect => rect.width > 0).length;
      });
      return {
        lines,
        beside: pitch.right <= preview.left && pitch.bottom > preview.top,
        below: details.top >= Math.max(preview.bottom, pitch.bottom),
        fullWidth: Math.abs(details.width - bounds(".home-opening").width) < 1,
        actionsVisible: bounds(".home-paths").bottom <= innerHeight,
      };
    });
    assert.deepEqual(layout, { lines: [2, 2], beside: true, below: true, fullWidth: true, actionsVisible: true });
    assert.deepEqual((await title.innerText()).split("\n").map(line => line.trim()).filter(Boolean),
      ["Do what you", "do best.", "Leave your dream", "body to us."]);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.deepEqual((await title.innerText()).split("\n").map(line => line.trim()).filter(Boolean),
    ["Do what you do best.", "Leave your dream body to us."]);
});

test("homepage arrows stretch in place without moving the links or ignoring reduced motion", async t => {
  const page = await openHomepage(t);
  const links = page.getByRole("navigation", { name: "Explore Certain Health" }).getByRole("link");
  for (const width of [1440, 741, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const [article, approach, contact] = await links.evaluateAll(elements => elements.map(link => {
      const bounds = link.getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(link.firstChild);
      return { top: bounds.top, width: bounds.width, lines: text.getClientRects().length };
    }));
    assert.deepEqual([article.lines, approach.lines, contact.lines], [1, 1, 1]);
    assert.ok(article.width > approach.width && article.width > contact.width);
    assert.equal(approach.top, contact.top);
    assert.equal(article.top < approach.top, width === 390);
  }

  const motion = await links.evaluateAll(elements => elements.map(link => {
    const animations = link.getAnimations({ subtree: true }).filter(a => a.effect.getTiming().iterations === Infinity);
    if (!animations.length) return null;
    const shaft = link.querySelector("path");
    const sample = phase => {
      for (const animation of animations) {
        const { duration, delay } = animation.effect.getTiming();
        animation.pause();
        animation.currentTime = duration * phase + delay;
      }
      return { arrow: shaft.getBoundingClientRect(), button: link.getBoundingClientRect() };
    };
    const start = sample(1);
    const end = sample(1.5);
    return {
      fixed: Math.abs(start.arrow.left - end.arrow.left) < .1 && Math.abs(start.arrow.bottom - end.arrow.bottom) < .1 &&
        start.button.x === end.button.x && start.button.width === end.button.width,
      right: end.arrow.right > start.arrow.right,
      up: end.arrow.top < start.arrow.top,
    };
  }));
  assert.deepEqual(motion, [{ fixed: true, right: true, up: false }, null, { fixed: true, right: true, up: true }]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const arrows = links.locator("svg");
  assert.equal(await arrows.count(), 2);
  assert.ok(await arrows.evaluateAll(elements => elements.every(arrow =>
    arrow.getAnimations({ subtree: true }).every(a => a.effect.getTiming().iterations !== Infinity))));
});
