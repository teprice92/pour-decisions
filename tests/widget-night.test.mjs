import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { foldEvents, keyFor, roomFor, scoreboard, seal, tonightCandidates, unseal } from "../widget/pour-night.mjs";
import { makeNight } from "./helpers/widget-night.mjs";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const grab = (start) => { const i = html.indexOf(start); assert.ok(i > 0, start); return html.slice(i, html.indexOf("\n  }\n", i) + 4); };

test("scoreboard: shots, wins, turn, game in play, last result", () => {
  const b = scoreboard(makeNight());
  assert.deepEqual(b.players.map((p) => [p.name, p.shots, p.wins]), [["Sam", 2.75, 0], ["Jo", 1, 1], ["Al", 0.5, 1]]);
  assert.equal(b.status, "live");
  assert.equal(b.roundsPlayed, 3); // the penalty isn't a game
  assert.equal(b.turn.name, "Jo");
  assert.deepEqual([b.playing.title, b.playing.spunBy.name], ["Uno", "Jo"]);
  assert.deepEqual([b.lastResult.title, b.lastResult.winner, b.lastResult.tie], ["Tetris", null, true]);
  assert.deepEqual(b.lastResult.drinks, [{ id: "s", name: "Sam", amt: 0.5 }]);
});

test("scoreboard: agrees with totals() in index.html", () => {
  const totals = new Function("N", grab("  function totals(night") + "\nreturn totals;")(() => null);
  const n = makeNight(), t = totals(n);
  for (const p of scoreboard(n).players) assert.deepEqual({ shots: p.shots, wins: p.wins }, t[p.id]);
});

test("scoreboard: odd data, empty nights, ended nights", () => {
  const n = makeNight();
  n.players.push({ id: "__proto__", name: "x\u0000<b>" }, null); n.players.pop();
  n.rounds.push({ gameId: "z", title: "Gone", winner: "left", drinks: [{ pid: "left", amt: 9 }, { pid: "s", amt: "5" }] }, null, { gameId: "y", winner: null });
  n.turn = -1; n.ended = 5;
  const b = scoreboard(n);
  assert.equal(b.players.find((p) => p.id === "s").shots, 2.75);
  assert.equal(b.status, "ended"); assert.equal(b.turn, null);
  assert.equal(scoreboard({ id: "e", players: [], rounds: [], turn: 0 }).turn, null);
  assert.throws(() => scoreboard({ nope: 1 }), TypeError);
});

test("scoreboard: marks the linked player, by id or by usual name", () => {
  const me = (o) => scoreboard(makeNight(), o).players.filter((p) => p.isMe).map((p) => p.name);
  assert.deepEqual(me({ myPlayerId: "s" }), ["Sam"]);
  assert.deepEqual(me({ myNameKey: "jo" }), ["Jo"]);
  assert.deepEqual(me({}), []);
});

test("tonight: newest active night first; skips ended, stale and relay-code nights", () => {
  const now = Date.parse("2026-12-28T02:00:00Z"), ago = (h) => new Date(now - h * 3600e3).toISOString();
  const l = (id, h, more) => ({ id, room: id, code: "ABCDEFG4", ended_at: null, last_active_at: ago(h), ...more });
  const got = tonightCandidates([
    l("yesterday", 30), l("earlier", 5), l("ended", 0, { ended_at: ago(0) }), l("now", 1),
    l("relay", 0, { code: "ABCDEF2" }), l("sameRoom", 3, { room: "now" }),
  ], { now });
  assert.deepEqual(got.map((x) => x.id), ["now", "earlier"]);
  assert.deepEqual(tonightCandidates([], { now }), []);
});

test("encryption: same room, key and format as index.html", async () => {
  const code = "ABCDEFG4", syncKeys = new Function(grab("  async function syncKeys(code)") + "\nreturn syncKeys;")();
  const app = await syncKeys(code);
  assert.equal(app.topic.split("/").pop(), await roomFor(code));
  const appSeal = new Function("Sync", grab("  async function seal(obj, key") + "\nreturn seal;")({ key: app.key });
  const body = Buffer.from(await appSeal({ v: 1, night: { id: "q", emoji: "🍻" } })).toString("base64url");
  assert.equal((await unseal(body, await keyFor(code))).night.emoji, "🍻");
  await assert.rejects(unseal(body, await keyFor("ABCDEFH4")));
  assert.deepEqual(await unseal(await seal({ a: 1 }, app.key), app.key), { a: 1 });
});

const ev = (seq, e) => ({ seq, event: { v: 1, id: `0000000${seq}-0000-4000-8000-000000000000`, nightId: "night1", ts: seq, ...e } });
test("fold: a result moves the turn exactly as advanceTurn() does, and folding twice changes nothing", () => {
  const advanceTurn = new Function("N", grab("  function turnIndex(n") + grab("  function advanceTurn(n") + "\nreturn advanceTurn;")(() => ({ players: [] }));
  for (const dir of [1, -1]) {
    const n = makeNight(); n.dir = dir;
    const want = structuredClone(n); advanceTurn(want);
    const e = [ev(1, { op: "result", gameId: "g-uno", title: "Uno", winner: "s", drinks: [{ pid: "a", amt: 1 }] })];
    const once = foldEvents(n, e).night;
    assert.equal(once.turn, want.turn); assert.equal(once.pending, null);
    assert.deepEqual(foldEvents(once, e), { night: once, blocked: false });
    assert.equal(n.rounds.length, 4); // input untouched
  }
});

test("fold: queued rounds keep the turn and bring up the next game", () => {
  const n = makeNight(); n.pending.queued = true; n.queueOn = true; n.queue = [{ gameId: "g-pong", spunBy: "s", by: "a" }];
  const r = foldEvents(n, [ev(1, { op: "result", gameId: "g-uno", title: "Uno", winner: null, drinks: [] })]).night;
  assert.equal(r.turn, n.turn); assert.equal(r.pending.gameId, "g-pong"); assert.equal(r.pending.queued, true);
});

test("fold: stops at a gap or an unknown op; skips unreadable events and other nights", () => {
  const log = { op: "log", gameId: "x", title: "X", winner: null, drinks: [] };
  const n = makeNight();
  assert.deepEqual([foldEvents(n, [ev(2, log)]).blocked, foldEvents(n, [ev(2, log)]).night.rounds.length], [true, 4]);
  const u = foldEvents(n, [ev(1, log), ev(2, { op: "future" }), ev(3, log)]);
  assert.deepEqual([u.blocked, u.night.evSeq, u.night.rounds.length], [true, 1, 5]);
  const s = foldEvents(n, [{ seq: 1, event: null }, ev(2, { ...log, nightId: "other" }), ev(3, log)]);
  assert.deepEqual([s.blocked, s.night.evSeq, s.night.rounds.length], [false, 3, 5]);
});
