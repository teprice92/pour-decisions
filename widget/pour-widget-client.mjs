// Pour Decisions: the signed-in, read-only widget client (v1).
//
//   const config = await loadConfig("https://pour-decisions-sepia.vercel.app"); // server side: see loadConfig
//   const auth = createAuth({ config, storage });
//   location.href = await auth.beginSignIn(redirectUrl);   ...then, back on redirectUrl:
//   await auth.completeSignIn(location.href);
//   const client = createPourClient({ auth });
//   const t = await client.tonight();   // {state: "live" | "lineup" | "none", board, ...}; call about every 15 s
//
// It can't change a night: it has no call that writes one, and its RPC caller refuses anything not in READ_RPCS.
import { PourError } from "./pour-auth.mjs";
import { LIVE_CODE, foldEvents, isNight, keyFor, roomFor, scoreboard, tonightCandidates, unseal } from "./pour-night.mjs";

export { createAuth, loadConfig, memoryStorage, PourError } from "./pour-auth.mjs";

// pd_register_device saves a row naming this widget's own sign-in. The rest only read.
// Parties come from the deployed my_parties() (migration 0001), and tonight's party room from a
// direct select on public.live (migration 0003) — both already exist, no widget migration needed.
// pd_my_live_nights / pd_events_since are the widget migration's personal-night + event-log path.
export const READ_RPCS = Object.freeze(["pd_register_device", "my_parties", "pd_my_live_nights", "pd_events_since", "live_get"]);
export const READ_TABLES = Object.freeze(["live"]);
const DEVICE = "pour.widget.device";

// Verified against migration 0003: live_get returns {rev, xrev, crew, party, body, hist, music},
// body only when rev > p_rev (so p_rev 0 always gets it), null when the room is gone. The other
// shapes stay as a fallback, and anything else fails loudly instead of guessing.
export function liveBody(res) {
  const row = Array.isArray(res) ? res[0] : res;
  if (row == null) return null;
  if (typeof row === "string") return row;
  for (const k of ["body", "state", "p_body", "data", "night", "live_get"]) {
    if (typeof row[k] === "string") return row[k];
    if (k in row && row[k] === null) return null;
  }
  throw new PourError("live_shape", "live_get answered in an unexpected shape: " + Object.keys(row).join(", "));
}

