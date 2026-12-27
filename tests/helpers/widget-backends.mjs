// Two stand-ins for Supabase behind one interface, so the same scenarios run on both:
//   memory  a small model of the migrations' rules (no dependencies)
//   pg      the actual migration files on an in-process Postgres, if PGLITE points at @electric-sql/pglite's index.js
// live_get is a stub in both: the deployed function isn't in this repo.
import { createHash, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";

const err = (m) => { throw new Error("pd:" + m); };

export async function memoryBackend() {
  const devices = new Map(), links = new Map(), members = new Set(), claims = new Map(), aliases = new Map(), events = new Map(), grants = new Map(), parties = new Map(), rooms = new Map(), liveRows = [];
  let enabled = false;
  const isMember = (l, u) => members.has(l + u);
  const fns = {
    live_get: (_, a) => rooms.get(a.p_room) ?? null,
    pd_register_device({ sub, session_id }, a) {
      let d = [...devices.values()].find((x) => x.session === session_id) || devices.get(a.p_device);
      if (!d) devices.set(a.p_device, (d = { id: a.p_device, user: sub, kind: a.p_kind }));
      if (d.user !== sub || d.kind !== a.p_kind) err("device_mismatch");
      d.session = session_id;
      return { id: d.id, kind: d.kind, label: a.p_label };
    },
    pd_my_parties: ({ sub }) => parties.get(sub) || [],
    // the deployed my_parties() (migration 0001): jsonb array with members
    my_parties: ({ sub }) => (parties.get(sub) || []).map((p) => ({ id: p.party_id, name: p.name, personal: false, members: [] })),
    pd_publish_parties: ({ sub }, a) => void parties.set(sub, a.p_parties.map((p) => ({ party_id: p.id, name: p.name }))),
    pd_publish_live({ sub }, a) {
      const room = createHash("sha256").update("pour-decisions room " + a.p_code).digest("hex").slice(0, 24);
      let l = [...links.values()].find((x) => x.room === room && x.night_id === a.p_night_id);
      if (!l) { l = { id: randomUUID(), owner: sub, room, night_id: a.p_night_id, code: a.p_code, party_id: a.p_party_id, party_name: a.p_party_name, started_at: a.p_started_at, ended_at: null, head_seq: 0 }; links.set(l.id, l); events.set(l.id, []); }
      l.last_active_at = new Date().toISOString(); members.add(l.id + sub);
      return l.id;
    },
    pd_end_live({ sub }, a) { if (!isMember(a.p_link, sub)) err("not_member"); links.get(a.p_link).ended_at = new Date().toISOString(); },
    pd_my_live_nights: ({ sub }) => [...links.values()].filter((l) => isMember(l.id, sub)).map(({ owner, ...l }) => ({ ...l, is_owner: owner === sub, my_player_id: claims.get(l.id + sub) || null, my_name_key: aliases.get(sub) || null })),
    pd_grant_write({ sub, session_id }, a) {
      if (!enabled) err("write_disabled");
      if (links.get(a.p_link)?.owner !== sub) err("not_owner");
      if (![...devices.values()].some((d) => d.session === session_id && d.kind === "app")) err("grant_from_app");
      const d = devices.get(a.p_device); if (!d || !isMember(a.p_link, d.user)) err("device_not_in_night");
      grants.set(a.p_link + d.id, d.session); return new Date(Date.now() + 1e6).toISOString();
    },
    pd_revoke_write: (_, a) => void grants.delete(a.p_link + a.p_device),
    pd_claim_player({ sub }, a) {
      if (!enabled) err("write_disabled");
      if (!isMember(a.p_link, sub)) err("not_member");
      if ([...claims].some(([k, v]) => k.startsWith(a.p_link) && k !== a.p_link + sub && v === a.p_player_id)) err("player_taken");
      claims.set(a.p_link + sub, a.p_player_id); if (a.p_name_key) aliases.set(sub, a.p_name_key);
    },
    pd_events_since: ({ sub }, a) => (isMember(a.p_link, sub) ? events.get(a.p_link).filter((e) => e.seq > a.p_after).slice(0, 200) : []),
    pd_append_event({ sub, session_id }, a) {
      if (!isMember(a.p_link, sub)) err("not_member");
      const d = devices.get(a.p_device); if (!d || d.user !== sub || d.session !== session_id) err("not_this_device");
      const log = events.get(a.p_link), old = log.find((e) => e.idem_key === a.p_key);
      if (old) return { status: "ok", seq: old.seq, duplicate: true };
      if (!enabled) err("write_disabled");
      if (grants.get(a.p_link + d.id) !== session_id) err("not_granted");
      const l = links.get(a.p_link); if (l.ended_at) err("night_ended");
      if (a.p_expected_seq !== l.head_seq) return { status: "stale", head: l.head_seq };
      log.push({ seq: ++l.head_seq, idem_key: a.p_key, device_id: d.id, body: a.p_body });
      return { status: "ok", seq: l.head_seq, duplicate: false };
    },
  };
  return {
    addUser: async () => randomUUID(),
    enableWrites: async () => { enabled = true; },
    putRoom: async (room, body) => void rooms.set(room, body),
    age: async (id, hours) => { links.get(id).last_active_at = new Date(Date.now() - hours * 3600e3).toISOString(); },
    rpc: async (c, name, args) => structuredClone(fns[name](c, args) ?? null),
    // public.live as migration 0003 exposes it: members see their party's room (here: rows put for that user)
    putLive: async (user, row) => void liveRows.push({ user, ...row }),
    select: async (c, table) => structuredClone(table === "live" ? liveRows.filter((r) => r.user === c.sub).map(({ user, ...r }) => r) : []),
    close: async () => {},
  };
}

export async function pgBackend() {
  const { PGlite } = await import(process.env.PGLITE);
  const db = new PGlite();
  // the parts of Supabase the migrations lean on, default privileges included
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; grant usage on schema auth, public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on functions to anon, authenticated;
    create table auth.users (id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
    grant execute on all functions in schema auth to anon, authenticated;
    create table public.stub_rooms (room text primary key, body text);
    create table public.live (party_id uuid, code text, playing boolean, updated_at timestamptz, created_by uuid);
    alter table public.live enable row level security;
    create policy live_members on public.live for select to authenticated using (created_by = auth.uid());
    grant select on public.live to authenticated;
    create function public.my_parties() returns jsonb language plpgsql security definer set search_path = '' as $fn$
    begin return coalesce((select jsonb_agg(jsonb_build_object('id', party_id, 'name', name, 'personal', false, 'members', '[]'::jsonb)) from public.pd_parties where user_id = auth.uid()), '[]'::jsonb); end $fn$;
    grant execute on function public.my_parties() to authenticated;
    create function public.live_get(p_room text, p_rev int, p_xrev int) returns text language sql security definer as $$ select body from public.stub_rooms where room = p_room $$;`);
  const dir = new URL("../../supabase/migrations/", import.meta.url);
  // only the widget migrations: 0001-0005 are already applied on the real project and need its schema
  for (const f of (await readdir(dir)).sort().filter((f) => /^2026/.test(f))) await db.exec(await readFile(new URL(f, dir), "utf8"));
  const as = (claims, role, fn) => db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    await tx.exec(`set local role ${role}`);
    return fn(tx);
  });
  return {
    db, as,
    addUser: async () => { const id = randomUUID(); await db.query("insert into auth.users values ($1)", [id]); return id; },
    enableWrites: async () => void (await db.exec("update public.pd_write_config set enabled = true")),
    putRoom: async (room, body) => void (await db.query("insert into public.stub_rooms values ($1, $2) on conflict (room) do update set body = excluded.body", [room, body])),
    age: async (id, hours) => void (await db.query("update public.pd_live_links set last_active_at = now() - make_interval(hours => $2) where id = $1", [id, hours])),
    async rpc(claims, name, args) {
      const { rows: [f] } = await db.query("select proretset from pg_proc where proname = $1", [name]);
      const keys = Object.keys(args), call = `public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")})`;
      const { rows } = await as(claims, "authenticated", (tx) => tx.query(f.proretset ? `select * from ${call}` : `select ${call} as v`, Object.values(args)));
      return JSON.parse(JSON.stringify(f.proretset ? rows : rows[0].v === "" ? null : rows[0].v ?? null));
    },
    putLive: async (user, row) => void (await db.query(
      "insert into public.live (party_id, code, playing, updated_at, created_by) values ($1, $2, $3, $4, $5)",
      [row.party_id, row.code, row.playing, row.updated_at, user])),
    async select(claims, table, columns) {
      const { rows } = await as(claims, "authenticated", (tx) => tx.query(`select ${columns} from public.${table}`));
      return JSON.parse(JSON.stringify(rows));
    },
    close: () => db.close(),
  };
}

