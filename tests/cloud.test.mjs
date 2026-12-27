// Online backup: several phones and one account, against a stand-in for Supabase that follows the same rules as
// supabase/migrations (those are checked on a real database by supabase/tests/run.sh).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { serve, launch, open, saved, night, state, game, until } from "./helpers.mjs";

const SB = "http://localhost:9"; // nothing listens there: every request is answered by fakeDb()
let web, browser;
before(async () => { [web, browser] = await Promise.all([serve(), launch()]); });
after(async () => { await browser?.close(); web?.close(); });

const b64 = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
const session = (id) => { const exp = Math.floor(Date.now() / 1000) + 36000; return { access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: id, exp, role: "authenticated" })}.c2ln`, token_type: "bearer", expires_in: 36000, expires_at: exp, refresh_token: "r-" + id, user: { id, email: `${id}@example.test`, aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01" } }; };
const PERSONAL = (uid) => "own-" + uid;
function fakeDb() {
  const db = { rows: new Map(), parties: new Map(), settings: new Map(), noSettings: false, down: false, refuse: null, writes: 0, log: [] }; let made = 0;
  const key = (p, id) => p + "/" + id, now = () => new Date().toISOString(), has = (p, uid) => !!db.parties.get(p)?.members.some((m) => m.uid === uid);
  db.night = (id, party = PERSONAL("ann")) => db.rows.get(key(party, id));
  db.party = (name) => [...db.parties.values()].find((p) => p.name === name);
  db.addParty = (name, uids, over = {}) => { const p = { id: "party-" + ++made, name, personal: false, invite: "CODE" + made + "AB", rules: null, members: uids.map((uid, i) => ({ uid, name: uid, names: [], owner: !i })), ...over }; db.parties.set(p.id, p); return p; };
  db.put = (party, n) => db.rows.set(key(party, n.id), { party_id: party, id: n.id, rev: 1, data: n, deleted_at: null });
  const rpc = (uid, fn, a) => { // returns [body, error code]
    const need = (p) => { if (!has(p, uid)) throw { code: "42501", message: "not in this party" }; }, row = db.rows.get(key(a.p_party, a.p_id));
    if (fn === "peek_party") { const p = [...db.parties.values()].find((x) => x.invite === a.p_code); return p ? { name: p.name, members: p.members.length, mine: has(p.id, uid) } : null; }
    if (!uid) throw { code: "42501", message: "sign in first" };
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
    if (url.pathname.includes("/rpc/")) { const fn = url.pathname.split("/").pop(); db.log.push(fn); try { return json(rpc(uid, fn, req.postDataJSON() || {})); } catch (e) { if (!e.code) throw e; return json(e, 400); } }
    if (url.pathname.endsWith("/settings")) return db.noSettings ? json({ code: "PGRST205", message: "no such table" }, 404) : json(db.settings.has(uid) ? [db.settings.get(uid)] : []);
    let rows = [...db.rows.values()].filter((r) => has(r.party_id, uid));
    if (q.get("deleted_at") === "is.null") rows = rows.filter((r) => !r.deleted_at);
    if (q.get("deleted_at") === "not.is.null") rows = rows.filter((r) => r.deleted_at);
    if (q.get("id")) { const ids = q.get("id").replace(/^in\.\(|\)$/g, "").split(",").map((x) => x.replace(/"/g, "")); rows = rows.filter((r) => ids.includes(r.id)); }
    rows.sort((a, b) => (key(a.party_id, a.id) < key(b.party_id, b.id) ? -1 : 1));
    return json(rows.slice(+q.get("offset") || 0, (+q.get("offset") || 0) + (+q.get("limit") || 1000)).map((r) => Object.fromEntries(q.get("select").split(",").map((c) => [c, r[c]]))));
  };
  return db;
}
const past = (id, rounds = 1, over = {}) => night({ id, started: 1.7e12 + rounds, created: 1.7e12, ended: 1.7e12 + 9e6, rounds: Array.from({ length: rounds }, (_, i) => game(`${id}r${i}`, `ag${i}`, "Halo 3 Ann", "a", [{ pid: "b", amt: 1 }])), ...over });
// a phone with these past nights; uid = already signed in as that person, null = signed out
const phone = (db, archive = [], uid = "ann", over = {}, local = {}) => open(browser, web.url, state(night({ id: "tonight" + Math.random().toString(36).slice(2, 8), started: null, sample: true }), { tab: "history", archive, ...over }), {
  local: { ...(uid ? { "pd.auth": JSON.stringify(session(uid)) } : {}), ...local },
  setup: async (c) => { await c.route("**/api/config", (r) => r.fulfill({ json: { url: SB, key: "sb_publishable_x" } })); await c.route(SB + "/**", db.route); },
});
const ids = async (p) => (await saved(p)).archive.map((x) => x.id).sort().join();
const synced = (p) => until(async () => /saved online/.test(await p.innerText("#cloudBox")), "the backup to finish");
const check = async (p) => { await p.click("#cloudNow"); await p.waitForTimeout(100); await synced(p); };
const del = async (p, id) => { const s = `[data-del="${id}"]`; await p.evaluate((x) => { document.querySelector(x).click(); document.querySelector(x).click(); }, s); };

test("without a database the page works as before, with nothing about it shown", async () => {
  const p = await open(browser, web.url, state(night(), { tab: "history", archive: [past("n1")] }));
  await p.waitForTimeout(300); assert.equal(await p.isVisible("#cloudBox"), false); assert.deepEqual(p.errors, []); await p.context().close();
});
test("signing in with Google saves this phone's past nights", async () => {
  const db = fakeDb(), p = await phone(db, [past("n1"), past("n2", 2)], null);
  await p.click("#cloudIn"); await until(() => db.night("n2") && db.night("n1"), "both nights online"); await synced(p);
  assert.match(await p.innerText("#cloudBox"), /ann@example\.test[\s\S]*2 past nights saved online/);
  assert.equal(new URL(p.url()).search, ""); assert.deepEqual(p.errors, []);
  const writes = db.writes; await check(p); assert.equal(db.writes, writes, "nothing is sent twice"); await p.context().close();
});
test("a sign-in that doesn't finish says so", async () => {
  const p = await phone(fakeDb(), [past("n1")], null); await p.goto(web.url + "?code=bad");
  await until(async () => /didn't finish/.test(await p.innerText("#toast")), "the message"); assert.equal(new URL(p.url()).search, ""); await p.context().close();
});
test("phones that are never on together end up with the same nights", async () => {
  const db = fakeDb(), a = await phone(db, [past("n1"), past("both", 3)]); await synced(a); await a.context().close();
  const b = await phone(db, [past("n2"), past("both", 1)]); await synced(b); assert.equal(await ids(b), "both,n1,n2");
  assert.equal((await saved(b)).archive.find((x) => x.id === "both").rounds.length, 3, "the copy with more rounds wins");
  assert.ok(db.night("n2")); await b.context().close();
});
test("ending a night sends it by itself", async () => {
  const db = fakeDb(), p = await phone(db, [], "ann", { night: night({ id: "live", rounds: past("x").rounds }) }); await synced(p); assert.equal(db.night("live"), undefined);
  await p.click("#endKeep"); await p.click("#endKeep"); await until(() => db.night("live"), "the ended night online"); await p.context().close();
});
test("a delete spreads, and can be undone from any phone", async () => {
  const db = fakeDb(), a = await phone(db, [past("n1"), past("n2")]); await synced(a);
  const b = await phone(db); await synced(b); assert.equal(await ids(b), "n1,n2");
  await del(a, "n1"); await until(() => db.night("n1").deleted_at, "the delete to be sent");
  await check(b); assert.equal(await ids(b), "n2");
  await b.click("#cloudBin"); await b.click('[data-cloudback="n1"]'); await until(() => !db.night("n1").deleted_at, "the night to come back online");
  await synced(a); await check(a); await until(async () => (await ids(a)) === "n1,n2", "the night back on the first phone");
  await check(a); await check(b); assert.equal(await ids(b), "n1,n2"); assert.equal(db.night("n1").deleted_at, null);
  assert.deepEqual([...a.errors, ...b.errors], []); await a.context().close(); await b.context().close();
});
test("a phone whose storage was cleared gets its nights back, and never deletes them", async () => {
  const db = fakeDb(), a = await phone(db, [past("n1")]); await synced(a);
  await a.evaluate(() => { const s = JSON.parse(localStorage.getItem("pourDecisions.v1")); s.archive = []; localStorage.setItem("pourDecisions.v1", JSON.stringify(s)); });
  await a.reload(); await until(async () => (await ids(a)) === "n1", "the night to come back"); assert.equal(db.night("n1").deleted_at, null); await a.context().close();
});
test("no connection: nights stay put and go up later", async () => {
  const db = fakeDb(); db.down = true; const p = await phone(db, [past("n1")]);
  await until(async () => /Can't reach/.test(await p.innerText("#cloudBox")), "the offline message", 20000); assert.equal(await ids(p), "n1");
  db.down = false; await p.click("#cloudNow"); await until(() => db.night("n1"), "the night online"); await p.context().close();
});
test("signed in but the library can't load: not shown as signed out", async () => {
  const db = fakeDb(), p = await phone(db, [past("n1")]); await synced(p);
  await p.context().route("**/vendor/**", (r) => r.abort()); await p.reload();
  await until(async () => /You're signed in/.test(await p.innerText("#cloudBox")), "the signed-in message"); assert.equal(await p.$("#cloudIn"), null); await p.context().close();
});
test("one night the database refuses doesn't hold up the others", async () => {
  const db = fakeDb(); db.refuse = "n1"; const p = await phone(db, [past("n1"), past("n2"), past("n3")]);
  await until(async () => /1 night couldn't be saved/.test(await p.innerText("#cloudBox")), "the warning"); assert.ok(db.night("n2") && db.night("n3")); await p.context().close();
});
test("a cut-off emoji in a name still saves", async () => {
  const db = fakeDb(), n = past("n1"); n.players[0].name = "Ann\ud83d\0 🍺"; const p = await phone(db, [n]);
  await synced(p); assert.equal(db.night("n1").data.players[0].name, "Ann 🍺"); await p.context().close();
});
test("a different account is asked about first", async () => {
  const db = fakeDb(), p = await phone(db, [past("n1")], "bo", {}, { "pd.cloud": JSON.stringify({ uid: "ann", nights: {} }) });
  await p.waitForSelector("#cloudAdd"); await p.waitForTimeout(300); assert.equal(db.rows.size, 0);
  await p.click("#cloudAdd"); await until(() => db.night("n1", PERSONAL("bo")), "the night in the new account"); await p.context().close();
});
test("a hostile night from the database can't run code", async () => {
  const db = fakeDb(), bad = past("n1"); bad.players[0].emoji = "<img src=x onerror=window.pwned=1>"; bad.players[1].name = "<img src=x onerror=window.pwned=1>"; bad.rounds[0].id = '"><img src=x onerror=window.pwned=1>';
  const p0 = db.addParty("<img src=x onerror=window.pwned=1>", ["ann"], { rules: [{ id: '"><img src=x onerror=window.pwned=1>', text: "x", amt: 1 }] }); p0.members[0].names = ["<img src=x onerror=window.pwned=1>"]; db.put(p0.id, bad);
  const p = await phone(db); await synced(p); assert.equal(await ids(p), "n1"); await p.click("#histList summary"); await p.click("[data-nightparty]"); await p.waitForTimeout(100); await p.click("#closeSheet"); await p.click(`[data-party="${p0.id}"]`); await p.waitForTimeout(200);
  assert.equal(await p.evaluate(() => window.pwned), undefined); await p.context().close();
});

// ---------- Parties ----------
const crew = (...names) => names.map((name, i) => ({ id: "abcdef"[i], name, games: [{ id: `ag${i}`, title: "Halo 3" }] }));
const settle = async (p, ok, what) => { await until(async () => { await p.waitForTimeout(150); return !(await p.evaluate(() => document.querySelector("#cloudNow")?.disabled)) && ok(); }, what); };

test("making a party suggests the right nights and shares only those", async () => {
  const db = fakeDb(), a = await phone(db, [past("f1", 1, { players: crew("Ann", "Bo", "Cy") }), past("f2", 2, { players: crew("Ann", "Bo") }), past("fam", 1, { players: crew("Ann", "Mum", "Dad") })]);
  await synced(a); await a.click('[data-party="new"]'); assert.equal(await a.inputValue("#pmMe"), "ann"); await a.fill("#pmName", "Friday crew"); await a.click("#pmCreate");
  await a.waitForSelector(".sort-list"); await a.click('[data-sortwho="bo"]'); // her own name is ticked already
  assert.match(await a.innerText("#pmSort"), /Add 2 nights/); assert.equal(await a.isChecked('[data-sortnight="fam"]'), false);
  await a.click("#pmSort"); const id = db.party("Friday crew").id; await until(() => db.night("f1", id) && db.night("f2", id), "the nights in the party");
  assert.ok(db.night("f1").deleted_at, "no longer in the personal list"); assert.equal(db.night("fam", id), undefined); assert.equal(db.night("fam").deleted_at, null);
  await a.click("#closeSheet"); await settle(a, async () => (await ids(a)) === "f1,f2,fam", "nothing lost"); assert.deepEqual(a.errors, []); await a.context().close();
});
test("an invite link joins the party; shared nights are combined, others stay private", async () => {
  const db = fakeDb(), pt = db.addParty("Friday crew", ["ann"]); db.put(pt.id, past("same", 3, { party: pt.id })); db.put(pt.id, past("annonly", 1, { party: pt.id }));
  const b = await phone(db, [past("same", 1), past("bosecret", 1, { players: crew("Bo", "Zed") })], "bo"); await synced(b);
  await b.goto(web.url + "#party=" + pt.invite); await b.reload(); await b.waitForSelector("#pmJoin"); assert.match(await b.innerText("#sheetBody"), /Friday crew[\s\S]*1 member/); assert.equal(pt.members.length, 1, "opening the link doesn't join by itself");
  await b.fill("#pmMe", "Bo"); await b.click("#pmJoin"); await until(async () => (await ids(b)) === "annonly,bosecret,same", "the party's nights");
  await settle(b, () => db.night("same", PERSONAL("bo"))?.deleted_at, "the double to go"); const s = await saved(b), same = s.archive.find((x) => x.id === "same");
  assert.equal(same.rounds.length, 3); assert.equal(same.party, pt.id); assert.equal(db.night("bosecret", pt.id), undefined); assert.equal(db.night("same", pt.id).deleted_at, null);
  assert.deepEqual(b.errors, []); await b.context().close();
});
test("an invite opened while signed out still works after signing in, and can be declined", async () => {
  const db = fakeDb(), pt = db.addParty("Friday crew", ["bo"]), p = await phone(db, [], null);
  await p.goto(web.url + "#party=" + pt.invite); await p.reload(); await p.waitForSelector("#sheet .cloud-in"); await p.click("#sheet .cloud-in"); await p.waitForSelector("#pmJoin");
  await p.click("#pmNo"); await p.reload(); await synced(p); await p.waitForTimeout(400); assert.equal(await p.isVisible("#sheet"), false); assert.equal(pt.members.length, 1); await p.context().close();
});
test("stats and trophies stay inside each party", async () => {
  const db = fakeDb(), f = db.addParty("Friday crew", ["ann"]), g = db.addParty("Family", ["ann"]);
  db.put(f.id, past("f1", 2, { players: crew("Ann", "Bo"), party: f.id })); db.put(g.id, past("g1", 1, { players: crew("Ann", "Mum"), party: g.id }));
  const p = await phone(db); await until(async () => (await ids(p)) === "f1,g1", "both parties' nights"); await synced(p); const who = () => p.innerText("#view-history .table-wrap");
  assert.match(await who(), /Bo[\s\S]*Mum|Mum[\s\S]*Bo/); await p.selectOption("#view-history .partyView", g.id); assert.match(await who(), /Mum/); assert.doesNotMatch(await who(), /Bo/);
  await p.evaluate(() => document.querySelector('[data-tab="stats"]').click()); const t = await p.innerText("#view-stats"); assert.match(t, /Mum/); assert.doesNotMatch(t, /\bBo\b/); assert.deepEqual(p.errors, []); await p.context().close();
});
test("claiming two names adds their stats together, and a taken name can't be claimed", async () => {
  const db = fakeDb(), f = db.addParty("Friday crew", ["ann", "bo"]); f.members[1].names = ["Bo"];
  db.put(f.id, past("f1", 2, { players: crew("Mike", "Bo"), party: f.id })); db.put(f.id, past("f2", 1, { players: crew("Michael", "Bo"), party: f.id }));
  const p = await phone(db); await until(async () => (await ids(p)) === "f1,f2", "the nights"); await synced(p); await p.click(`#cloudBox [data-party="${f.id}"]`);
  assert.equal(await p.isDisabled('[data-claim="Bo"]'), true); await p.click('[data-claim="Mike"]'); await until(() => f.members[0].names.length === 1, "one name"); await p.waitForSelector('[data-claim="Michael"]:not([disabled])'); await p.click('[data-claim="Michael"]'); await until(() => f.members[0].names.length === 2, "two names");
  await p.click("#closeSheet"); const t = await p.innerText("#view-history .table-wrap"); assert.match(t, /Mike\s+2\s+3/); assert.doesNotMatch(t, /Michael/);
  assert.equal((await saved(p)).archive.find((x) => x.id === "f2").players[0].name, "Michael", "the night itself is unchanged"); await p.context().close();
});
test("a night in a party is saved there, and each party keeps its own rules", async () => {
  const db = fakeDb(), f = db.addParty("Friday crew", ["ann", "bo"], { rules: [{ id: "r1", text: "Phones down", amt: 1 }] }); db.put(f.id, past("f1", 1, { players: crew("Ann", "Bo", "Cy"), party: f.id }));
  const mine = [{ id: "m1", text: "My own rule", amt: 0.5 }], a = await phone(db, [], "ann", { houseRules: mine, tab: "setup" });
  await a.waitForSelector("#nightParty"); await until(async () => (await ids(a)) === "f1", "the party's night"); await a.selectOption("#nightParty", f.id);
  let s = await saved(a); assert.deepEqual(s.night.players.map((x) => x.name), ["Ann", "Bo", "Cy"]); assert.equal(s.houseRules[0].text, "Phones down");
  await a.evaluate(() => { const s = JSON.parse(localStorage.getItem("pourDecisions.v1")); s.night.started = Date.now(); s.night.id = "live"; s.houseRules[0].amt = 0.25; localStorage.setItem("pourDecisions.v1", JSON.stringify(s)); }); await a.reload();
  await until(() => f.rules[0].amt === 0.25, "the changed rule to be shared");
  await a.evaluate(() => document.querySelector('[data-tab="history"]').click()); await a.click("#endNew"); await a.click("#endNew"); await until(() => db.night("live", f.id), "the night in the party");
  s = await saved(a); assert.equal(s.archive.find((x) => x.id === "live").party, f.id); assert.equal(s.night.party, undefined); assert.equal(s.houseRules[0].text, "My own rule"); assert.equal(f.rules[0].text, "Phones down");
  const b = await phone(db, [], "bo"); await until(async () => (await ids(b)) === "f1,live", "the night on the friend's phone"); assert.deepEqual([...a.errors, ...b.errors], []); await a.context().close(); await b.context().close();
});
test("moving a night out of a party takes it off the others' phones only", async () => {
  const db = fakeDb(), f = db.addParty("Friday crew", ["ann", "bo"]); db.put(f.id, past("f1", 1, { party: f.id }));
  const a = await phone(db), a2 = await phone(db), b = await phone(db, [], "bo"); for (const p of [a, a2, b]) await until(async () => (await ids(p)) === "f1", "the night everywhere"); await synced(a);
  await a.click("#histList summary"); await a.click('[data-nightparty="f1"]'); await a.click('[data-movenight=""]'); await until(() => db.night("f1") && !db.night("f1").deleted_at, "the personal copy");
  await b.click("#cloudNow"); await until(async () => (await ids(b)) === "", "it to leave the friend's phone"); await a2.click("#cloudNow"); await settle(a2, async () => (await saved(a2)).archive[0]?.party === undefined, "it moved on her other phone");
  await settle(a, async () => (await ids(a)) === "f1", "still on hers"); assert.equal(await ids(a2), "f1"); for (const p of [a, a2, b]) await p.context().close();
});
test("live sync only passes on tonight's party's nights", async () => {
  const db = fakeDb(), f = db.addParty("Friday crew", ["ann"]), g = db.addParty("Family", ["ann"]); db.put(f.id, past("f1", 1, { party: f.id })); db.put(g.id, past("g1", 1, { party: g.id }));
  const p = await phone(db, [past("own")], "ann", { night: night({ id: "live", party: f.id }) }, { "pd.syncRelay": "ws://x", "pd.mqttSrc": "/none.js" }); await until(async () => (await ids(p)) === "f1,g1,own", "all nights"); await synced(p);
  // a stand-in relay that keeps what's sent; the code's key opens it
  await p.evaluate(() => { window.sent = []; const on = {}; window.mqtt = { connect: () => { const c = { connected: true, on: (k, f) => { on[k] = f; if (k === "connect") setTimeout(f, 0); return c; }, subscribe() {}, publish: (t, m) => window.sent.push([t, Array.from(typeof m === "string" ? [] : m)]), end() {} }; return c; } }; });
  await p.click("#syncBtn"); await p.click("#syncStartBtn"); await p.waitForSelector(".sync-code"); await until(() => p.evaluate(() => window.sent.some(([t]) => t.endsWith("/history"))), "the history message");
  const got = await p.evaluate(async () => {
    const code = JSON.parse(localStorage.getItem("pourDecisions.v1")).sync.code, b = new Uint8Array(window.sent.filter(([t]) => t.endsWith("/history")).pop()[1]);
    const key = await crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", new TextEncoder().encode("pour-decisions key " + code)), "AES-GCM", false, ["decrypt"]);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.slice(0, 12) }, key, b.slice(12)));
    return JSON.parse(await new Response(new Blob([plain.slice(1)]).stream().pipeThrough(new DecompressionStream("gzip"))).text()).nights.map((x) => x.id);
  });
  assert.deepEqual(got, ["f1"]); await p.context().close();
});
test("leaving a party keeps the nights you have", async () => {
  const db = fakeDb(), f = db.addParty("Friday crew", ["ann", "bo"]); db.put(f.id, past("f1", 1, { party: f.id }));
  const p = await phone(db); await until(async () => (await ids(p)) === "f1", "the night"); await synced(p); await p.click(`#cloudBox [data-party="${f.id}"]`); await p.click("#pmLeave"); await p.click("#pmLeave");
  await until(() => db.night("f1"), "a copy of her own"); assert.equal(f.members.length, 1); assert.equal(db.night("f1", f.id).deleted_at, null, "still in the party for the others"); assert.equal(await ids(p), "f1"); await p.context().close();
});

