// Online backup: several phones and one account, against a stand-in for Supabase that follows the same rules as
// supabase/migrations (those are checked on a real database by supabase/tests/run.sh).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { serve, launch, open, saved, night, state, game, until } from "./helpers.mjs";
import { SB, b64, PERSONAL, session, fakeDb, withDb } from "./fakedb.mjs";

let web, browser;
before(async () => { [web, browser] = await Promise.all([serve(), launch()]); });
after(async () => { await browser?.close(); web?.close(); });

const past = (id, rounds = 1, over = {}) => night({ id, started: 1.7e12 + rounds, created: 1.7e12, ended: 1.7e12 + 9e6, rounds: Array.from({ length: rounds }, (_, i) => game(`${id}r${i}`, `ag${i}`, "Halo 3 Ann", "a", [{ pid: "b", amt: 1 }])), ...over });
// a phone with these past nights; uid = already signed in as that person, null = signed out
const phone = (db, archive = [], uid = "ann", over = {}, local = {}) => open(browser, web.url, state(night({ id: "tonight" + Math.random().toString(36).slice(2, 8), started: null, sample: true }), { tab: "history", archive, ...over }), {
  local: { ...(uid ? { "pd.auth": JSON.stringify(session(uid)) } : {}), ...local },
  setup: withDb(db),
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
test("the owner can make a new invite link, which cancels the old one and keeps the members", async () => {
  const db = fakeDb(), pt = db.addParty("Friday crew", ["ann", "bo"]), old = pt.invite, a = await phone(db), b = await phone(db, [], "bo");
  await synced(a); await synced(b); await b.click(`#cloudBox [data-party="${pt.id}"]`); await b.waitForSelector("#pmShare"); assert.equal(await b.locator("#pmNewLink").count(), 0, "only the owner");
  await a.click(`#cloudBox [data-party="${pt.id}"]`); await a.click("#pmNewLink"); await a.waitForTimeout(200); assert.equal(pt.invite, old, "one tap only asks");
  await a.click("#pmNewLink"); await until(() => pt.invite !== old, "a new link"); assert.equal(pt.members.length, 2);
  await a.waitForFunction(() => document.querySelector("#pmNewLink")?.textContent === "New invite link");
  await a.evaluate(() => { navigator.share = async (x) => { window.shared = x.url; }; }); await a.click("#pmShare"); assert.match(await a.evaluate(() => window.shared), new RegExp("#party=" + pt.invite + "$"), "sending uses the new one");
  assert.equal(await a.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0); if (process.env.PD_SHOTS) await a.screenshot({ path: process.env.PD_SHOTS + "/inv.png" });
  const c = await phone(db, [], "cy"); await synced(c); await c.evaluate((k) => localStorage.setItem("pd.partyJoin", k), old); await c.reload(); await until(async () => /doesn't work anymore/.test(await c.innerText("body")), "the old link to be refused"); assert.equal(pt.members.length, 2);
  db.noInvite = true; const now = pt.invite; await a.click("#pmNewLink"); await a.click("#pmNewLink"); await until(async () => /latest update/.test(await a.innerText("body")), "a plain message without 0005"); assert.equal(pt.invite, now);
  for (const p of [a, b, c]) { assert.deepEqual(p.errors, []); await p.context().close(); }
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
  const db = fakeDb(), f = db.addParty("Friday crew", ["ann"]), g = db.addParty("Family", ["ann"]); db.put(f.id, past("f1", 1, { party: f.id })); db.put(g.id, past("g1", 1, { party: g.id })); db.noLive = true; // so it goes through a relay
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
test("the spin mode follows the account, also when it was saved before that existed, but not into a night being played", async () => {
  const db = fakeDb(), a = await phone(db); await synced(a); // an account and a phone that synced before the spin mode was a setting
  await a.evaluate(() => { const m = JSON.parse(localStorage.getItem("pd.cloud")); delete m.prefs.base.spinMode; localStorage.setItem("pd.cloud", JSON.stringify(m)); }); delete db.settings.get("ann").data.spinMode;
  await a.evaluate(() => { const s = JSON.parse(localStorage.getItem("pourDecisions.v1")); delete s.spinMode; s.night.spinMode = "round"; localStorage.setItem("pourDecisions.v1", JSON.stringify(s)); }); await a.reload();
  await until(() => db.settings.get("ann").data.spinMode === "round", "the mode online");
  const b = await phone(db), c = await phone(db, [], "ann", { night: night({ id: "busy" }) });
  for (const p of [b, c]) await until(async () => (await saved(p)).spinMode === "round", "the setting");
  assert.equal((await saved(b)).night.spinMode, "round"); assert.notEqual((await saved(c)).night.spinMode, "round");
  for (const p of [a, b, c]) { assert.deepEqual(p.errors, []); await p.context().close(); }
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

// ---------- Live nights through the database ----------
const playing = (party, over = {}) => night({ id: "live1", ...(party ? { party } : {}), ...over });
const livePhone = (db, uid, n, over = {}, local = {}) => phone(db, [], uid, { ...(n ? { night: n, tab: "spin" } : {}), ...over }, local);
const code = async (p) => (await saved(p)).sync?.code;
const rename = async (p, id, name) => { await p.click("#tab-setup"); await p.fill(`#pname-${id}`, name); await p.press(`#pname-${id}`, "Tab"); };
const names = async (p) => (await saved(p)).night.players.map((x) => x.name).join();
const joinLive = async (p) => { await p.waitForSelector("#pmLiveNo"); await p.click("#sheet [data-livejoin]"); await until(async () => (await saved(p)).night.id === "live1", "the shared night"); };
test("a party's night goes live by itself, members are offered it, and changes go both ways", async () => {
  const db = fakeDb(), f = db.addParty("Friday crew", ["ann", "bo"]), a = await livePhone(db, "ann", playing(f.id)); await until(() => db.live.size === 1, "a room");
  const row = [...db.live.values()][0]; assert.equal(row.party_id, f.id); assert.ok(!Buffer.from(row.body, "base64url").toString("latin1").includes("Halo"), "it's encrypted");
  const b = await livePhone(db, "bo", null, { houseRules: [{ id: "own", text: "Bo's own rule", amt: 1 }] }); assert.match(await (await b.waitForSelector("#sheetBody")).innerText(), /Friday crew/); await joinLive(b);
  await until(async () => /2 phones/.test(await a.textContent("#syncBtn")), "both phones counted");
  await rename(b, "a", "Annie"); await until(async () => (await names(a)).includes("Annie"), "Bo's change on Ann's phone", 3000);
  await rename(a, "c", "Cyrus"); await until(async () => (await names(b)).includes("Cyrus"), "Ann's change on Bo's phone", 3000);
  assert.equal((await saved(b)).partyRules[""][0].text, "Bo's own rule", "Bo's own house rules are put aside"); assert.deepEqual([a.errors, b.errors], [[], []]);
  await a.context().close(); await b.context().close();
});
test("changes made while offline are combined, also after a restart", async () => {
  const db = fakeDb(), f = db.addParty("Friday crew", ["ann", "bo"]), a = await livePhone(db, "ann", playing(f.id)); await until(() => db.live.size, "a room");
  const b = await livePhone(db, "bo"); await joinLive(b); await until(async () => !(await b.isVisible("#sheet")), "the sheet to close");
  db.down = true; await rename(a, "a", "Annie"); await rename(b, "b", "Bob"); await a.waitForTimeout(700); assert.ok(!(await names(b)).includes("Annie"));
  await a.reload(); await a.waitForTimeout(500); db.down = false; await a.evaluate(() => dispatchEvent(new Event("online")));
  for (const p of [a, b]) await until(async () => (await names(p)) === "Annie,Bob,Cy", "both changes", 30000);
  await a.context().close(); await b.context().close();
});
test("saving at the same moment loses nothing, even without realtime", async () => {
  const db = fakeDb(); db.noRealtime = true; const f = db.addParty("Friday crew", ["ann", "bo"]), a = await livePhone(db, "ann", playing(f.id)); await until(() => db.live.size, "a room");
  const b = await livePhone(db, "bo"); await joinLive(b); await Promise.all([rename(a, "a", "Annie"), rename(b, "b", "Bob")]);
  for (const p of [a, b]) await until(async () => (await names(p)) === "Annie,Bob,Cy", "both changes", 15000);
  await a.context().close(); await b.context().close();
});
test("ending the party's night files it on every phone and lets go of the room", async () => {
  const db = fakeDb(), f = db.addParty("Friday crew", ["ann", "bo"], { rules: [{ id: "p", text: "Party rule", amt: 1 }] }), a = await livePhone(db, "ann", playing(f.id, { rounds: [game("r1", "ag0", "Halo 3 Ann", "a", [{ pid: "b", amt: 1 }])] })); await until(() => db.live.size, "a room");
  const b = await livePhone(db, "bo"); await joinLive(b); await until(async () => !(await b.isVisible("#sheet")), "the sheet to close");
  await a.click("#poolCtl summary"); await a.click('[data-smode="round"]'); await until(async () => (await saved(b)).night.spinMode === "round", "the spin mode on Bo's phone");
  await a.click("#endBtn"); await a.click('[data-end="new"]');
  await until(async () => (await saved(b)).archive.some((x) => x.id === "live1"), "the night in Bo's History"); await until(async () => !(await code(a)) && !(await code(b)), "both let go");
  const s = await saved(b), t = await saved(a); assert.ok(!s.night.started); assert.notEqual(s.night.id, "live1"); assert.equal(s.night.spinMode, "round"); assert.equal(t.night.spinMode, "round"); assert.notEqual(s.night.id, t.night.id); assert.equal(s.night.party, f.id); assert.equal(s.houseRules[0].text, "Party rule"); assert.equal(s.archive[0].rounds.length, 1); assert.ok(s.archive[0].ended);
  await until(() => db.night("live1", f.id), "the night in the database"); assert.equal([...db.live.values()][0].playing, false); assert.equal([...db.rows.values()].filter((r) => r.id === "live1" && !r.deleted_at).length, 1); assert.deepEqual([a.errors, b.errors], [[], []]);
  await b.waitForTimeout(500); assert.equal(await b.locator("#pmLiveNo").count(), 0); await a.context().close(); await b.context().close();
});
test("a phone that ended the night offline still hands over its last rounds", async () => {
  const db = fakeDb(), f = db.addParty("Friday crew", ["ann", "bo"]), a = await livePhone(db, "ann", playing(f.id)); await until(() => db.live.size, "a room"); const b = await livePhone(db, "bo"); await joinLive(b); await until(async () => !(await b.isVisible("#sheet")), "the sheet to close");
  db.down = true; await rename(b, "b", "Bob"); await rename(a, "a", "Annie"); await a.click("#endBtn"); await a.click('[data-end="keep"]'); await a.waitForTimeout(500); db.down = false; for (const p of [b, a]) await p.evaluate(() => dispatchEvent(new Event("online")));
  for (const p of [a, b]) { await until(async () => { const x = (await saved(p)).archive.find((y) => y.id === "live1"); return x && x.players.map((q) => q.name).join() === "Annie,Bob,Cy"; }, "both changes in History", 30000); await until(async () => !(await code(p)), "let go", 30000); }
  await a.context().close(); await b.context().close();
});
test("friends without an account join a live night with the code", async () => {
  const db = fakeDb(), f = db.addParty("Friday crew", ["ann"]), a = await livePhone(db, "ann", playing(f.id), {}, {}); await until(() => code(a), "a code"); const c = await code(a); assert.equal(c.length, 8);
  const g = await livePhone(db, null, night({ id: "own", started: Date.now() - 1e6 })); await g.goto(web.url + "#join=" + c); await g.waitForSelector("#syncJoinBtn"); if (!(await g.inputValue("#syncCode"))) await g.fill("#syncCode", c); await g.click("#syncJoinBtn");
  await until(async () => (await saved(g)).night.id === "live1", "the shared night"); assert.ok((await saved(g)).archive.some((x) => x.id === "own"), "the guest's own night is kept"); assert.ok(!(await saved(g)).sync.party);
  await g.keyboard.press("Escape"); await until(async () => !(await g.isVisible("#sheet")), "the sheet to close"); await rename(g, "b", "Guest Bo"); await until(async () => (await names(a)).includes("Guest Bo"), "the guest's change"); assert.equal((await saved(a)).archive.length, 0, "a guest's past nights stay out of the party");
  await g.evaluate(() => document.querySelector("#syncBtn").click()); await g.waitForSelector(".sync-code"); assert.deepEqual(g.errors, []); await g.context().close(); await a.context().close();
});
test("two games in one party: this phone's night is kept until its owner decides", async () => {
  const db = fakeDb(), f = db.addParty("Friday crew", ["ann", "bo"]), a = await livePhone(db, "ann", playing(f.id)); await until(() => db.live.size, "a room");
  const b = await livePhone(db, "bo", night({ id: "other", party: f.id })); await b.waitForSelector("#pmLiveNo"); assert.match(await b.innerText("#sheetBody"), /middle of its own night/); assert.equal((await saved(b)).night.id, "other"); await b.click("#pmLiveNo"); await b.waitForTimeout(800); assert.equal(await code(b), undefined);
  await b.click("#syncBtn"); await b.click("#sheet [data-livejoin]"); await until(async () => (await saved(b)).night.id === "live1", "the shared night"); assert.ok((await saved(b)).archive.some((x) => x.id === "other")); await a.context().close(); await b.context().close();
});
test("stopping sync sticks, coming back combines both copies, and a closed room opens again", async () => {
  const db = fakeDb(), f = db.addParty("Friday crew", ["ann", "bo"]), a = await livePhone(db, "ann", playing(f.id)); await until(() => db.live.size, "a room"); const b = await livePhone(db, "bo"); await joinLive(b); await until(async () => !(await b.isVisible("#sheet")), "the sheet to close");
  await b.click("#syncBtn"); await b.click("#syncLeaveBtn"); await b.keyboard.press("Escape"); await until(async () => !(await b.isVisible("#sheet")), "the sheet to close"); await rename(b, "b", "Bob"); await rename(a, "a", "Annie"); await b.waitForTimeout(1200); assert.ok(!(await code(b))); assert.ok(!(await names(a)).includes("Bob"));
  await b.click("#syncBtn"); await b.click("#sheet [data-livejoin]"); await until(async () => (await names(b)).includes("Bob") && (await saved(b)).sync, "back on"); await until(async () => (await names(a)) === (await names(b)), "the same night");
  db.live.clear(); await rename(a, "c", "Cyrus"); await until(() => db.live.size === 1, "a new room"); for (const p of [a, b]) await until(async () => (await names(p)).includes("Cyrus") && (await code(p)) === [...db.live.values()][0].code, "both in the new room", 40000);
  await a.context().close(); await b.context().close();
});
test("before the live table exists, everything else still works", async () => {
  const db = fakeDb(); db.noLive = true; const f = db.addParty("Friday crew", ["ann"]), a = await livePhone(db, "ann", playing(f.id)); await a.waitForTimeout(1500); assert.ok(!(await code(a))); const tries = db.log.filter((x) => x === "live_open").length; await rename(a, "a", "Annie"); await a.waitForTimeout(800); assert.equal(db.log.filter((x) => x === "live_open").length, tries); assert.ok(tries <= 1); assert.deepEqual(a.errors, []); await a.context().close();
});

// ---------- Shared voices: the real /api/voice, with Supabase and ElevenLabs played by this ----------
const OWNER = "00000000-0000-0000-0000-00000000000a", BO = "00000000-0000-0000-0000-00000000000b", KEY = "xi-secret-key", SECRET = "sb_secret_x", VOICE = "SOYHLrjzK2X1ezoPC6cr";
async function voiceServer() {
  Object.assign(process.env, { SUPABASE_URL: SB, SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x", SUPABASE_SECRET_KEY: SECRET, ELEVENLABS_API_KEY: KEY, VOICE_OWNER_EMAIL: "Ann@Example.test" });
  const v = { spoken: [], files: new Map(), bucket: false, down: false, state: { shared: [], per_person: 100000, total: 100000, used: {} }, people: { [OWNER]: { email: "ann@example.test", provider: "google" }, [BO]: { email: "bo@example.test", provider: "google" } } }, real = globalThis.fetch;
  globalThis.fetch = async (url, o = {}) => {
    const u = new URL(url), h = new Headers(o.headers), J = (b, s = 200) => Response.json(b, { status: s });
    if (u.hostname === "api.elevenlabs.io") {
      assert.equal(h.get("xi-api-key"), KEY); if (v.down) return J({}, 500);
      if (u.pathname.endsWith("/voices")) return J({ voices: [{ voice_id: "d3qrd1ge6zWDvUxIeXiH", name: "Final Boss", category: "generated" }, { voice_id: VOICE, name: "Harry", category: "premade" }] });
      v.spoken.push(JSON.parse(o.body).text); return new Response("mp3");
    }
    if (!String(url).startsWith(SB)) return real(url, o);
    if (u.pathname === "/auth/v1/user") { let id; try { id = JSON.parse(Buffer.from(h.get("authorization").split(".")[1], "base64url")).sub; } catch { /* */ } const p = v.people[id]; return p ? J({ id, email: p.email, identities: [{ provider: p.provider, identity_data: { email: p.email } }] }) : J({}, 401); }
    assert.equal(h.get("apikey"), SECRET); assert.equal(h.get("authorization"), null);
    if (u.pathname.startsWith("/storage/v1/bucket")) { assert.equal(JSON.parse(o.body).public, false); v.bucket = true; return J({}); }
    if (u.pathname.startsWith("/storage/")) { if (o.method === "POST") { if (!v.bucket) return J({ error: "Bucket not found" }, 404); v.files.set(u.pathname, o.body); return J({}); } return v.files.has(u.pathname) ? new Response("mp3") : J({}, 400); }
    const a = JSON.parse(o.body), s = v.state, friend = a.p_user === BO && s.shared.length > 0, fn = u.pathname.split("/").pop();
    if (fn === "voice_state") return J({ allowed: a.p_owner || friend, used: s.used[a.p_user] || 0, limit: a.p_owner ? null : s.per_person, ...(a.p_owner ? { per_person: s.per_person, total: s.total, friends_used: s.used[BO] || 0, parties: s.shared } : {}) });
    if (fn === "voice_spend") { const n = (s.used[a.p_user] || 0) + a.p_chars; if (!a.p_owner && n > s.per_person) return J({ ok: false, why: "person" }); s.used[a.p_user] = n; return J({ ok: true, used: n }); }
    if (fn === "voice_share") { if (v.refuse) return J({ code: v.refuse, message: "secret detail" }, 400); if (a.p_party) s.shared = a.p_on ? [a.p_party] : []; if (a.p_person != null) s.per_person = a.p_person; return new Response(null, { status: 204 }); }
  };
  v.api = await import("../api/voice.mjs"); v.stop = () => { globalThis.fetch = real; };
  v.call = (method, uid, body) => v.api[method](new Request("http://x/api/voice", { method, headers: uid ? { authorization: "Bearer " + session(uid).access_token } : {}, ...(body ? { body: JSON.stringify(body) } : {}) }));
  v.route = async (route) => { const q = route.request(), r = await v.api[q.method()](new Request("http://x/api/voice", { method: q.method(), headers: { authorization: q.headers().authorization || "" }, ...(q.postData() ? { body: q.postData() } : {}) })); await route.fulfill({ status: r.status, headers: Object.fromEntries(r.headers), body: Buffer.from(await r.arrayBuffer()) }); };
  return v;
}
test("shared voices: only the owner and the parties they picked, within limits, and never the key", async () => {
  const v = await voiceServer(), line = { text: "Bo, drink.", voice: VOICE, model: "eleven_v4" }, st = async (...a) => (await v.call(...a)).status;
  try {
    assert.equal(await st("GET", null), 401); assert.equal(await st("POST", null, line), 401); assert.equal(await st("POST", BO, line), 403); assert.equal(await st("PUT", BO, { party: BO, on: true }), 403);
    v.people[BO] = { email: "ann@example.test", provider: "email" }; assert.equal(await st("PUT", BO, { person: 5 }), 403, "typing the owner's address into another sign-up isn't enough"); v.people[BO] = { email: "bo@example.test", provider: "google" };
    assert.equal(await st("PUT", OWNER, { party: OWNER, on: true }), 200); assert.equal(await st("POST", BO, line), 200); assert.equal(v.state.used[BO], 10);
    assert.equal(await st("POST", OWNER, line), 200); assert.equal(v.spoken.length, 1, "a line spoken before comes from the saved clips"); assert.equal(v.state.used[OWNER], undefined);
    v.down = true; assert.equal(await st("POST", BO, { ...line, text: "Again" }), 502); assert.equal(v.state.used[BO], 10, "a failed line is given back"); v.down = false;
    v.state.per_person = 12; assert.equal(await st("POST", BO, { ...line, text: "Too much now" }), 429);
    for (const b of [{ ...line, text: "x".repeat(501) }, { ...line, voice: "../voices" }, { ...line, model: "other" }, { text: 5 }, null]) assert.equal(await st("POST", BO, b), 400);
    for (const id of [OWNER, BO]) { const t = await (await v.call("GET", id)).text(); assert.ok(!t.includes(KEY) && !t.includes(SECRET)); assert.match(t, /Final Boss/); }
    delete process.env.ELEVENLABS_API_KEY; assert.match((await (await v.call("GET", BO)).json()).off, /ELEVENLABS_API_KEY/); assert.equal(await st("POST", BO, line), 503);
  } finally { v.stop(); }
});
test("the owner shares voices with a party, and a friend's phone speaks with them", async () => {
  const v = await voiceServer(), db = fakeDb(), f = db.addParty("Friday crew", [OWNER, BO], { id: "00000000-0000-0000-0000-0000000000f1" });
  const ph = async (uid) => { const p = await phone(db, [], uid, { skin: "halo" }); await p.context().route("**/api/voice", v.route); await p.reload(); return p; };
  try {
    const a = await ph(OWNER); await a.waitForSelector("#xiShare"); assert.match(await a.innerText("#xiShare"), /Friday crew/);
    await a.click(`label:has([data-xiparty="${f.id}"])`); await until(() => v.state.shared.includes(f.id), "the party to be shared with"); v.refuse = "21000"; await a.selectOption("#xiPerson", "20000"); await until(async () => /database needs its latest update/.test(await a.innerText("body")), "a message that doesn't blame the internet"); assert.equal(v.state.per_person, 100000);
    assert.doesNotMatch(await (await v.call("PUT", OWNER, { person: 1 })).text(), /secret/); v.refuse = null; await a.selectOption("#xiPerson", "5000"); await until(() => v.state.per_person === 5000, "the limit");
    const b = await ph(BO); await b.waitForSelector("#voiceTest2"); assert.match(await b.innerText(".xi-box"), /shared with you/); assert.equal(await b.locator("#xiShare, #xiKeyInput, #xiKeyRemove").count(), 0);
    await b.click("#voiceBtn"); await b.click("#voiceTest2"); await until(() => v.spoken.some((x) => /GoldenEye/.test(x)), "the line"); assert.ok(v.state.used[BO] > 0); await until(async () => (await b.innerText("#xiUsed")).replace(/\D/g, "") === String(v.state.used[BO]), "the count to update");
    const store = await b.evaluate(() => JSON.stringify(localStorage)); assert.ok(!store.includes(KEY)); assert.equal(await b.evaluate(() => localStorage.getItem("pd.elevenKey")), null);
    assert.equal(await b.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0); assert.deepEqual([a.errors, b.errors], [[], []]);
    if (process.env.PD_SHOTS) { await a.locator("#xiShare").screenshot({ path: process.env.PD_SHOTS + "/v1.png" }); await b.locator(".xi-box").first().screenshot({ path: process.env.PD_SHOTS + "/v2.png" }); }
    await a.context().close(); await b.context().close();
  } finally { v.stop(); }
});
test("the server only hands out a public key", async () => {
  const { GET } = await import("../api/config.mjs"), jwt = (role) => `x.${b64({ role })}.y`, get = async (k) => { process.env.SUPABASE_URL = SB + "/"; process.env.SUPABASE_PUBLISHABLE_KEY = k; return (await GET()).json(); };
  assert.deepEqual(await get("sb_publishable_a"), { url: SB, key: "sb_publishable_a" }); assert.equal((await get(jwt("anon"))).url, SB);
  for (const k of ["sb_secret_a", jwt("service_role"), "junk", ""]) assert.equal((await get(k)).key, undefined, k);
});
