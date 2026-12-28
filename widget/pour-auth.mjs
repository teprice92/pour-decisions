// Pour Decisions: Google sign-in through Supabase (PKCE), this widget's own session, and allowlisted RPC calls.
// No dependencies. Works in a browser or in Node 20+.
import { toB64url } from "./pour-night.mjs";

export class PourError extends Error {
  constructor(code, message, extra) { super(message || code); this.name = "PourError"; this.code = code; Object.assign(this, extra); }
}

// Never callable from any module here, whatever a caller puts on its allowlist.
export const NEVER = Object.freeze(["live_save", "live_extra", "live_open"]);

// /api/config answers {url, key}. It sends no CORS header, so from another origin fetch it on the server side.
export async function loadConfig(appOrigin, fetchFn = globalThis.fetch) {
  const r = await fetchFn(new URL("/api/config", appOrigin).href, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new PourError("config", `Config request failed (${r.status})`);
  return checkConfig(await r.json());
}
export function checkConfig(c) {
  let url; try { url = new URL(c.url); } catch { throw new PourError("config", "Config has no Supabase URL"); }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !local) throw new PourError("config", "The Supabase URL must be https");
  let role = ""; try { role = JSON.parse(atob(c.key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role; } catch { /* not a JWT-style key */ }
  if (typeof c.key !== "string" || !c.key) throw new PourError("config", "Config has no publishable key");
  if (c.key.startsWith("sb_secret_") || role === "service_role") throw new PourError("config", "That is a secret key; the widget must only get the publishable one");
  return { url: url.origin, key: c.key };
}

export function memoryStorage() {
  const m = new Map();
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v), remove: async (k) => void m.delete(k) };
}

const SESSION = "pour.widget.session", PKCE = "pour.widget.pkce";

// storage: async get/set/remove of strings, private to this widget. It holds a refresh token, so never sync or log it.
export function createAuth({ config, storage = memoryStorage(), fetch: fetchFn = globalThis.fetch, now = Date.now }) {
  const { url, key } = checkConfig(config);
  let refreshing = null;

  async function send(path, body, token, method = "POST") {
    let r;
    try {
      r = await fetchFn(url + path, {
        method, signal: AbortSignal.timeout(15000), ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
        headers: { apikey: key, "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      });
    } catch (e) { throw new PourError("offline", "Couldn't reach the server", { cause: e }); }
    const raw = await r.text();
    let data = null; try { data = raw ? JSON.parse(raw) : null; } catch { /* an HTML error page */ }
    if (r.ok) return data;
    const msg = String(data?.message || data?.msg || data?.error_description || "");
    const known = /^pd:([a-z_]+)$/.exec(msg);
    throw new PourError(known ? known[1] : r.status === 401 ? "signed_out" : r.status >= 500 || r.status === 429 ? "offline" : "server", msg || `HTTP ${r.status}`, { status: r.status });
  }

  const read = async () => { try { return JSON.parse(await storage.get(SESSION)); } catch { return null; } };
  async function keep(t, tag) { // tag names this sign-in and survives refreshes
    if (!t?.access_token || !t.refresh_token) throw new PourError("server", "Sign-in returned no session");
    const s = { access: t.access_token, refresh: t.refresh_token, expires: now() + (t.expires_in || 3600) * 1000, tag };
    await storage.set(SESSION, JSON.stringify(s));
    return s;
  }

  async function refresh(old) {
    try { return await keep(await send("/auth/v1/token?grant_type=refresh_token", { refresh_token: old.refresh }), old.tag); }
    catch (e) {
      if (e.code === "offline") throw e; // keep the session; it may be fine once we're back online
      const s = await read(); // another view sharing this storage may have refreshed first
      if (s && s.refresh !== old.refresh) return s;
      await storage.remove(SESSION);
      throw new PourError("signed_out", "Sign in again");
    }
  }

  async function authed(path, body, method = "POST") {
    try { return await send(path, body, await auth.token(), method); }
    catch (e) { if (e.code !== "signed_out" || e.status !== 401) throw e; }
    return send(path, body, await auth.token({ force: true }), method); // the token was turned down: refresh once
  }

  const auth = {
    // Send the person to this URL in a real browser tab: Google won't sign in inside a frame.
    async beginSignIn(redirectTo) {
      const verifier = toB64url(crypto.getRandomValues(new Uint8Array(32)));
      const challenge = toB64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
      await storage.set(PKCE, verifier);
      const u = new URL(url + "/auth/v1/authorize");
      u.search = new URLSearchParams({ provider: "google", redirect_to: redirectTo, code_challenge: challenge, code_challenge_method: "s256" });
      return u.href;
    },
    // Call with the full URL the browser came back to, then clear the query string from the address bar.
    async completeSignIn(callbackUrl) {
      const u = new URL(callbackUrl), q = u.searchParams, h = new URLSearchParams(u.hash.slice(1));
      const verifier = await storage.get(PKCE);
      await storage.remove(PKCE); // single use, even if this fails
      const err = q.get("error_description") || q.get("error") || h.get("error_description") || h.get("error");
      if (err) throw new PourError("sign_in", err.slice(0, 200));
      if (!q.get("code") || !verifier) throw new PourError("sign_in", "This sign-in link wasn't started here, or was already used");
      await keep(await send("/auth/v1/token?grant_type=pkce", { auth_code: q.get("code"), code_verifier: verifier }), crypto.randomUUID());
    },
    async isSignedIn() { return !!(await read()); },
    async signInTag() { return (await read())?.tag || null; },
    // Signs out this widget only; phones stay signed in.
    async signOut() {
      const s = await read();
      await storage.remove(SESSION);
      if (s) await send("/auth/v1/logout?scope=local", {}, s.access).catch(() => {});
    },
    async token({ force = false } = {}) {
      const s = await read();
      if (!s) throw new PourError("signed_out", "Sign in first");
      if (!force && s.expires - now() > 60000) return s.access;
      refreshing = refreshing || refresh(s).finally(() => (refreshing = null)); // refresh tokens are single use
      return (await refreshing).access;
    },
    // The only way out to the database. Each module gets a caller that can reach its own list of functions and no more.
    rpcFor(allowed) {
      const list = new Set(allowed);
      for (const f of NEVER) if (list.has(f)) throw new PourError("blocked", `${f} is never allowed`);
      return async (name, args = {}) => {
        if (!list.has(name)) throw new PourError("blocked", `${name} isn't allowed here`);
        return authed("/rest/v1/rpc/" + name, args);
      };
    },
    // Read-only table reads, allowlisted the same way. The deployed schema lets signed-in party members
    // select tonight's party room from public.live (migration 0003); row security decides what comes back.
    selectFor(allowed) {
      const list = new Set(allowed);
      return async (table, columns) => {
        if (!list.has(table)) throw new PourError("blocked", `${table} isn't allowed here`);
        if (!/^[a-z_][a-z0-9_]*(,[a-z_][a-z0-9_]*)*$/.test(columns)) throw new PourError("blocked", "Bad column list");
        return authed(`/rest/v1/${table}?select=${columns}`, null, "GET");
      };
    },
    storage,
  };
  return auth;
}
