// A stand-in for Supabase that follows the same rules as supabase/migrations (those are checked on a real database by
// supabase/tests/run.sh): sign-in, tables, functions, and the realtime channels live sync uses.
export const SB = "http://localhost:9"; // nothing listens there: every request is answered by fakeDb()
export const b64 = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
export const session = (id) => { const exp = Math.floor(Date.now() / 1000) + 36000; return { access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: id, exp, role: "authenticated" })}.c2ln`, token_type: "bearer", expires_in: 36000, expires_at: exp, refresh_token: "r-" + id, user: { id, email: `${id}@example.test`, aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01" } }; };
export const PERSONAL = (uid) => "own-" + uid;
export function fakeDb() {
  const db = { rows: new Map(), parties: new Map(), settings: new Map(), noSettings: false, live: new Map(), noLive: false, noRealtime: false, down: false, refuse: null, writes: 0, log: [] }; let made = 0;
  const key = (p, id) => p + "/" + id, now = () => new Date().toISOString(), has = (p, uid) => !!db.parties.get(p)?.members.some((m) => m.uid === uid);
  db.night = (id, party = PERSONAL("ann")) => db.rows.get(key(party, id));
  db.party = (name) => [...db.parties.values()].find((p) => p.name === name);
  db.addParty = (name, uids, over = {}) => { const p = { id: "party-" + ++made, name, personal: false, invite: "CODE" + made + "AB", rules: null, members: uids.map((uid, i) => ({ uid, name: uid, names: [], owner: !i })), ...over }; db.parties.set(p.id, p); return p; };
  db.put = (party, n) => db.rows.set(key(party, n.id), { party_id: party, id: n.id, rev: 1, data: n, deleted_at: null });
  const rpc = (uid, fn, a) => { // returns [body, error code]
    const need = (p) => { if (!has(p, uid)) throw { code: "42501", message: "not in this party" }; }, row = db.rows.get(key(a.p_party, a.p_id));
    if (fn === "peek_party") { const p = [...db.parties.values()].find((x) => x.invite === a.p_code); return p ? { name: p.name, members: p.members.length, mine: has(p.id, uid) } : null; }
    if (fn.startsWith("live_") && db.noLive) throw { code: "PGRST202", message: "no such function" };
    if (fn === "live_get") { const l = db.live.get(a.p_room); return l ? { rev: l.rev, xrev: l.xrev, crew: !!l.party_id, party: l.party_id && has(l.party_id, uid) ? l.party_id : null, body: l.rev > a.p_rev ? l.body : null, hist: l.xrev > a.p_xrev ? l.history : null, music: l.xrev > a.p_xrev ? l.music : null } : null; }
    if (fn === "live_save") { const l = db.live.get(a.p_room); if (!l) return null; if (l.rev !== a.p_base) { db.refused = (db.refused || 0) + 1; return { ok: false, rev: l.rev, body: l.body }; } Object.assign(l, { rev: l.rev + 1, body: a.p_body, playing: a.p_playing }); return { ok: true, rev: l.rev }; }
    if (fn === "live_extra") { const l = db.live.get(a.p_room); if (!l) return null; l[a.p_kind] = a.p_body; return ++l.xrev; }
    if (!uid) throw { code: "42501", message: "sign in first" };
    if (fn === "live_open") {
      if (a.p_party) { if (!has(a.p_party, uid)) throw { code: "42501", message: "not in this party" }; for (const [k, l] of db.live) if (l.party_id === a.p_party) { if (l.playing) return { code: l.code, mine: false }; db.live.delete(k); } }
      db.live.set(a.p_room, { party_id: a.p_party, code: a.p_party ? a.p_code : null, body: a.p_body, playing: a.p_playing, rev: 1, xrev: 0, updated_at: now() }); return { code: a.p_code, mine: true };
    }
    if (fn === "my_parties") { if (!db.parties.has(PERSONAL(uid))) db.addParty("Just me", [uid], { id: PERSONAL(uid), personal: true, invite: null }); return [...db.parties.values()].filter((p) => has(p.id, uid)); }
    if (fn === "save_settings") { const row = db.settings.get(uid); if ((row?.rev || 0) !== a.p_base) return null; db.settings.set(uid, { rev: a.p_base + 1, data: a.p_data }); return a.p_base + 1; }
    if (fn === "create_party") { const p = db.addParty(a.p_name, [uid]); p.members[0].name = a.p_me; return p.id; }
    if (fn === "join_party") { const p = [...db.parties.values()].find((x) => x.invite === a.p_code); if (!p) return null; if (!has(p.id, uid)) p.members.push({ uid, name: a.p_me, names: [], owner: false }); return p.id; }
    if (fn === "move_night") {
      need(a.p_from); need(a.p_to); const from = db.rows.get(key(a.p_from, a.p_id)), to = db.rows.get(key(a.p_to, a.p_id));
      if (!from || from.deleted_at || from.rev !== a.p_base) return false;
      from.rev++; from.deleted_at = now(); const data = { ...from.data }; if (db.parties.get(a.p_to).personal) delete data.party; else data.party = a.p_to;
      if (!to || to.deleted_at) db.rows.set(key(a.p_to, a.p_id), { party_id: a.p_to, id: a.p_id, rev: (to?.rev || 0) + 1, data, deleted_at: null }); return true;
    }
    need(a.p_party); const p = db.parties.get(a.p_party);
    if (fn === "set_party_rules") return void (p.rules = a.p_rules);
    if (fn === "new_invite") { if (db.noInvite) throw { code: "PGRST202", message: "no such function" }; if (!p.members.find((m) => m.uid === uid).owner) throw { code: "42501", message: "owner only" }; return void (p.invite = "NEW" + ++made + "CODE"); }
    if (fn === "rename_party") return void (p.name = a.p_name);
    if (fn === "leave_party") return void (p.members = p.members.filter((m) => m.uid !== (a.p_user || uid)));
    if (fn === "set_my_names") { if (p.members.some((m) => m.uid !== uid && m.names.some((x) => a.p_names.some((y) => x.toLowerCase() === y.toLowerCase())))) throw { code: "23505", message: "taken" }; return void (p.members.find((m) => m.uid === uid).names = a.p_names); }
    if (db.refuse === a.p_id) throw { code: "23514", message: "refused" };
    if ((row?.rev || 0) !== a.p_base) return null;
    db.writes++;
    if (fn === "delete_night") { if (row.deleted_at) return null; Object.assign(row, { rev: row.rev + 1, deleted_at: now() }); }
    else db.rows.set(key(a.p_party, a.p_id), { party_id: a.p_party, id: a.p_id, rev: a.p_base + 1, data: a.p_data, deleted_at: null });
    return a.p_base + 1;
  };
  db.route = async (route) => {
    const req = route.request(), url = new URL(req.url()), q = url.searchParams;
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    const json = (body, status = 200) => route.fulfill({ status, headers: cors, contentType: "application/json", body: JSON.stringify(body ?? null) });
    if (db.down) return route.abort();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: cors });
    if (url.pathname === "/auth/v1/authorize") return route.fulfill({ status: 302, headers: { location: q.get("redirect_to") + "?code=good" } });
    if (url.pathname === "/auth/v1/token") return req.postDataJSON().auth_code === "good" && req.postDataJSON().code_verifier ? json(session("ann")) : json({ error: "bad" }, 400);
    if (url.pathname.startsWith("/auth/")) return json({});
    let uid = null; try { uid = JSON.parse(Buffer.from(req.headers().authorization.split(".")[1], "base64url")).sub; } catch { /* signed out */ }
    const luck = db.flaky && url.pathname.includes("/rpc/live_") ? Math.random() : 1; if (luck < db.flaky / 2) return route.abort(); // a bad connection: the request never arrives,
    if (luck < db.flaky) { try { rpc(uid, url.pathname.split("/").pop(), req.postDataJSON() || {}); } catch { /* refused */ } return route.abort(); } // or it does and the answer is lost
    if (url.pathname.includes("/rpc/")) { const fn = url.pathname.split("/").pop(); db.log.push(fn); try { return json(rpc(uid, fn, req.postDataJSON() || {})); } catch (e) { if (!e.code) throw e; return json(e, 400); } }
    if (url.pathname.endsWith("/settings")) return db.noSettings ? json({ code: "PGRST205", message: "no such table" }, 404) : json(db.settings.has(uid) ? [db.settings.get(uid)] : []);
    if (url.pathname.endsWith("/live")) return db.noLive ? json({ code: "PGRST205", message: "no such table" }, 404) : json([...db.live.values()].filter((l) => l.party_id && has(l.party_id, uid)).map(({ party_id, code, playing, updated_at }) => ({ party_id, code, playing, updated_at })));
    let rows = [...db.rows.values()].filter((r) => has(r.party_id, uid));
    if (q.get("deleted_at") === "is.null") rows = rows.filter((r) => !r.deleted_at);
    if (q.get("deleted_at") === "not.is.null") rows = rows.filter((r) => r.deleted_at);
    if (q.get("id")) { const ids = q.get("id").replace(/^in\.\(|\)$/g, "").split(",").map((x) => x.replace(/"/g, "")); rows = rows.filter((r) => ids.includes(r.id)); }
    rows.sort((a, b) => (key(a.party_id, a.id) < key(b.party_id, b.id) ? -1 : 1));
    return json(rows.slice(+q.get("offset") || 0, (+q.get("offset") || 0) + (+q.get("limit") || 1000)).map((r) => Object.fromEntries(q.get("select").split(",").map((c) => [c, r[c]]))));
  };
  // Realtime: channels that pass on "something changed" and who's here
  const socks = new Map(); // socket -> Map(topic -> presence key)
  const tell = (topic, event, payload, not) => socks.forEach((ts, ws) => { if (ws !== not && ts.has(topic)) ws.send(JSON.stringify([null, null, topic, event, payload])); });
  const who = (topic) => tell(topic, "presence_state", Object.fromEntries([...socks.values()].filter((ts) => ts.get(topic)?.on).map((ts) => [ts.get(topic).key, { metas: [{ phx_ref: ts.get(topic).key }] }])));
  db.socket = (ws) => {
    if (db.noRealtime || db.down) return ws.close();
    socks.set(ws, new Map());
    ws.onMessage((m) => {
      const ts = socks.get(ws); if (typeof m !== "string") return ts.forEach((_, topic) => tell(topic, "broadcast", { type: "broadcast", event: "x", payload: {} }, ws));
      const [jr, ref, topic, ev, body] = JSON.parse(m), ok = () => ws.send(JSON.stringify([jr, ref, topic, "phx_reply", { status: "ok", response: { postgres_changes: [] } }]));
      if (ev === "phx_join") { ts.set(topic, { key: body.config.presence.key }); ok(); }
      else if (ev === "presence") { ts.get(topic).on = true; ok(); who(topic); }
      else if (ev === "broadcast") tell(topic, "broadcast", body, ws);
      else { if (ev === "phx_leave") ts.delete(topic); ok(); who(topic); }
    });
    ws.onClose(() => { const ts = socks.get(ws) || new Map(); socks.delete(ws); ts.forEach((_, topic) => who(topic)); });
  };
  return db;
}
// for open()'s setup: this context's requests go to that database
export const withDb = (db) => async (c) => { await c.route("**/api/config", (r) => r.fulfill({ json: { url: SB, key: "sb_publishable_x" } })); await c.route(SB + "/**", db.route); await c.routeWebSocket(/localhost:9\//, db.socket); };