// ---------- Settings ----------
const look = async (p) => { const { archive, night: n, ...s } = await saved(p); return s; };
const THEME = { id: "c_mine", label: "Mine", base: "xbox", accent: "#123456" };
test("settings come along to a new phone, and a new phone never resets them", async () => {
  const db = fakeDb(), a = await phone(db, [], "ann", { skin: "c_mine", customThemes: [THEME], defaultShots: 2, voice: true, subGames: { uno: ["Speed"] }, themeMusic: { "*": { kind: "youtube", url: "https://youtu.be/abcdefghijk" } }, tags: { "n64|goldeneye007": { t: "GoldenEye 007", c: "n64", fav: true } }, houseRules: [{ id: "h", text: "No phones", amt: 0.5 }] });
  await synced(a); await a.context().close();
  const b = await open(browser, web.url, null, { local: { "pd.auth": JSON.stringify(session("ann")) }, setup: async (c) => { await c.route("**/api/config", (r) => r.fulfill({ json: { url: SB, key: "sb_publishable_x" } })); await c.route(SB + "/**", db.route); } }); // nothing saved here at all
  await until(async () => (await saved(b))?.defaultShots === 2, "the settings"); const s = await look(b);
  assert.equal(s.skin, "c_mine"); assert.equal(await b.getAttribute("html", "data-skin"), "c_mine"); assert.equal(s.customThemes[0].accent, "#123456"); assert.equal(s.voice, true); assert.deepEqual(s.subGames, { uno: ["Speed"] }); assert.equal(s.themeMusic["*"][0].id, "abcdefghijk"); assert.ok(s.tags["n64|goldeneye007"].fav); assert.equal(s.houseRules[0].text, "No phones");
  assert.equal(db.settings.get("ann").data.defaultShots, 2); assert.deepEqual(b.errors, []);
  await b.waitForTimeout(3500); const rev = db.settings.get("ann").rev; await b.reload(); await b.waitForTimeout(1500); assert.equal(db.settings.get("ann").rev, rev, "nothing is sent when nothing changed"); await b.context().close();
});
test("settings changed on two phones are combined; theme and sound stay per phone", async () => {
  const db = fakeDb(), a = await phone(db, [], "ann", { tags: {} }), b = await phone(db); await synced(a); await synced(b); await check(a); await check(b);
  await a.click('[data-defamt="3"]'); await a.click("#confettiBtn"); await b.evaluate(() => { document.querySelector('[data-set="waterEvery"][data-val="5"]').click(); const s = document.querySelector("#skinSelect"); s.value = "halo"; s.dispatchEvent(new Event("change", { bubbles: true })); });
  await until(() => { const d = db.settings.get("ann").data; return d.defaultShots === 3 && d.waterEvery === 5 && d.skin === "halo"; }, "both changes online");
  await a.waitForTimeout(500); await check(a); await check(b); await settle(b, async () => (await look(b)).defaultShots === 3, "the change on the other phone"); const x = await look(a), y = await look(b);
  for (const s of [x, y]) { assert.equal(s.defaultShots, 3); assert.equal(s.waterEvery, 5); assert.equal(s.confetti, true); }
  assert.equal(x.skin, "xbox"); assert.equal(y.skin, "halo"); await a.context().close(); await b.context().close();
});
test("a deleted theme stays deleted, and nights still sync when the settings table is missing", async () => {
  const db = fakeDb(), a = await phone(db, [past("n1")], "ann", { customThemes: [THEME, { ...THEME, id: "c_two", label: "Two" }] }), b = await phone(db); await synced(a); await check(b); await until(async () => (await look(b)).customThemes?.length === 2, "the themes");
  await a.evaluate(() => { const s = JSON.parse(localStorage.getItem("pourDecisions.v1")); s.customThemes = s.customThemes.slice(1); localStorage.setItem("pourDecisions.v1", JSON.stringify(s)); }); await a.reload(); await until(() => db.settings.get("ann").data.customThemes.length === 1, "the delete");
  await b.click("#cloudNow"); await until(async () => (await look(b)).customThemes.length === 1, "the delete on the other phone"); await a.context().close(); await b.context().close();
  const old = fakeDb(); old.noSettings = true; const c = await phone(old, [past("n1")]); await until(() => old.night("n1"), "the night"); await synced(c); assert.match(await c.innerText("#cloudBox"), /Settings aren't saved online yet/); await c.context().close();
});
test("odd or hostile settings from the database are dropped", async () => {
  const x = '"><img src=x onerror=window.pwned=1>', db = fakeDb();
  db.settings.set("ann", { rev: 1, data: { defaultShots: x, wildSlices: 1e9, winnerHalf: x, skin: x, tags: { ["n64|" + "goldeneye007"]: { t: x, c: "n64", fav: true }, [x]: { t: "a", c: x } }, customThemes: [{ id: x, label: x }, { id: "c_ok", label: x, accent: x }], subGames: { uno: [x], [x]: [x] }, themeMusic: { "*": [{ url: "javascript:window.pwned=1" }] }, houseRules: [{ id: x, text: x, amt: 1 }], libHidden: x, future: 7 } });
  const p = await phone(db); await synced(p); const s = await look(p); assert.equal(s.defaultShots, 1); assert.equal(s.wildSlices, 0); assert.equal(s.skin, "xbox"); assert.deepEqual(s.customThemes.map((t) => t.id), ["c_ok"]);
  for (const t of ["setup", "spin", "scores", "stats", "games", "history"]) { await p.evaluate((k) => document.querySelector(`#tab-${k}`).click(), t); await p.waitForTimeout(100); }
  assert.equal(await p.evaluate(() => window.pwned), undefined); assert.equal(db.settings.get("ann").data.future, 7, "a newer version's setting is kept"); assert.deepEqual(p.errors, []); await p.context().close();
});
test("sharing the app gives out the hosted address", async () => {
  const p = await phone(fakeDb()); await synced(p); await p.click("#shareAppBtn");
  assert.equal((await p.innerText(".share-url")).toLowerCase(), "pour-decisions-sepia.vercel.app/"); await p.context().close();
});
test("the server only hands out a public key", async () => {
  const { GET } = await import("../api/config.mjs"), jwt = (role) => `x.${b64({ role })}.y`, get = async (k) => { process.env.SUPABASE_URL = SB + "/"; process.env.SUPABASE_PUBLISHABLE_KEY = k; return (await GET()).json(); };
  assert.deepEqual(await get("sb_publishable_a"), { url: SB, key: "sb_publishable_a" }); assert.equal((await get(jwt("anon"))).url, SB);
  for (const k of ["sb_secret_a", jwt("service_role"), "junk", ""]) assert.equal((await get(k)).key, undefined, k);
});
