// Pour Decisions: the app's half, wired into index.html on the Vercel branch (bridgePublish/bridgePull/
// bridgeEnd/bridgePublishParties there). Party nights already announce themselves in public.live
// (migration 0003), so publish() here is what covers personal/non-party nights and creates the
// pd_live_links row the Part 2 event log hangs off. It also folds other devices' events into the night.
// It never calls live_get/live_save itself; the app keeps saving nights exactly as it does today.
//
// rpc: async (name, args) => data, throwing on error, on the app's signed-in session. With supabase-js:
//   async (n, a) => { const { data, error } = await sb.rpc(n, a); if (error) throw error; return data; }
import { LIVE_CODE, foldEvents, keyFor, unseal } from "./pour-night.mjs";

export function createAppBridge({ rpc, deviceId, label = "Phone", now = Date.now, everyMs = 10 * 60e3 }) {
  let last = null, registered = null, publishing = null; // last: {code, nightId, linkId, at}
  const register = () => (registered = registered || rpc("pd_register_device", { p_device: deviceId, p_kind: "app", p_label: label }).catch((e) => { registered = null; throw e; }));

  async function publishNow(night, code, party) {
    if (last && last.code === code && last.nightId === night.id && now() - last.at < everyMs) return last.linkId;
    await register();
    const linkId = await rpc("pd_publish_live", {
      p_code: code, p_night_id: night.id, p_party_id: party?.id ?? null, p_party_name: party?.name ?? null,
      p_started_at: night.started ? new Date(night.started).toISOString() : null,
    });
    const old = last; last = { code, nightId: night.id, linkId, at: now() };
    if (old && old.linkId !== linkId) await rpc("pd_end_live", { p_link: old.linkId });
    return linkId;
  }

  return {
    // Call after every save while live; it only talks to the server when the night changes or every 10 minutes.
    async publish(night, code, party = null) {
      if (!LIVE_CODE.test(code) || night.sample) return null;
      while (publishing) await publishing.catch(() => {});
      publishing = publishNow(night, code, party);
      try { return await publishing; } finally { publishing = null; }
    },
    publishParties: (list) => rpc("pd_publish_parties", { p_parties: list.map(({ id, name }) => ({ id, name })) }),
    async end(linkId = last?.linkId) { if (linkId) await rpc("pd_end_live", { p_link: linkId }); if (last?.linkId === linkId) last = null; },

    // Part 2. Returns {night, changed, blocked}. If changed, set S.night = night and save as usual. The night must not
    // have been edited while this ran, so compare it before and after, and pull again if it was.
    async pull(night, code, linkId) {
      const key = await keyFor(code), rows = [];
      let after = night.evSeq || 0;
      for (;;) {
        const page = await rpc("pd_events_since", { p_link: linkId, p_after: after });
        for (const r of page) { let event = null; try { event = await unseal(r.body, key); } catch { /* unreadable */ } rows.push({ seq: r.seq, event }); }
        if (page.length < 200) break;
        after = page[page.length - 1].seq;
      }
      return { ...foldEvents(night, rows), changed: rows.length > 0 };
    },
    devices: (linkId) => rpc("pd_night_devices", { p_link: linkId }),
    async allowWrite(linkId, device, hours = 18) { await register(); return rpc("pd_grant_write", { p_link: linkId, p_device: device, p_hours: hours }); },
    stopWrite: (linkId, device) => rpc("pd_revoke_write", { p_link: linkId, p_device: device }),
  };
}
