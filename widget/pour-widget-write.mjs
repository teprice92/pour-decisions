// Pour Decisions: writing from a signed-in device (Part 2). OFF unless created with enabled: true, and even then
// the server refuses without its own switch and a grant for this night and device (see NOTES.md).
//
// Nothing here overwrites a night. Each change is one event added to the night's log, and only if this device has
// seen every earlier event. If it hasn't, it reads them, checks the change still makes sense, and tries again.
import { PourError } from "./pour-auth.mjs";
import { MAX_SHOTS, foldEvents, nameKey, q4, roundIdFor, seal } from "./pour-night.mjs";

export const WRITE_RPCS = Object.freeze(["pd_append_event", "pd_claim_player"]);

export function createPourWriter({ auth, client, enabled = false, now = Date.now, maxRebases = 6 }) {
  const rpc = auth.rpcFor(enabled === true ? WRITE_RPCS : []);
  const gate = () => { if (enabled !== true) throw new PourError("write_disabled", "Writing is turned off on this device"); };

  async function load(linkId) {
    const link = (await client.liveNights()).find((l) => l.id === linkId);
    if (!link) throw new PourError("not_member", "That night isn't on this account");
    const got = await client.open(link, { allEvents: true });
    if (!got) throw new PourError("no_night", "That live night is gone");
    const head = got.events.length ? got.events[got.events.length - 1].seq : 0;
    if (!got.linked || got.night.ended || link.ended_at) throw new PourError("night_ended", "That night is over");
    // written by a newer version, or a saved night that claims events the log doesn't have: adding more could lose them
    if (got.blocked || (got.night.evSeq || 0) !== head) throw new PourError("update_needed", "This device can't safely write to this night");
    return { ...got, head };
  }

  // plan(night) returns the event's fields, or throws PourError("conflict") if the change no longer makes sense.
  async function submit(linkId, plan, key = crypto.randomUUID()) {
    gate();
    try {
      const device = await client.device(), ts = now();
      for (let i = 0; i <= maxRebases; i++) {
        const at = await load(linkId);
        const mine = at.events.find((e) => e.key === key); // saved by an earlier try whose answer got lost
        if (mine) return { seq: mine.seq, duplicate: true, rebased: i, key, night: at.night };
        if (!at.night.started) throw new PourError("not_started", "Start the night first");
        const event = { v: 1, id: key, nightId: at.night.id, ts, ...plan(at.night) };
        const args = { p_link: linkId, p_device: device.id, p_expected_seq: at.head, p_key: key, p_body: await seal(event, at.key) };
        let r;
        try { r = await rpc("pd_append_event", args); }
        catch (e) { if (e.code !== "offline") throw e; r = await rpc("pd_append_event", args); } // same key, so it can't count twice
        if (r.status === "ok") return { seq: r.seq, duplicate: r.duplicate, rebased: i, key, night: foldEvents(at.night, [{ seq: r.seq, event }]).night };
        if (r.status !== "stale") throw new PourError("server", "Unexpected answer to a write");
      }
      throw new PourError("busy", "Too many changes at once. Try again.");
    } catch (e) { e.key = key; throw e; } // pass this key back in to retry safely
  }

  function checked(night, { winner = null, drinks = [] }) {
    const has = (id) => night.players.some((p) => p.id === id);
    if (winner !== null && !has(winner)) throw new PourError("bad_input", "The winner isn't in this night");
    const seen = new Set();
    return { winner, drinks: drinks.map(({ pid, amt }) => {
      if (!has(pid) || seen.has(pid)) throw new PourError("bad_input", "Each drinker must be in this night, once");
      if (!(amt > 0 && amt <= MAX_SHOTS) || q4(amt) !== amt) throw new PourError("bad_input", "Shots go in quarters, up to " + MAX_SHOTS);
      seen.add(pid); return { pid, amt };
    }) };
  }
  const same = (a, b) => (a.winner || null) === (b.winner || null) && JSON.stringify([...(a.drinks || [])].map((d) => [d.pid, d.amt]).sort()) === JSON.stringify([...(b.drinks || [])].map((d) => [d.pid, d.amt]).sort());

  return {
    enabled: enabled === true,
    // A game played off the wheel. Two devices logging at once both count. winner: a player id, or null for a tie.
    logGame: (linkId, { title, winner, drinks }, { key } = {}) => submit(linkId, (n) => {
      const t = String(title || "").trim(); if (!t || t.length > 120) throw new PourError("bad_input", "Name the game");
      return { op: "log", gameId: crypto.randomUUID().slice(0, 13), title: t, ...checked(n, { winner, drinks }) };
    }, key),
    // The result of the game that's up now. gameId is board.playing.gameId as the person saw it, so if somebody else
    // already recorded it this is a "conflict", not a second round.
    recordResult: (linkId, { gameId, winner, drinks }, { key } = {}) => submit(linkId, (n) => {
      if (!gameId || n.pending?.gameId !== gameId) throw new PourError("conflict", "That game was already recorded, or the wheel moved on");
      const g = [...n.players.flatMap((p) => p.games || []), ...(n.extras || [])].find((x) => x.id === gameId);
      return { op: "result", gameId, title: g?.title || "", ...checked(n, { winner, drinks }) };
    }, key),
    // Fixes a round. seen is the round as the person saw it ({winner, drinks}); if it has changed since, "conflict".
    editRound: (linkId, { roundId, seen, winner, drinks }, { key } = {}) => submit(linkId, (n) => {
      const r = n.rounds.find((x) => x.id === roundId);
      if (!r || !r.gameId || !seen || !same(r, seen)) throw new PourError("conflict", "Someone changed that round first");
      return { op: "edit", roundId, ...checked(n, { winner, drinks }) };
    }, key),
    // "This player is me", for this night, and by name on later nights.
    async claimPlayer(linkId, playerId) {
      gate();
      if (playerId === null) return void (await rpc("pd_claim_player", { p_link: linkId, p_player_id: null }));
      const p = (await load(linkId)).night.players.find((x) => x.id === playerId);
      if (!p) throw new PourError("bad_input", "That player isn't in this night");
      await rpc("pd_claim_player", { p_link: linkId, p_player_id: playerId, p_name_key: nameKey(p.name) || null });
    },
    roundId: roundIdFor,
  };
}
