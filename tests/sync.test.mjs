// Several phones on one night, through a real MQTT relay running here.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { ROOT, serve, launch, open, saved, night, state, winner, closePour, until } from "./helpers.mjs";

const require = createRequire(import.meta.url), Aedes = require("aedes"), ws = require("websocket-stream");
let web, browser, relay, relayUrl, broker;
before(async () => {
  broker = new Aedes(); relay = http.createServer(); ws.createServer({ server: relay }, broker.handle);
  await new Promise((r) => relay.listen(0, "127.0.0.1", r)); relayUrl = `ws://localhost:${relay.address().port}`;
  [web, browser] = await Promise.all([serve({ "/__mqtt.js": path.join(ROOT, "tests/node_modules/mqtt/dist/mqtt.min.js") }), launch()]);
});
after(async () => { await browser?.close(); web?.close(); broker?.close(); relay?.closeAllConnections(); relay?.close(); });

const phone = (s) => open(browser, web.url, s, { local: { "pd.syncRelay": relayUrl, "pd.mqttSrc": "/__mqtt.js" } });
async function pair(n = night(), over = {}) {
  const a = await phone(state(n, over));
  await a.click("#syncBtn"); await a.click("#syncStartBtn"); await a.waitForSelector(".sync-code");
  const code = (await saved(a)).sync.code; await a.click("#closeSheet");
  const b = await phone(state(night({ id: "mine", started: null, sample: true }), { tab: "setup" }));
  await b.click("#syncBtn"); await b.fill("#syncCode", code); await b.click("#syncJoinBtn");
  await until(async () => (await saved(b)).night.id === n.id, "the second phone to join");
  return [a, b];
}
const view = async (p) => { const { night: n, houseRules } = await saved(p); return { ids: n.rounds.map((r) => r.id).sort(), turn: n.turn, pending: n.pending, players: n.players, night: n.id, houseRules }; };
let last = [];
const settle = (a, b, ok, what) => until(async () => { const [x, y] = [await view(a), await view(b)]; try { assert.deepEqual(x, y); return ok(x) && x; } catch { last = [x, y]; return false; } }, what, 15000).catch((e) => { e.message += "\n" + JSON.stringify(last.map((v) => ({ ...v, players: undefined, houseRules: undefined }))); throw e; });
const done = async (...ps) => { for (const p of ps) { assert.deepEqual(p.errors, []); await p.context().close(); } };
const penalty = (p, pid, times = 1) => p.evaluate(([id, t]) => { for (let i = 0; i < t; i++) document.querySelector(`[data-pen="1"][data-pid="${id}"]`).click(); }, [pid, times]);

test("a penalty on one phone shows on the other", async () => {
  const [a, b] = await pair(night(), { tab: "scores" });
  await penalty(a, "a"); await settle(a, b, (v) => v.ids.length === 1, "one round on both");
  await done(a, b);
});
test("changes made at the same moment are all kept", async () => {
  const [a, b] = await pair(night(), { tab: "scores" });
  await b.click("#tab-scores");
  for (let i = 1; i <= 4; i++) {
    await Promise.all([penalty(a, "a", 2), penalty(b, "b", 3)]);
    await settle(a, b, (v) => v.ids.length === i * 5, `${i * 5} rounds on both`);
  }
  await done(a, b);
});
test("a phone that was offline, and restarted, still adds its rounds", async () => {
  const [a, b] = await pair(night(), { tab: "scores" });
  await b.click("#tab-scores"); await penalty(a, "a"); await settle(a, b, (v) => v.ids.length === 1, "the first round");
  await b.evaluate(() => localStorage.setItem("pd.syncRelay", "ws://localhost:9")); await b.reload(); // no relay: offline
  await penalty(b, "b", 2); await penalty(a, "c", 3); await a.waitForTimeout(700); await penalty(a, "c");
  await b.reload(); assert.equal((await saved(b)).night.rounds.length, 3);
  await b.evaluate((u) => localStorage.setItem("pd.syncRelay", u), relayUrl); await b.reload();
  await settle(a, b, (v) => v.ids.length === 7, "all seven rounds");
  await done(a, b);
});
test("the same game recorded on both phones counts once", async () => {
  const [a, b] = await pair(night({ pending: { gameId: "ag0", spunBy: "a", by: "a" } }));
  await winner(a, "a"); await winner(b, "b");
  await Promise.all([a, b].map((p) => p.evaluate(() => document.querySelector("#recordBtn").click())));
  const v = await settle(a, b, (x) => x.ids.length === 1 && !x.pending, "one round, nothing pending");
  assert.equal(v.turn, 1); await done(a, b);
});
test("two people fill in their own lists at once", async () => {
  const n = night({ started: null }); n.players.forEach((p) => p.games.forEach((g) => (g.title = "")));
  const [a, b] = await pair(n, { tab: "setup" });
  await a.focus("#g-ag0"); await b.focus("#g-bg0");
  await Promise.all([a.keyboard.type("Halo 2", { delay: 60 }), b.keyboard.type("Tetris", { delay: 60 })]);
  const v = await settle(a, b, (x) => x.players[0].games[0].title === "Halo 2" && x.players[1].games[0].title === "Tetris", "both lists");
  assert.equal(v.players.length, 3); await done(a, b);
});
test("a change on another phone doesn't lose a spin in progress", async () => {
  const [a, b] = await pair();
  await a.emulateMedia({ reducedMotion: "no-preference" }); await a.reload(); await a.waitForTimeout(1800); // a real, five-second spin
  await b.click("#tab-scores"); await a.click("#spinBar [data-spin]"); await a.waitForTimeout(600); await penalty(b, "b");
  await a.waitForSelector("#landed", { timeout: 12000 });
  await settle(a, b, (v) => v.ids.length === 1 && v.pending, "the penalty and the landed game"); await done(a, b);
});
test("ending the night on one phone ends it everywhere, with nothing lost", async () => {
  const [a, b] = await pair(night(), { tab: "scores" });
  await b.click("#tab-scores"); await penalty(a, "a"); await settle(a, b, (v) => v.ids.length === 1, "the first round"); await closePour(a); await closePour(b);
  await a.evaluate(() => document.querySelector("#endBtn").click()); await a.click("[data-end=keep]");
  await settle(a, b, (v) => v.night !== "night1" && !v.ids.length, "a new night on both");
  for (const p of [a, b]) assert.equal((await saved(p)).archive.find((x) => x.id === "night1").rounds.length, 1);
  await done(a, b);
});
test("a hostile message can't run code on another phone", async () => {
  const [a, b] = await pair(night(), { tab: "setup" }); await b.click("#tab-setup");
  await a.evaluate(() => { const s = JSON.parse(localStorage.getItem("pourDecisions.v1")); s.night.players[0].emoji = '<img src=x onerror="window.hacked=1">'; localStorage.setItem("pourDecisions.v1", JSON.stringify(s)); });
  await a.reload(); await a.waitForTimeout(2000); await a.click("#tab-scores"); await penalty(a, "c");
  await until(async () => (await saved(b)).night.rounds.length === 1, "the message to arrive");
  assert.equal(await b.evaluate(() => window.hacked), undefined); await b.context().close(); await a.context().close();
});