// A fetch() that speaks just enough of Supabase's HTTP. Tokens are "<session>.<n>"; calls records every RPC name.
export function httpFor(backend) {
  const sessions = new Map(), codes = new Map(), calls = [], refreshes = [], hooks = {};
  const answer = (status, data) => new Response(data === undefined ? "" : JSON.stringify(data), { status });
  let n = 0;
  const issue = (session) => { const s = sessions.get(session); s.refresh = "r" + ++n; s.access = session + "." + n; return answer(200, { access_token: s.access, refresh_token: s.refresh, expires_in: 3600 }); };
  async function fetchFn(url, init) {
    const u = new URL(url), body = init.body ? JSON.parse(init.body) : {};
    if (u.pathname === "/auth/v1/token") {
      if (u.searchParams.get("grant_type") === "pkce") {
        const c = codes.get(body.auth_code); codes.delete(body.auth_code);
        if (!c || createHash("sha256").update(body.code_verifier).digest("base64url") !== c.challenge) return answer(400, { msg: "bad verifier" });
        const session = randomUUID(); sessions.set(session, { user: c.user }); return issue(session);
      }
      refreshes.push(body.refresh_token);
      const hit = [...sessions].find(([, s]) => s.refresh === body.refresh_token);
      return hit ? issue(hit[0]) : answer(400, { msg: "Invalid Refresh Token" });
    }
    if (u.pathname === "/auth/v1/logout") return answer(204);
    const token = (init.headers.Authorization || "").replace("Bearer ", ""), session = token.split(".")[0], s = sessions.get(session);
    if (!s || s.access !== token) return answer(401, { message: "JWT expired" });
    const name = u.pathname.split("/").pop(); calls.push(name);
    if (hooks.before) await hooks.before(name, body);
    let data;
    try {
      data = init.method === "GET"
        ? await backend.select({ sub: s.user, session_id: session, role: "authenticated" }, name, u.searchParams.get("select"))
        : await backend.rpc({ sub: s.user, session_id: session, role: "authenticated" }, name, body);
    }
    catch (e) { return answer(403, { message: e.message }); }
    if (hooks.after) await hooks.after(name, body);
    return answer(200, data);
  }
  return {
    fetch: fetchFn, calls, refreshes, hooks, sessions,
    // what Google and Supabase do between the two halves of a sign-in
    approve(authorizeUrl, user) {
      const u = new URL(authorizeUrl), code = randomUUID(); codes.set(code, { user, challenge: u.searchParams.get("code_challenge") });
      return u.searchParams.get("redirect_to") + "?code=" + code;
    },
  };
}
