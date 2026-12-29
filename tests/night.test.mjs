// The core of a night: recording, pouring, sitting out, fixing mistakes, and what comes in from outside.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { serve, launch, open, saved, night, state, game, winner, closePour, shots, until } from "./helpers.mjs";

let web, browser;
before(async () => { [web, browser] = await Promise.all([serve(), launch()]); });
after(async () => { await browser?.close(); web?.close(); });
const pending = (o = {}) => night({ pending: { gameId: "ag0", spunBy: "a", by: "a" }, ...o });
const start = (n, over, opts) => open(browser, web.url, state(n, over), opts);
const done = async (p) => { assert.deepEqual(p.errors, []); await p.context().close(); };
const drinks = async (p) => Object.fromEntries((await saved(p)).night.rounds.at(-1).drinks.map((d) => [d.pid, d.amt]));
async function linkFor(page, n) {
  return web.url + "#night=" + await page.evaluate(async (x) => {
    const z = new Uint8Array(await new Response(new Blob([JSON.stringify(x)]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
    return "z" + btoa(String.fromCharCode(...z)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }, n);
}

test("spinning lands on a game, and recording it moves the turn on", async () => {
  const p = await start(night());
  await p.click("#spinBar [data-spin]");
  await p.waitForSelector("#landed");
  await winner(p, "b"); await p.click("#recordBtn"); await closePour(p);
  const s = await saved(p);
  assert.equal(s.night.rounds.length, 1); assert.equal(s.night.turn, 1); assert.equal(s.night.pending, null);
  assert.deepEqual(await drinks(p), { a: 1, c: 1 });
  await done(p);
});
test("changing your mind about the winner gives the first pick a full pour back", async () => {
  const p = await start(pending());
  await winner(p, "a"); await winner(p, "b"); await p.click("#recordBtn");
  assert.deepEqual(await drinks(p), { a: 1, c: 1 });
  await done(p);
});
test("winner drinks half follows the winner", async () => {
  const p = await start(pending(), { winnerHalf: true });
  await winner(p, "a"); await winner(p, "b"); await p.click("#recordBtn");
  assert.deepEqual(await drinks(p), { a: 1, b: 0.5, c: 1 });
  await done(p);
});
test("a hand-tuned pour comes back when that player isn't the winner after all", async () => {
  const p = await start(pending());
  await p.click('[data-dpid=a] [data-dstep="0.25"]');
  await winner(p, "a"); await winner(p, "b"); await p.click("#recordBtn");
  assert.deepEqual(await drinks(p), { a: 1.25, c: 1 });
  await done(p);
});
test("someone left out by hand stays out when the winner or amount changes", async () => {
  const p = await start(pending());
  await p.click("[data-don=c]"); await winner(p, "b"); await p.click('#landed [data-amt="2"]'); await p.click("#recordBtn");
  assert.deepEqual(await drinks(p), { a: 2 });
  await done(p);
});
test("the winner still drinks when ticked by hand", async () => {
  const p = await start(pending());
  await winner(p, "b"); await p.click("[data-don=b]"); await p.click("#recordBtn");
  assert.deepEqual(await drinks(p), { a: 1, b: 0.5, c: 1 });
  await done(p);
});
test("typing an amount keeps the winner out", async () => {
  const p = await start(pending());
  await winner(p, "b"); await p.fill("#amtInput", "1.5"); await p.click("#recordBtn");
  assert.deepEqual(await drinks(p), { a: 1.5, c: 1.5 });
  await done(p);
});
test("logging a game follows the same rules", async () => {
  const p = await start(night());
  await p.click("#callGame"); await p.fill("#logTitle", "Darts");
  await p.click("label:has(input[name=logWinner][value=a])"); await p.click("label:has(input[name=logWinner][value=b])"); await p.click("#logSave");
  assert.deepEqual(await drinks(p), { a: 1, c: 1 });
  await done(p);
});

test("sitting out: no turns, no drinks, games off the wheel, record kept", async () => {
  const p = await start(night({ turn: 1, rounds: [game("r1", "ag0", "Halo 3 Ann", "b", [{ pid: "a", amt: 1 }, { pid: "c", amt: 1 }])] }));
  await p.click("#tab-scores"); await p.click('[data-sit="b"]');
  let s = await saved(p); assert.equal(s.night.players[1].out, true);
  await p.click("#tab-spin");
  assert.match(await p.innerText("#spinBar .who"), /cy/i);
  assert.match(await p.innerText(".pool-opts summary"), /9 games left/);
  await p.click("#spinBar [data-spin]"); await p.waitForSelector("#landed");
  assert.equal(await p.locator("input[name=winner][value=b]").count(), 0);
  await winner(p, "a"); await p.click("#recordBtn"); await closePour(p);
  assert.deepEqual(await drinks(p), { c: 1 });
  assert.match(await p.innerText("#spinBar .who"), /ann/i);
  await p.click("#tab-scores"); await p.click('[data-sit="b"]');
  s = await saved(p); assert.equal(s.night.players[1].out, undefined);
  assert.equal(s.night.rounds[0].winner, "b");
  await done(p);
});
test("sitting out while a game is up takes that player off the card", async () => {
  const p = await start(pending());
  await winner(p, "b");
  await p.click("#tab-scores"); await p.click('[data-sit="b"]'); await p.click("#tab-spin");
  await p.click("#recordBtn"); assert.equal((await saved(p)).night.rounds.length, 0, "needs a new winner first");
  await winner(p, "a"); await p.click("#recordBtn");
  assert.deepEqual(await drinks(p), { c: 1 });
  await done(p);
});
test("the last player can't sit out", async () => {
  const p = await start(night(), { tab: "scores" });
  for (const id of ["a", "b", "c"]) await p.click(`[data-sit="${id}"]`);
  assert.equal((await saved(p)).night.players.filter((x) => !x.out).length, 1);
  await done(p);
});

test("editing a 'shots taken off' entry keeps it", async () => {
  const p = await start(night({ rounds: [{ id: "off", ts: 1, gameId: null, note: "Shots taken off", winner: null, drinks: [{ pid: "a", amt: -0.5 }] }] }));
  await p.click("[data-editround=off]"); await p.click('[data-repid=a] [data-restep="-0.25"]'); await p.click("#reSave");
  assert.deepEqual(await drinks(p), { a: -0.75 });
  await done(p);
});
test("undoing a finale game reopens its match", async () => {
  const p = await start(night(), { tab: "scores" });
  await p.click("[data-sheet=finale]"); await p.click('[data-fsize="2"]'); await p.click('[data-fwin="0:0:a"]');
  assert.ok((await saved(p)).night.finale.champion);
  await p.click("#closeSheet", { force: true }).catch(() => {}); await closePour(p); await closePour(p);
  await p.evaluate(() => document.querySelectorAll(".overlay").forEach((o) => (o.hidden = true)));
  await p.click("#tab-spin"); await p.click("#undoRound");
  const f = (await saved(p)).night.finale;
  assert.equal(f.champion, null); assert.equal(f.rounds[0][0].winner, null);
  await done(p);
});
test("a pour that was closed can't close the next one", async () => {
  const p = await start(night(), { tab: "scores" }, { reducedMotion: "no-preference" });
  const pen = '[data-pen="1"][data-pid="a"]';
  await p.click(pen); await p.waitForSelector("#pour:not([hidden])"); await p.click("#pour");
  await p.click('[data-pen="1"][data-pid="b"]'); await p.waitForTimeout(2300); // the first would have ended by now
  assert.equal(await p.locator("#pour").isHidden(), false);
  assert.match(await p.innerText("#pour .who"), /Bo/);
  await done(p);
});

test("a night link can't run code, and still opens", async () => {
  const p = await start(night());
  const evil = '<img src=x onerror="window.hacked=1">', n = night({ id: "other" });
  Object.assign(n.players[0], { emoji: evil, color: `red" onmouseover="window.hacked=1`, name: evil, art: evil });
  n.players[1].id = `b" autofocus onfocus="window.hacked=1`;
  n.rounds = [{ ...game(evil, "ag0", evil, "c", [{ pid: "a", amt: evil }, { pid: "a", amt: 1 }]), sub: evil }]; n.rolls = [{ ts: 1, result: evil }];
  const url = await linkFor(p, n);
  await p.goto("about:blank"); await p.goto(url); await p.click("#importNight");
  for (const t of ["setup", "spin", "scores", "stats", "history"]) { await p.click("#tab-" + t); await p.waitForTimeout(80); }
  assert.equal(await p.evaluate(() => window.hacked), undefined);
  const s = await saved(p);
  assert.equal(s.night.id, "other"); assert.equal(s.night.players.length, 2); assert.deepEqual(shots(s), { a: 1 });
  await done(p);
});
test("a normal night survives a link unchanged", async () => {
  const p = await start(night());
  const n = night({ id: "other", turn: 2, dir: -1, spinMode: "round", queue: [{ gameId: "ag1", spunBy: "a", by: "a" }], nextMod: { double: true }, finale: { stake: 1, rounds: [[{ a: "a", b: "b", winner: null, game: "" }]], champion: null }, rounds: [{ ...game("r1", "ag0", "Tom & Jerry's <3", "b", [{ pid: "a", amt: 1.5 }]), sub: "Tennis", bets: [{ pid: "c", pick: "b", right: true }] }] });
  Object.assign(n.players[0], { emoji: "🧙", color: "#e53935", nicks: "Annie, A", glass: "halo", winLine: "Too easy & done" });
  const url = await linkFor(p, n);
  await p.goto("about:blank"); await p.goto(url); await p.click("#importNight");
  assert.deepEqual((await saved(p)).night, JSON.parse(JSON.stringify(n)));
  await done(p);
});
test("a backup brings back nights, lists, rules and settings on a new phone", async () => {
  const old = await start(night(), { tab: "history", archive: [night({ id: "past", rounds: [game("r1", "ag0", "Halo 3", "a", [{ pid: "b", amt: 1 }])] })], defaultShots: 2, houseRules: [{ id: "h1", text: "No phones", amt: 0.5 }], subGames: { darts: ["501", "Cricket"] }, themeMusic: { xbox: [{ kind: "youtube", id: "dQw4w9WgXcQ", type: "video", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }] } });
  const [file] = await Promise.all([old.waitForEvent("download"), old.click("#dlBackup")]);
  const text = await (await import("node:fs/promises")).readFile(await file.path(), "utf8");
  await done(old);
  const p = await open(browser, web.url, null);
  await p.click("#tab-history"); await p.fill("#importBox", text); await p.click("#importBtn");
  const s = await saved(p);
  assert.equal(s.archive.length, 1); assert.equal(s.defaultShots, 2); assert.equal(s.houseRules[0].text, "No phones");
  assert.deepEqual(s.subGames.darts, ["501", "Cricket"]); assert.equal(s.themeMusic.xbox.length, 1); assert.equal(s.night.id, "night1");
  await done(p);
});
test("a phone that can't save says so", async () => {
  const p = await start(night());
  await p.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); }; });
  await p.click("#skipTurn");
  await until(async () => /couldn't save/.test(await p.innerText("#toast")), "the storage warning");
  await done(p);
});

test("a theme with two announcers has them take turns, and one alone does all the talking", async () => {
  const MAN = "2gfDLuf2nZfSrUuWQo1W", WOMAN = "DFsSziEcElk6CchtHxRP", names = { [MAN]: "Hank Turner - Southern", [WOMAN]: "Olivia - English Latino" };
  const run = async (ids, cfg = {}) => {
    const asked = [], lib = ids.map((id) => ({ id, name: names[id] }));
    const page = await open(browser, web.url, state(night(), { skin: "gta6", tab: "history", voice: true }), {
      local: { "pd.elevenKey": "k", "pd.elevenCfg": JSON.stringify({ lib, libAt: Date.now(), ...cfg }) },
      setup: (c) => c.route("https://api.elevenlabs.io/**", (r) => { asked.push(r.request().url().match(/text-to-speech\/(\w+)/)?.[1]); r.fulfill({ status: 200, contentType: "audio/mpeg", headers: { "access-control-allow-origin": "*" }, body: "x" }); }) });
    const label = await page.locator("#xiThemeVoice option").first().textContent();
    for (let i = 0; i < 3; i++) { await page.evaluate(() => document.querySelector("#voiceTest2").click()); await page.waitForTimeout(250); }
    assert.deepEqual(page.errors, []); await page.context().close(); return { asked, label };
  };
  const both = await run([WOMAN, MAN]); assert.deepEqual(both.asked, [MAN, WOMAN], "each says it once, and the third time is already saved"); assert.match(both.label, /Hank Turner and Olivia, taking turns/);
  assert.deepEqual((await run([WOMAN])).asked, [WOMAN]);
  assert.deepEqual((await run([WOMAN, MAN], { theme: { gta6: WOMAN } })).asked, [WOMAN], "a voice picked by hand wins");
});
test("everyone spins first stays on after a restart and into every next night", async () => {
  const p = await start(night({ rounds: [game("r1", "ag0", "Halo 3 Ann", "a", [{ pid: "b", amt: 1 }])] }));
  await p.click("#poolCtl summary"); await p.click('[data-smode="round"]'); await p.reload();
  for (const mode of ["same", "keep", "new"]) {
    const was = (await saved(p)).night.id; await p.evaluate(() => document.querySelector("#endBtn").click()); await p.click(`[data-end="${mode}"]`);
    await until(async () => (await saved(p)).night.id !== was, "the next night"); assert.equal((await saved(p)).night.spinMode, "round", mode);
    await p.evaluate(() => { const s = JSON.parse(localStorage.getItem("pourDecisions.v1")); s.night.started = Date.now(); localStorage.setItem("pourDecisions.v1", JSON.stringify(s)); }); await p.reload();
  }
  await done(p);
});
test("the footer says which app this is, with the same version as the offline cache", async () => {
  const p = await start(night()), sw = await (await fetch(web.url + "sw.js")).text();
  assert.equal(await p.innerText("#appVersion"), `Pour Decisions Online · version ${sw.match(/VERSION = "v(\d+)"/)[1]}`); await done(p);
});
