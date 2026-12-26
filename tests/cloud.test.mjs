// Online backup: several phones and one account, against a stand-in for Supabase that follows the same rules as
// supabase/migrations (those are checked on a real database by supabase/tests/run.sh).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { serve, launch, open, saved, night, state, game, until } from "./helpers.mjs";

const SB = "https://db.example.test";
let web, browser;
before(async () => { [web, browser] = await Promise.all([serve(), launch()]); });
after(async () => { await browser?.close(); web?.close(); });

const b64 = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
const session = (id) => { const exp = Math.floor(Date.now() / 1000) + 36000; return { access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: id, exp, role: "authenticated" })}.c2ln`, token_type: "bearer", expires_in: 36000, expires_at: exp, refresh_token: "r-" + id, user: { id, email: `${id}@example.test`, aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01" } }; };
function fakeDb() {
  const db = { rows: new Map(), down: false, refuse: null, writes: 0 };
  const key = (c, id) => c + "/" + id, now = () => new Date().toISOString();
  db.night = (id, uid = "ann") => db.rows.get(key("crew-" + uid, id));
  db.route = async (route) => {
    const req = route.request(), url = new URL(req.url()), q = url.searchParams;
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    const json = (body, status = 200) => route.fulfill({ status, headers: cors, contentType: "application/json", body: JSON.stringify(body) });
    if (db.down) return route.abort();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: cors });
    if (url.pathname === "/auth/v1/authorize") return route.fulfill({ status: 302, headers: { location: q.get("redirect_to") + "?code=good" } });
    if (url.pathname === "/auth/v1/token") return req.postDataJSON().auth_code === "good" && req.postDataJSON().code_verifier ? json(session("ann")) : json({ error: "bad" }, 400);
    if (url.pathname.startsWith("/auth/")) return json({});
    const uid = JSON.parse(Buffer.from(req.headers().authorization.split(".")[1], "base64url")).sub, crew = "crew-" + uid;
    if (url.pathname.endsWith("/rpc/my_crew")) return json(crew);
    if (url.pathname.includes("/rpc/")) {
      const { p_crew, p_id, p_data, p_base } = req.postDataJSON(), k = key(p_crew, p_id), row = db.rows.get(k);
      if (p_crew !== crew) return json({ code: "42501", message: "not in this crew" }, 403);
      if (db.refuse === p_id) return json({ code: "23514", message: "refused" }, 400);
      if ((row?.rev || 0) !== p_base) return json(null);
      db.writes++;
      if (url.pathname.endsWith("delete_night")) Object.assign(row, { rev: row.rev + 1, deleted_at: now() });
      else db.rows.set(k, { crew_id: p_crew, id: p_id, rev: p_base + 1, data: p_data, deleted_at: null });
      return json(p_base + 1);
    }
    let rows = [...db.rows.values()].filter((r) => r.crew_id === crew);
    if (q.get("deleted_at") === "is.null") rows = rows.filter((r) => !r.deleted_at);
    if (q.get("deleted_at") === "not.is.null") rows = rows.filter((r) => r.deleted_at);
    if (q.get("id")) { const ids = q.get("id").replace(/^in\.\(|\)$/g, "").split(",").map((x) => x.replace(/"/g, "")); rows = rows.filter((r) => ids.includes(r.id)); }
    rows.sort((a, b) => (a.id < b.id ? -1 : 1));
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
  await p.click("#cloudAdd"); await until(() => db.night("n1", "bo"), "the night in the new account"); await p.context().close();
});
test("a hostile night from the database can't run code", async () => {
  const db = fakeDb(), bad = past("n1"); bad.players[0].emoji = "<img src=x onerror=window.pwned=1>"; bad.players[1].name = "<img src=x onerror=window.pwned=1>"; bad.rounds[0].id = '"><img src=x onerror=window.pwned=1>';
  db.rows.set("crew-ann/n1", { crew_id: "crew-ann", id: "n1", rev: 1, data: bad, deleted_at: null });
  const p = await phone(db); await synced(p); assert.equal(await ids(p), "n1"); await p.click("#histList summary"); await p.waitForTimeout(200);
  assert.equal(await p.evaluate(() => window.pwned), undefined); await p.context().close();
});
test("the server only hands out a public key", async () => {
  const { GET } = await import("../api/config.mjs"), jwt = (role) => `x.${b64({ role })}.y`, get = async (k) => { process.env.SUPABASE_URL = SB + "/"; process.env.SUPABASE_PUBLISHABLE_KEY = k; return (await GET()).json(); };
  assert.deepEqual(await get("sb_publishable_a"), { url: SB, key: "sb_publishable_a" }); assert.equal((await get(jwt("anon"))).url, SB);
  for (const k of ["sb_secret_a", jwt("service_role"), "junk", ""]) assert.equal((await get(k)).key, undefined, k);
});
