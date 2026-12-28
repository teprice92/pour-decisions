// Pour Decisions: pure logic for a night object. No network, no storage, no DOM.
// Field names match index.html: night.players[].{id,name,emoji,color,games}, night.turn (index into players),
// night.rounds[].{id,ts,gameId,title,winner,drinks:[{pid,amt}]}, night.pending.{gameId,spunBy}, night.started/ended.

export const LIVE_CODE = /^[A-Z2-9]{7}4$/; // database rooms; codes ending 1-3 are the older MQTT relay ones
const enc = new TextEncoder(), dec = new TextDecoder();

// ---------- Codes and encryption (the same derivation as syncKeys/seal in index.html) ----------

const sha = async (t) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(t)));
export async function roomFor(code) {
  return [...(await sha("pour-decisions room " + code)).slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export async function keyFor(code) {
  return crypto.subtle.importKey("raw", await sha("pour-decisions key " + code), "AES-GCM", false, ["encrypt", "decrypt"]);
}
export function toB64url(bytes) {
  let s = ""; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function fromB64url(text) {
  return Uint8Array.from(atob(String(text).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}
export async function seal(obj, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return toB64url(out);
}
export async function unseal(text, key) {
  const b = fromB64url(text);
  let plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.slice(0, 12) }, key, b.slice(12)));
  // index.html's history messages start with a kind byte: 106 = plain JSON, 122 = gzip. Night messages don't ("{" is 123).
  if (plain[0] === 122) plain = new Uint8Array(await new Response(new Blob([plain.slice(1)]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  else if (plain[0] === 106) plain = plain.slice(1);
  return JSON.parse(dec.decode(plain));
}

// ---------- Reading a night ----------

export const isNight = (n) => !!n && typeof n === "object" && typeof n.id === "string" && Array.isArray(n.players) && Array.isArray(n.rounds);
const text = (v, max) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
const num = (v) => (Number.isFinite(v) ? v : 0);
export const nameKey = (name) => text(name, 80).toLowerCase(); // as in index.html

const players = (n) => n.players.filter((p) => p && typeof p.id === "string");
// like turnIndex() in index.html: players who are out are skipped
const turnIndexOf = (n) => {
  const l = n.players.length; if (!l) return 0;
  const at = Math.trunc(num(n.turn)) % l, dir = n.dir || 1;
  for (let k = 0; k < l; k++) { const i = (((at + k * dir) % l) + l) % l; if (!n.players[i]?.out) return i; }
  return at;
};
const spinnerOf = (n) => (n.players.length ? n.players[turnIndexOf(n)] : null);
function gameTitle(n, id) {
  for (const p of players(n)) { const g = (p.games || []).find((x) => x && x.id === id); if (g) return text(g.title, 120); }
  return text((n.extras || []).find((x) => x && x.id === id)?.title, 120);
}

// Everything the widget shows, as plain values. Names are other people's text: put them in with textContent, never innerHTML.
export function scoreboard(night, { myPlayerId = null, myNameKey = null } = {}) {
  if (!isNight(night)) throw new TypeError("Not a night");
  const by = new Map(players(night).map((p) => [p.id, { id: p.id, name: text(p.name, 40) || "?", emoji: text(p.emoji, 16), color: /^#[0-9a-f]{3,8}$/i.test(p.color) ? p.color : null, shots: 0, wins: 0, isMe: false }]));
  const rounds = night.rounds.filter((r) => r && typeof r === "object");
  for (const r of rounds) {
    if (by.has(r.winner)) by.get(r.winner).wins++;
    for (const d of Array.isArray(r.drinks) ? r.drinks : []) if (d && by.has(d.pid)) by.get(d.pid).shots += num(d.amt);
  }
  const me = by.get(myPlayerId) || (myNameKey && [...by.values()].find((p) => nameKey(p.name) === myNameKey));
  if (me) me.isMe = true;
  const ref = (id) => (by.has(id) ? { id, name: by.get(id).name } : null);
  const games = rounds.filter((r) => r.gameId), last = games[games.length - 1];
  const up = spinnerOf(night);
  return {
    nightId: night.id,
    status: night.ended ? "ended" : night.started ? "live" : "lineup",
    startedAt: night.started || null, endedAt: night.ended || null,
    players: [...by.values()].sort((a, b) => b.shots - a.shots || b.wins - a.wins),
    roundsPlayed: games.length,
    turn: up && !night.ended ? ref(up.id) : null,
    playing: night.pending?.gameId ? { gameId: night.pending.gameId, title: gameTitle(night, night.pending.gameId), spunBy: ref(night.pending.spunBy) } : null,
    lastResult: last ? {
      roundId: last.id, title: text(last.title, 120), winner: ref(last.winner), tie: !last.winner, at: last.ts || null,
      drinks: (last.drinks || []).filter((d) => d && by.has(d.pid)).map((d) => ({ ...ref(d.pid), amt: num(d.amt) })),
    } : null,
  };
}

// Live nights worth trying for "tonight", best first. A rolling window, not a calendar date: nights run past midnight.
export const TONIGHT_MS = 18 * 3600e3;
export function tonightCandidates(links, { now = Date.now(), maxAgeMs = TONIGHT_MS } = {}) {
  const at = (l) => Date.parse(l.last_active_at) || 0, seen = new Set();
  return (links || [])
    .filter((l) => l && !l.ended_at && LIVE_CODE.test(l.code) && now - at(l) <= maxAgeMs)
    .sort((a, b) => at(b) - at(a) || (Date.parse(b.started_at) || 0) - (Date.parse(a.started_at) || 0))
    .filter((l) => !seen.has(l.room) && seen.add(l.room)); // one room holds one night, however many links it has had
}

// ---------- The event log (Part 2) ----------
// An event is {v:1, id, nightId, op, ...}. night.evSeq is the last event already folded into a saved night, so
// folding again is harmless, and a phone that overwrites the night with an older copy just has them folded back in.

export const q4 = (n) => Math.max(0, Math.round(n * 4) / 4); // quarter shots, as in index.html
export const roundIdFor = (eventId) => "w" + eventId.replace(/-/g, "").slice(0, 15);
export const MAX_SHOTS = 20;

function applyEvent(n, ev) {
  const has = (pid) => n.players.some((p) => p.id === pid);
  const winner = has(ev.winner) ? ev.winner : null;
  const drinks = (Array.isArray(ev.drinks) ? ev.drinks : []).filter((d) => d && has(d.pid) && Number.isFinite(d.amt)).map((d) => ({ pid: d.pid, amt: Math.min(q4(d.amt), MAX_SHOTS) })).filter((d) => d.amt > 0);

  if (ev.op === "edit") { // like "✎ Edit": fixes the record, doesn't touch turns
    const r = n.rounds.find((x) => x.id === ev.roundId); if (!r) return;
    r.winner = winner; r.drinks = drinks; r.edited = ev.ts;
    (r.bets || []).forEach((b) => (b.right = !!winner && b.pick === winner));
    return;
  }

  const id = roundIdFor(ev.id);
  if (n.rounds.some((r) => r.id === id)) return;
  const round = { id, ts: ev.ts, gameId: ev.gameId, title: text(ev.title, 120), by: null, spunBy: null, injected: true, winner, drinks };

  if (ev.op === "log") { // like saveLog
    (n.extras = n.extras || []).push({ id: ev.gameId, title: round.title, by: null });
    n.rounds.push(round);
    return;
  }

  // op "result": like recordRound. If the wheel has moved on since, keep the round and leave the wheel alone.
  const p = n.pending;
  if (!p || p.gameId !== ev.gameId) { n.rounds.push(round); return; }
  const game = [...n.players.flatMap((x) => x.games || []), ...(n.extras || [])].find((g) => g.id === p.gameId);
  Object.assign(round, { by: p.by ?? null, console: game?.console, spunBy: p.spunBy, injected: !!p.injected, mod: p.injected ? undefined : n.nextMod || undefined, queued: p.queued || undefined, sub: p.sub || undefined });
  n.rounds.push(round);
  if (!p.injected) {
    const l = n.players.length;
    if (!p.queued && l) { // advanceTurn() in index.html: step once, skipping players who are out
      let i = turnIndexOf(n);
      for (let k = 0; k < l; k++) { i = (((i + (n.dir || 1)) % l) + l) % l; if (!n.players[i]?.out) break; }
      n.turn = i;
    }
    n.nextMod = null;
  }
  n.pending = (n.paused || []).pop()?.pending || null;
  if (!n.pending && n.queueOn && !n.reorder) { // nextFromQueue
    const next = (n.queue || []).shift();
    if (next) n.pending = { ...next, queued: true }; else n.queueOn = false;
  }
}

const OPS = new Set(["log", "result", "edit"]);
// events: [{seq, event}] in order; event is null if it couldn't be decrypted. Returns a new night.
// Stops (blocked: true) at a gap or at an op this version doesn't know, rather than marking it as done.
export function foldEvents(night, events) {
  const n = structuredClone(night);
  let blocked = false;
  for (const { seq, event } of events) {
    const done = n.evSeq || 0;
    if (seq <= done) continue;
    if (seq !== done + 1 || (event && (event.v !== 1 || !OPS.has(event.op)))) { blocked = true; break; }
    if (event && event.nightId === n.id && typeof event.id === "string") applyEvent(n, event);
    n.evSeq = seq;
  }
  return { night: n, blocked };
}
