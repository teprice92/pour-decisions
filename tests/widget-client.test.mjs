import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { NEVER, checkConfig, createAuth, memoryStorage } from "../widget/pour-auth.mjs";
import { READ_RPCS, READ_TABLES, createPourClient, liveBody } from "../widget/pour-widget-client.mjs";
import { WRITE_RPCS, createPourWriter } from "../widget/pour-widget-write.mjs";
import { createAppBridge } from "../widget/pour-app-bridge.mjs";
import { keyFor, roomFor, scoreboard, seal } from "../widget/pour-night.mjs";
import { httpFor, memoryBackend, pgBackend } from "./helpers/widget-backends.mjs";
import { makeNight } from "./helpers/widget-night.mjs";

const config = { url: "https://example.supabase.co", key: "sb_publishable_test" };
const ABC = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from({ length: 7 }, () => ABC[Math.floor(Math.random() * ABC.length)]).join("") + "4";
const code = (c) => (e) => e.code === c;

async function signIn(http, user, storage = memoryStorage(), now) {
  const auth = createAuth({ config, storage, fetch: http.fetch, now });
  await auth.completeSignIn(http.approve(await auth.beginSignIn("https://widget.example/cb"), user));
  return auth;
}

test("config: refuses secret keys and plain http", () => {
  assert.throws(() => checkConfig({ ...config, key: "sb_secret_x" }), code("config"));
  assert.throws(() => checkConfig({ ...config, key: "h." + btoa('{"role":"service_role"}') + ".s" }), code("config"));
  assert.throws(() => checkConfig({ ...config, url: "http://example.com" }), code("config"));
});

test("live_get answers: known shapes work, unknown ones are an error", () => {
  assert.equal(liveBody(null), null); assert.equal(liveBody([]), null); assert.equal(liveBody("x"), "x");
  assert.equal(liveBody([{ body: "x", rev: 3 }]), "x"); assert.equal(liveBody({ body: null }), null);
  assert.throws(() => liveBody({ surprise: 1 }), code("live_shape"));
});