export function createPourClient({ auth, label = "Widget", now = Date.now }) {
  const rpc = auth.rpcFor(READ_RPCS);
  const select = auth.selectFor(READ_TABLES);
  let device = null, deviceTag = null;

  async function events(linkId, key, after) {
    const out = [];
    for (;;) {
      const rows = await rpc("pd_events_since", { p_link: linkId, p_after: after });
      for (const r of rows) {
        let event = null; try { event = await unseal(r.body, key); } catch { /* unreadable: counted, never applied */ }
        out.push({ seq: r.seq, key: r.idem_key, event });
      }
      if (rows.length < 200) return out;
      after = rows[rows.length - 1].seq;
    }
  }

  const client = {
    // This widget's own device row. Registered once per sign-in; the id is kept so it's the same device next time.
    async device() {
      const tag = await auth.signInTag();
      if (device && tag === deviceTag) return device;
      const register = (id) => rpc("pd_register_device", { p_device: id, p_kind: "widget", p_label: label });
      const saved = await auth.storage.get(DEVICE);
      try { device = await register(saved || crypto.randomUUID()); }
      catch (e) { if (!saved || e.code !== "device_mismatch") throw e; device = await register(crypto.randomUUID()); } // another account signed in here
      deviceTag = tag;
      await auth.storage.set(DEVICE, device.id);
      return device;
    },
    // The deployed my_parties(): [{id, name, personal, invite, rules, members}]. Mapped to the
    // party_id/name shape the rest of the widget already uses, extras kept.
    async parties() {
      const list = await rpc("my_parties");
      return (Array.isArray(list) ? list : []).map((p) => ({ party_id: p.id, name: p.name, personal: !!p.personal, members: p.members || [] }));
    },
    liveNights: () => rpc("pd_my_live_nights"),
    // Tonight's party rooms, straight from public.live like the app's own liveLook(): row security
    // only returns rooms for parties this account is in, and only party rooms store their code.
    async partyLive() {
      const rows = await select("live", "party_id,code,playing,updated_at");
      const out = [];
      for (const r of Array.isArray(rows) ? rows : []) {
        if (!r.playing || !LIVE_CODE.test(r.code || "")) continue;
        out.push({
          id: null, source: "party", code: r.code, room: await roomFor(r.code), night_id: null,
          party_id: r.party_id, party_name: null, started_at: null, ended_at: null,
          last_active_at: r.updated_at, head_seq: 0, my_player_id: null, my_name_key: null,
        });
      }
      return out;
    },

    // Reads one live night. null if its room is empty or expired.
    // allEvents also returns the full event list, which the writer needs.
    async open(link, { allEvents = false } = {}) {
      if (!LIVE_CODE.test(link.code)) throw new PourError("bad_code", "Not a database live code");
      const body = liveBody(await rpc("live_get", { p_room: await roomFor(link.code), p_rev: 0, p_xrev: 0 }));
      if (!body) return null;
      const key = await keyFor(link.code);
      const obj = await unseal(body, key), base = isNight(obj?.night) ? obj.night : obj;
      if (!isNight(base)) throw new PourError("night_shape", "The live night isn't in a shape this widget knows");
      const same = base.id === link.night_id, folded = base.evSeq || 0;
      const list = link.id && same && (allEvents || link.head_seq > folded) ? await events(link.id, key, allEvents ? 0 : folded) : [];
      return { link, key, linked: same, events: list, ...foldEvents(base, list) };
    },

    // Finds tonight's night and reads its scoreboard. Throws "offline" if the server can't be reached:
    // keep showing the last board and its checkedAt.
    async tonight() {
      // Party nights announce themselves in public.live, so they are found even before the widget
      // migration is applied; the pd_* path adds personal nights and the event log. Either side
      // failing (migration not applied yet) must not hide the other. Offline/signed-out still throw.
      const soft = async (fn, fallback) => {
        try { return await fn(); }
        catch (e) { if (e.code === "offline" || e.code === "signed_out") throw e; return fallback; }
      };
      await soft(() => client.device(), null);
      const [pdLinks, partyLinks] = await Promise.all([
        soft(() => client.liveNights(), []),
        soft(() => client.partyLive(), []),
      ]);
      // One room, one candidate: merge a party room with its pd link when both exist, keeping the
      // link's id/events/player claim and whichever side saw activity last.
      const byRoom = new Map();
      for (const l of [...partyLinks, ...pdLinks]) {
        const prev = byRoom.get(l.room);
        if (!prev) { byRoom.set(l.room, l); continue; }
        const fresh = Date.parse(l.last_active_at) > Date.parse(prev.last_active_at) ? l : prev;
        const linked = l.id ? l : prev;
        byRoom.set(l.room, { ...fresh, ...linked, last_active_at: fresh.last_active_at, party_name: linked.party_name || fresh.party_name });
      }
      const links = [...byRoom.values()];
      if (links.some((l) => l.party_id && !l.party_name)) {
        const names = new Map((await soft(() => client.parties(), [])).map((p) => [p.party_id, p.name]));
        for (const l of links) if (l.party_id && !l.party_name) l.party_name = names.get(l.party_id) || null;
      }
      let lineup = null, problem = null;
      for (const c of tonightCandidates(links, { now: now() }).slice(0, 5)) {
        let got;
        try {
          got = await client.open(c);
          // the room moved on to a newer night that has its own link: read it through that one
          const better = got && !got.linked && links.find((l) => l.room === c.room && l.night_id === got.night.id);
          if (better) got = await client.open(better);
        } catch (e) {
          if (e.code === "offline" || e.code === "signed_out") throw e;
          problem = problem || e; continue;
        }
        if (!got || got.night.ended || got.night.sample) continue;
        const l = got.link;
        const found = {
          state: got.night.started ? "live" : "lineup", linkId: l.id, party: l.party_id ? { id: l.party_id, name: l.party_name || "" } : null, checkedAt: now(),
          board: scoreboard(got.night, { myPlayerId: got.linked ? l.my_player_id : null, myNameKey: l.my_name_key }),
        };
        if (found.state === "live") return found;
        lineup = lineup || found;
      }
      if (lineup) return lineup;
      if (problem) throw problem;
      return { state: "none", board: null, checkedAt: now() };
    },
  };
  return client;
}
