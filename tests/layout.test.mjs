// Every tab on phone and desktop, dialogs, the catalog, and the offline copy.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ROOT, serve, launch, open, saved, night, state, game, until } from "./helpers.mjs";

let web, browser;
before(async () => { [web, browser] = await Promise.all([serve(), launch()]); });
after(async () => { await browser?.close(); web?.close(); });
const TABS = ["setup", "spin", "scores", "stats", "games", "history"];
const played = () => night({ rounds: [game("r1", "ag0", "Halo 3 Ann", "a", [{ pid: "b", amt: 1 }]), game("r2", "ag1", "Tekken 3 Ann", "b", [{ pid: "a", amt: 1.5 }])] });

for (const [w, h] of [[360, 740], [390, 844], [820, 900], [1280, 800]]) test(`no sideways scroll or errors at ${w}px`, async () => {
  const p = await open(browser, web.url, state(played()), { viewport: { width: w, height: h } });
  for (const t of TABS) {
    await p.click("#tab-" + t); await p.waitForTimeout(120);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), t);
    assert.equal(await p.evaluate(() => scrollY), 0, `${t} opens at the top`);
  }
  assert.deepEqual(p.errors, []); await p.context().close();
});
test("on a phone, whose turn it is and Spin are on the first screen in every theme", async () => {
  const p = await open(browser, web.url, state(night()));
  const skins = await p.$$eval("#skinSelect option", (o) => o.map((x) => x.value).filter((v) => v !== "__build"));
  assert.ok(skins.length > 30);
  for (const k of skins) {
    await p.selectOption("#skinSelect", k);
    const m = await p.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(), b = r("#spinBar [data-spin]"), w = r("#spinBar .who"); return { bottom: Math.max(b.bottom, w.bottom), right: b.right, wide: document.documentElement.scrollWidth }; });
    assert.ok(m.bottom < 400 && m.right <= 390 && m.wide <= 390, `${k}: ${JSON.stringify(m)}`);
  }
  assert.deepEqual(p.errors, []); await p.context().close();
});
test("on a phone, a landed game and Pour it are both on the first screen", async () => {
  const p = await open(browser, web.url, state(night({ pending: { gameId: "ag0", spunBy: "a", by: "a" } })));
  const [card, btn] = await p.evaluate(() => ["#landed", "#recordBtn"].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.top, r.bottom]; }));
  assert.ok(card[0] < 200 && btn[1] < 780, JSON.stringify([card, btn])); await p.context().close();
});
test("windows keep Tab inside and hand focus back", async () => {
  const p = await open(browser, web.url, state(night()), { viewport: { width: 1280, height: 800 } });
  await p.focus("#syncBtn"); await p.keyboard.press("Enter");
  for (let i = 0; i < 12; i++) { await p.keyboard.press("Tab"); assert.ok(await p.evaluate(() => document.querySelector("#sheet").contains(document.activeElement))); }
  await p.keyboard.press("Escape");
  await until(() => p.evaluate(() => document.activeElement.id === "syncBtn"), "focus back on Sync");
  assert.equal(await p.evaluate(() => document.documentElement.classList.contains("has-dialog")), false); await p.context().close();
});
test("saves from older versions still open", async () => {
  const p = await open(browser, web.url, { night: night(), archive: [], themeMusic: { xbox: { kind: "youtube", id: "x", url: "https://youtu.be/dQw4w9WgXcQ" } } });
  for (const t of TABS) await p.click("#tab-" + t);
  assert.equal((await saved(p)).night.players.length, 3); assert.deepEqual(p.errors, []); await p.context().close();
});
test("the catalog lists match what the page says about them", async () => {
  const html = await readFile(path.join(ROOT, "index.html"), "utf8"), sw = await readFile(path.join(ROOT, "sw.js"), "utf8");
  assert.equal(html.match(/CATALOG_REV = (\d+)/)[1], sw.match(/CATALOG_REV = (\d+)/)[1]);
  const catalog = JSON.parse(html.match(/const CATALOG = (\[.*\]);/)[1]);
  for (const [, f] of sw.matchAll(/"\.\/(catalog\/\w+\.json)"/g)) {
    const list = JSON.parse(await readFile(path.join(ROOT, f), "utf8")), id = path.basename(f, ".json");
    assert.ok(list.every((g) => g.length === 3 && typeof g[0] === "string"), f);
    assert.equal(catalog.find((c) => c.id === id)?.full, list.length, f);
  }
});
test("works offline once saved", async () => {
  const p = await open(browser, web.url, state(night()), { serviceWorkers: "allow" });
  await until(() => p.evaluate(async () => { const c = (await caches.keys()).find((k) => k.startsWith("pd-shell")); return !!c && !!navigator.serviceWorker.controller && !!(await (await caches.open(c)).match("./catalog/n64.json?v=" + 7, { ignoreSearch: true })); }), "the offline copy", 30000);
  await p.context().setOffline(true); await p.reload();
  await p.click("#tab-games"); await p.selectOption("#catConsoleSel", "n64");
  if (await p.isChecked("#catParty")) await p.click("label:has(#catParty)");
  await p.fill("#catSearch", "GoldenEye");
  await until(async () => /GoldenEye 007/.test(await p.innerText("#view-games")), "the N64 list offline"); await p.context().close();
});
test("a #games link opens the Games tab on that console", async () => {
  const p = await open(browser, web.url + "#games=ps2", state(night()));
  const at = () => p.evaluate(() => [document.querySelector("#view-games").hidden, document.querySelector("#catConsoleSel")?.value, location.hash]);
  assert.deepEqual(await at(), [false, "ps2", ""]);
  // while it's already open, on a console there's no list for, and with no console at all
  for (const [hash, want] of [["#games=dreamcast", "dreamcast"], ["#games=saturn", "all"], ["#games=gc", "gc"], ["#games", "all"]]) {
    await p.click("#tab-spin"); await p.evaluate((h) => { location.hash = h; }, hash);
    await until(async () => { const [hidden, c, h] = await at(); return !hidden && c === want && h === ""; }, hash);
  }
  assert.deepEqual((await saved(p)).night.players.length, 3); assert.deepEqual(p.errors, []); await p.context().close();
});