test("read-only: the client's lists and source hold no way to write a night", async () => {
  assert.deepEqual([...NEVER].sort(), ["live_extra", "live_open", "live_save"]);
  for (const f of [...NEVER, ...WRITE_RPCS]) assert.ok(!READ_RPCS.includes(f), f);
  const src = await readFile(new URL("../widget/pour-widget-client.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /live_save|live_extra|live_open|pd_append_event|pour-widget-write/);
  let sent = 0;
  const auth = createAuth({ config, fetch: async () => { sent++; return new Response("null"); } });
  for (const f of [...NEVER, ...WRITE_RPCS]) await assert.rejects(auth.rpcFor(READ_RPCS)(f), code("blocked"));
  for (const f of NEVER) assert.throws(() => auth.rpcFor([f]), code("blocked"));
  assert.equal(sent, 0);
});

for (const [name, make] of [["memory", memoryBackend], ["pg", pgBackend]]) {
  describe(`${name} backend`, { skip: name === "pg" && !process.env.PGLITE && "set PGLITE to run the SQL itself" }, () => {
    let be; before(async () => { be = await make(); }); after(() => be?.close());

    // Taylor's phone, signed in, with a live night published and saved in its room
    async function host({ night = makeNight(randomUUID()), party = { id: "p1", name: "Friday crew" }, user } = {}) {
      user = user || (await be.addUser());
      const http = httpFor(be), liveCode = newCode(), auth = await signIn(http, user);
      const rpc = auth.rpcFor([...["publish_live", "publish_parties", "end_live", "grant_write", "revoke_write", "events_since", "register_device"].map((x) => "pd_" + x)]);
      const app = createAppBridge({ rpc, deviceId: randomUUID() });
      const save = async (n) => be.putRoom(await roomFor(liveCode), await seal({ v: 1, from: "phone", night: n, rules: null }, await keyFor(liveCode)));
      await save(night);
      const linkId = await app.publish(night, liveCode, party);
      return { user, http, app, night, save, linkId, liveCode, rpc };
    }
    async function widget(user, opts = {}) {
      const http = httpFor(be), auth = await signIn(http, user, opts.storage, opts.now), client = createPourClient({ auth });
      return { http, auth, client, writer: createPourWriter({ auth, client, enabled: opts.enabled }), id: (await client.device()).id };
    }

    test("signed-in read: parties, tonight picked up on its own, right score", async () => {
      const h = await host(), w = await widget(h.user);
      await h.app.publishParties([{ id: "p1", name: "Friday crew" }]);
      assert.equal((await w.client.parties())[0].name, "Friday crew");
      const t = await w.client.tonight();
      assert.equal(t.state, "live"); assert.equal(t.party.name, "Friday crew");
      assert.deepEqual(t.board, scoreboard(h.night));
      assert.ok(w.http.calls.every((c) => READ_RPCS.includes(c) || READ_TABLES.includes(c)), w.http.calls.join());
    });

    test("party night: found through public.live with no publish and no pd link", async () => {
      const h = await host({ party: null }), w = await widget(h.user);
      await h.app.publishParties([{ id: "p1", name: "Friday crew" }]);
      // a second room the app opened for the party; the phone never called publish() for it
      const partyCode = newCode(), partyNight = makeNight(randomUUID());
      await be.putRoom(await roomFor(partyCode), await seal({ v: 1, from: "phone", night: partyNight, rules: null }, await keyFor(partyCode)));
      await be.putLive(h.user, { party_id: "p1", code: partyCode, playing: true, updated_at: new Date().toISOString() });
      const t = await w.client.tonight();
      assert.equal(t.state, "live");
      assert.equal(t.board.nightId, partyNight.id); // the fresh party room beats the older published link
      assert.equal(t.party.name, "Friday crew");
      assert.equal(t.linkId, null); // no pd link: read-only board, no event log
      const stranger = await widget(await be.addUser());
      assert.notEqual((await stranger.client.tonight()).board?.nightId, partyNight.id); // row security hides it
    });

    test("tonight: picks the live night over older, ended, expired and not-started ones", async () => {
      const user = await be.addUser(), w = await widget(user);
      assert.equal((await w.client.tonight()).state, "none");
      const old = await host({ user }); await be.age(old.linkId, 40);
      const real = await host({ user }); await be.age(real.linkId, 2);
      const over = await host({ user }); await over.app.end();
      const gone = await host({ user }); await be.putRoom(await roomFor(gone.liveCode), null);
      const lineup = makeNight(randomUUID()); lineup.started = null; await host({ user, night: lineup });
      assert.equal((await w.client.tonight()).linkId, real.linkId);
      await real.app.end();
      assert.deepEqual([(await w.client.tonight()).state, (await w.client.tonight()).board.nightId], ["lineup", lineup.id]);
    });

    test("tonight: follows the room to the next night, and another account sees nothing", async () => {
      const h = await host(), w = await widget(h.user), next = makeNight(randomUUID());
      await h.save(next);
      assert.equal((await w.client.tonight()).board.nightId, next.id); // even before the phone announces it
      const link2 = await h.app.publish(next, h.liveCode);
      assert.notEqual(link2, h.linkId);
      assert.equal((await w.client.tonight()).linkId, link2);
      const stranger = await widget(await be.addUser());
      assert.equal((await stranger.client.tonight()).state, "none");
      assert.deepEqual(await stranger.client.liveNights(), []);
      assert.deepEqual(await stranger.auth.rpcFor(["pd_events_since"])("pd_events_since", { p_link: h.linkId, p_after: 0 }), []);
      await assert.rejects(stranger.auth.rpcFor(["pd_end_live"])("pd_end_live", { p_link: h.linkId }), code("not_member"));
    });

    test("session: refreshes once for parallel calls, retries a refused token, survives offline", async () => {
      const h = await host(); let t = Date.now();
      const w = await widget(h.user, { now: () => t });
      t += 3590e3;
      await Promise.all([w.client.parties(), w.client.liveNights(), w.client.parties()]);
      assert.equal(w.http.refreshes.length, 1);
      for (const s of w.http.sessions.values()) s.access = "rotated";
      await w.client.parties();
      const f = createAuth({ config, storage: w.auth.storage, now: () => t + 4e6, fetch: async () => { throw new TypeError("net"); } });
      await assert.rejects(f.token(), code("offline")); assert.equal(await f.isSignedIn(), true);
      for (const s of w.http.sessions.values()) s.refresh = "dead";
      t += 4000e3;
      await assert.rejects(w.client.parties(), code("signed_out")); assert.equal(await w.auth.isSignedIn(), false);
    });

    test("sign-in: a callback can't be replayed or finished without its verifier", async () => {
      const http = httpFor(be), user = await be.addUser(), storage = memoryStorage();
      const auth = createAuth({ config, storage, fetch: http.fetch });
      const start = await auth.beginSignIn("https://widget.example/cb");
      assert.match(start, /^https:\/\/example\.supabase\.co\/auth\/v1\/authorize\?provider=google&.*code_challenge_method=s256/);
      const back = http.approve(start, user);
      await assert.rejects(createAuth({ config, fetch: http.fetch }).completeSignIn(back), code("sign_in"));
      await auth.completeSignIn(back);
      await assert.rejects(auth.completeSignIn(back), code("sign_in"));
      await assert.rejects(auth.completeSignIn("https://widget.example/cb?error=access_denied"), code("sign_in"));
    });

    test("writes are off by default: client flag, then server switch, then grant", async () => {
      const h = await host(), game = { title: "Darts", winner: "a", drinks: [] };
      const off = await widget(h.user);
      assert.equal(off.writer.enabled, false);
      await assert.rejects(off.writer.logGame(h.linkId, game), code("write_disabled"));
      await assert.rejects(off.writer.claimPlayer(h.linkId, "a"), code("write_disabled"));
      assert.ok(!off.http.calls.some((c) => WRITE_RPCS.includes(c)));
      const on = await widget(h.user, { enabled: true });
      await assert.rejects(on.writer.logGame(h.linkId, game), code("write_disabled")); // refused by the server this time
      assert.ok(on.http.calls.includes("pd_append_event"));
      await assert.rejects(h.app.allowWrite(h.linkId, on.id), code("write_disabled"));
      await be.enableWrites();
      await assert.rejects(on.writer.logGame(h.linkId, game), code("not_granted"));
      assert.equal((await on.client.liveNights())[0].head_seq, 0);
    });

    // from here on the server switch is on (the test above turned it on)
    async function twoDevices() {
      await be.enableWrites();
      const h = await host(), a = await widget(h.user, { enabled: true });
      const friend = await be.addUser(), b = await widget(friend, { enabled: true });
      await b.auth.rpcFor(["pd_publish_live"])("pd_publish_live", { p_code: h.liveCode, p_night_id: h.night.id, p_party_id: null, p_party_name: null, p_started_at: null }); // joins with the code
      await h.app.allowWrite(h.linkId, a.id); await h.app.allowWrite(h.linkId, b.id);
      return { h, a, b, friend };
    }
    const D = [{ pid: "s", amt: 1 }];

    test("two devices: the late write is told it's stale, rebases, and no round is lost", async () => {
      const { h, a, b } = await twoDevices();
      assert.deepEqual((await a.client.tonight()).board.players, (await b.client.tonight()).board.players);
      // B writes in the gap between A reading the night and A writing to it
      let gap = true;
      a.http.hooks.before = async (n) => { if (n === "pd_append_event" && gap) { gap = false; await b.writer.logGame(h.linkId, { title: "Pool", winner: "j", drinks: D }); } };
      const r = await a.writer.logGame(h.linkId, { title: "Darts", winner: "a", drinks: D });
      assert.deepEqual([r.rebased, r.seq], [1, 2]);
      for (const w of [a, b]) {
        const { night } = await w.client.open((await w.client.liveNights())[0]);
        assert.deepEqual(night.rounds.slice(4).map((x) => x.title), ["Pool", "Darts"]);
      }
      assert.equal((await b.client.tonight()).board.players.find((p) => p.id === "s").shots, 4.75);
      for (const w of [a, b]) assert.ok(!w.http.calls.some((c) => NEVER.includes(c)));
    });

    test("two devices: ten writes at once all land exactly once", async () => {
      const { h, a, b } = await twoDevices();
      const go = async (w, tag) => { for (let i = 0; i < 5; i++) await w.writer.logGame(h.linkId, { title: tag + i, winner: null, drinks: D }); };
      await Promise.all([go(a, "A"), go(b, "B")]);
      const { night } = await a.client.open((await a.client.liveNights())[0]);
      assert.deepEqual(night.rounds.slice(4).map((x) => x.title).sort(), ["A0", "A1", "A2", "A3", "A4", "B0", "B1", "B2", "B3", "B4"]);
      assert.equal(night.evSeq, 10);
    });

    test("two devices: the same spin recorded twice, or the same round edited twice, is a conflict", async () => {
      const { h, a, b } = await twoDevices();
      const spin = { gameId: "g-uno", winner: "s", drinks: [] };
      const got = await Promise.allSettled([a.writer.recordResult(h.linkId, spin), b.writer.recordResult(h.linkId, { ...spin, winner: "j" })]);
      assert.deepEqual(got.map((x) => x.status).sort(), ["fulfilled", "rejected"]);
      assert.equal(got.find((x) => x.reason).reason.code, "conflict");
      const seen = h.night.rounds[0];
      const r = await a.writer.editRound(h.linkId, { roundId: "r1", seen, winner: "j", drinks: [{ pid: "a", amt: 2 }] });
      await assert.rejects(b.writer.editRound(h.linkId, { roundId: "r1", seen, winner: "s", drinks: [] }), code("conflict"));
      assert.equal(r.night.rounds[0].winner, "j"); assert.equal(r.night.rounds.length, 5); assert.equal(r.night.turn, 2);
    });

    test("retries: a lost answer, within the call or after it, never counts twice", async () => {
      const { h, a } = await twoDevices(), game = { title: "Darts", winner: "a", drinks: D };
      let lose = 1; a.http.hooks.after = async (n) => { if (n === "pd_append_event" && lose-- > 0) throw new TypeError("connection lost"); };
      const first = await a.writer.logGame(h.linkId, game);
      assert.deepEqual([first.duplicate, first.rebased], [true, 0]); // the server knew the key, before looking at the number
      lose = 2;
      const e = await a.writer.logGame(h.linkId, game).catch((x) => x);
      assert.equal(e.code, "offline");
      const again = await a.writer.logGame(h.linkId, game, { key: e.key });
      assert.deepEqual([again.duplicate, again.seq], [true, 2]);
      lose = 2;
      const spin = { gameId: "g-uno", winner: "s", drinks: [] }, e2 = await a.writer.recordResult(h.linkId, spin).catch((x) => x);
      assert.equal((await a.writer.recordResult(h.linkId, spin, { key: e2.key })).seq, 3); // not a conflict with itself
      assert.equal((await a.client.liveNights())[0].head_seq, 3);
    });

    test("phones: folding events in, then being overwritten by an older copy, loses nothing", async () => {
      const { h, a } = await twoDevices();
      await a.writer.logGame(h.linkId, { title: "Darts", winner: "a", drinks: D });
      const p = await h.app.pull(h.night, h.liveCode, h.linkId);
      assert.equal(p.changed, true); await h.save(p.night);
      assert.equal((await a.client.tonight()).board.roundsPlayed, 4);
      assert.equal((await a.writer.logGame(h.linkId, { title: "Pool", winner: null, drinks: [] })).seq, 2); // writes carry on from there
      const stale = structuredClone(h.night); // another phone that never saw the event saves its own round on top
      stale.rounds.push({ id: "r9", ts: 99, gameId: "g9", title: "Chess", winner: "j", drinks: [] });
      await h.save(stale);
      const { night } = await a.client.open((await a.client.liveNights())[0]);
      assert.deepEqual(night.rounds.slice(4).map((r) => r.title), ["Chess", "Darts", "Pool"]);
      const q = await h.app.pull(p.night, h.liveCode, h.linkId);
      assert.equal((await h.app.pull(q.night, h.liveCode, h.linkId)).changed, false);
    });

    test("grants: a widget can't grant itself; revoking, signing in again, or ending the night stops writes", async () => {
      const { h, a, b } = await twoDevices(), game = { title: "X", winner: null, drinks: [] };
      const grant = (w, id) => w.auth.rpcFor(["pd_grant_write"])("pd_grant_write", { p_link: h.linkId, p_device: id });
      await assert.rejects(grant(a, a.id), code("grant_from_app"));
      await assert.rejects(grant(b, b.id), code("not_owner"));
      await h.app.stopWrite(h.linkId, b.id);
      await assert.rejects(b.writer.logGame(h.linkId, game), code("not_granted"));
      await a.auth.signOut();
      await a.auth.completeSignIn(a.http.approve(await a.auth.beginSignIn("https://widget.example/cb"), h.user));
      await assert.rejects(a.writer.logGame(h.linkId, game), code("not_granted"));
      assert.equal((await a.client.device()).id, a.id); // same device, new sign-in
      await h.app.allowWrite(h.linkId, a.id); await a.writer.logGame(h.linkId, game);
      await h.app.end();
      await assert.rejects(a.writer.logGame(h.linkId, game), code("night_ended"));
    });

    test("linked users: one account per player, shown as you now and by name next time", async () => {
      const { h, a, b, friend } = await twoDevices();
      await a.writer.claimPlayer(h.linkId, "a");
      await assert.rejects(b.writer.claimPlayer(h.linkId, "a"), code("player_taken"));
      await b.writer.claimPlayer(h.linkId, "j");
      assert.equal((await b.client.tonight()).board.players.find((p) => p.isMe).name, "Jo");
      const next = makeNight(randomUUID()); next.players[1].id = "j2";
      const h2 = await host({ user: friend, night: next });
      const t = await b.client.tonight();
      assert.deepEqual([t.linkId, t.board.players.find((p) => p.isMe).id], [h2.linkId, "j2"]);
    });

    test("bad input is refused before anything is sent", async () => {
      const { h, a } = await twoDevices(), log = (g) => a.writer.logGame(h.linkId, { title: "X", winner: null, drinks: [], ...g });
      for (const g of [{ title: " " }, { winner: "nobody" }, { drinks: [{ pid: "a", amt: 0.3 }] }, { drinks: [{ pid: "a", amt: -1 }] }, { drinks: [...D, ...D] }]) await assert.rejects(log(g), code("bad_input"));
      assert.ok(!a.http.calls.includes("pd_append_event"));
    });

    test("another account on the same widget gets its own device", async () => {
      const storage = memoryStorage(), a = await widget(await be.addUser(), { storage }), b = await widget(await be.addUser(), { storage });
      assert.notEqual(a.id, b.id);
    });

    if (name === "pg") test("SQL: no direct table writes, nothing for anon, strangers see no rows", async () => {
      const h = await host(), me = { sub: h.user, session_id: "x" }, stranger = { sub: await be.addUser(), session_id: "y" };
      const tables = (await be.db.query("select tablename t, rowsecurity r from pg_tables where schemaname = 'public' and tablename like 'pd\\_%'")).rows;
      assert.equal(tables.length, 9);
      for (const { t, r } of tables) {
        assert.equal(r, true, t);
        await assert.rejects(be.as({}, "anon", (tx) => tx.query(`select * from public.${t}`)), /permission denied/);
        await assert.rejects(be.as(me, "authenticated", (tx) => tx.query(`delete from public.${t}`)), /permission denied/);
        await assert.rejects(be.as(me, "authenticated", (tx) => tx.query(`insert into public.${t} default values`)), /permission denied/);
        if (t !== "pd_write_config") assert.equal((await be.as(stranger, "authenticated", (tx) => tx.query(`select * from public.${t}`))).rows.length, 0, t);
      }
      const open = (await be.db.query("select proname from pg_proc where proname like 'pd\\_%' and has_function_privilege('anon', oid, 'execute')")).rows;
      assert.deepEqual(open, []);
      const loose = (await be.db.query("select proname from pg_proc where proname like 'pd\\_%' and not coalesce(proconfig, '{}') @> array['search_path=\"\"']")).rows;
      assert.deepEqual(loose, []);
      await assert.rejects(be.rpc(me, "pd_publish_live", { p_code: "ABCDEF2", p_night_id: "n" }), /pd:bad_code/);
    });
  });
}
