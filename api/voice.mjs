import { createHash } from "node:crypto";
import { secretEnv } from "./_env.mjs";
// Speaks lines with the site owner's ElevenLabs key, for the owner and the parties they share it with. The key stays
// here. Who may use it and how much is decided by supabase/migrations/0004, which only this server can call. Every clip
// is kept in a private Supabase bucket, so a line that was spoken before costs nothing, whoever asks.
//   GET   what this person can use   POST { text, voice, model } or { sfx }: a clip   PUT the owner's settings
const XI = "https://api.elevenlabs.io/v1", BUCKET = "voice", STING_COST = 120;
const TAGGED = ["eleven_v4", "eleven_v3"], MODELS = [...TAGGED, "eleven_multilingual_v2", "eleven_turbo_v2_5", "eleven_flash_v2_5"];
const json = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const get = (url, opts = {}, ms = 8000) => fetch(url, { ...opts, signal: AbortSignal.timeout(ms) });
let library = { at: 0, list: [] };

async function who(request, env) { // the signed-in person, checked with Supabase
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""); if (!token) return null;
  const r = await get(`${env.url}/auth/v1/user`, { headers: { apikey: env.key, authorization: `Bearer ${token}` } }); if (!r.ok) return null;
  const u = await r.json(); if (!/^[0-9a-f-]{36}$/i.test(u?.id || "")) return null;
  // only Google's word counts for the owner's address, not one typed into another kind of sign-up
  const owner = (u.identities || []).some((i) => i.provider === "google" && String(i.identity_data?.email || "").toLowerCase() === env.owner);
  return { id: u.id, owner };
}
// the older kind of secret key is a token and goes in both headers; the newer sb_secret_ kind only in apikey
const admin = (env, extra) => ({ apikey: env.secret, ...(env.secret.startsWith("sb_") ? {} : { authorization: `Bearer ${env.secret}` }), ...extra });
async function rpc(env, fn, args) {
  const r = await get(`${env.url}/rest/v1/rpc/${fn}`, { method: "POST", headers: admin(env, { "content-type": "application/json" }), body: JSON.stringify(args) });
  if (!r.ok) throw Object.assign(new Error("database"), { code: (await r.json().catch(() => ({}))).code });
  return r.status === 204 ? null : r.json();
}
async function voices(env) { // the owner's own voices, for matching to themes
  if (Date.now() - library.at > 6e5) {
    const r = await get(`${XI}/voices`, { headers: { "xi-api-key": env.voice } }).catch(() => null);
    const list = r?.ok ? ((await r.json()).voices || []).filter((v) => v.category !== "premade").map((v) => ({ id: v.voice_id, name: v.name })) : library.list;
    library = { at: Date.now(), list };
  }
  return library.list;
}
const clip = (body, used) => new Response(body, { headers: { "content-type": "audio/mpeg", "cache-control": "private, no-store", ...(used ? { "x-voice-used": String(used) } : {}) } });
async function keep(env, path, bytes) {
  const put = () => get(`${env.url}/storage/v1/object/${path}`, { method: "POST", headers: admin(env, { "content-type": "audio/mpeg", "x-upsert": "true" }), body: bytes }, 5000);
  try {
    if ((await put()).ok) return;
    await get(`${env.url}/storage/v1/bucket`, { method: "POST", headers: admin(env, { "content-type": "application/json" }), body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }) }, 5000); // the first clip ever
    await put();
  } catch { /* it still plays, it just isn't kept */ }
}
// runs one request for a signed-in person; anything unexpected becomes a plain 502 with nothing private in it
const signedIn = (fn) => async (request) => {
  const env = secretEnv(); if (env.error) return json({ off: env.error }, request.method === "GET" ? 200 : 503);
  try { const me = await who(request, env); return me ? await fn(request, env, me) : json({ error: "sign in first" }, 401); }
  catch (e) { return json(/^(PGRST20\d|42P01|42883)$/.test(e?.code) ? { off: "The database still needs 0004_voices.sql" } : { error: "try again", ...(/^\w{5,8}$/.test(e?.code) ? { code: e.code } : {}) }, 502); }
};
const state = async (env, me) => { const s = await rpc(env, "voice_state", { p_user: me.id, p_owner: me.owner }); return { ...s, owner: me.owner, voices: s.allowed ? await voices(env) : [] }; };

export const GET = signedIn(async (_, env, me) => json(await state(env, me)));

export const POST = signedIn(async (request, env, me) => {
  const b = await request.json().catch(() => null), sfx = typeof b?.sfx === "string", text = sfx ? b.sfx : b?.text;
  if (typeof text !== "string" || !text.trim() || text.length > (sfx ? 300 : 500)) return json({ error: "bad text" }, 400);
  if (!sfx && (!/^[A-Za-z0-9]{16,32}$/.test(b.voice) || !MODELS.includes(b.model))) return json({ error: "bad voice" }, 400);
  if (!(await rpc(env, "voice_state", { p_user: me.id, p_owner: me.owner })).allowed) return json({ error: "not shared with you" }, 403);
  const path = `${BUCKET}/${createHash("sha256").update(sfx ? `sfx|${text}` : `${b.voice}|${b.model}|${text}`).digest("hex")}.mp3`;
  const had = await get(`${env.url}/storage/v1/object/${path}`, { headers: admin(env) }, 4000).catch(() => null);
  if (had?.ok) return clip(await had.arrayBuffer());

  const cost = sfx ? STING_COST : text.length, spend = (n) => rpc(env, "voice_spend", { p_user: me.id, p_owner: me.owner, p_chars: n });
  const s = await spend(cost); if (!s.ok) return json({ error: "limit", why: s.why }, s.why === "no" ? 403 : 429);
  const ask = sfx ? { text, duration_seconds: 2, prompt_influence: 0.6 }
    : TAGGED.includes(b.model) ? { text, model_id: b.model } : { text, model_id: b.model, voice_settings: { stability: 0.4, similarity_boost: 0.8, style: 0.35 } };
  let bytes = null;
  try {
    const r = await get(`${XI}/${sfx ? "sound-generation" : `text-to-speech/${b.voice}`}?output_format=mp3_44100_64`, { method: "POST", headers: { "xi-api-key": env.voice, "content-type": "application/json", accept: "audio/mpeg" }, body: JSON.stringify(ask) }, 25000);
    if (r.ok) bytes = await r.arrayBuffer();
  } catch { /* no answer */ }
  if (!bytes) { await spend(-cost).catch(() => {}); return json({ error: "voice" }, 502); }
  await keep(env, path, bytes);
  return clip(bytes, s.used);
});

export const PUT = signedIn(async (request, env, me) => {
  if (!me.owner) return json({ error: "only the site's owner can do that" }, 403);
  const b = await request.json().catch(() => ({})), num = (x) => (Number.isInteger(x) && x >= 0 && x <= 1e6 ? x : null);
  const party = /^[0-9a-f-]{36}$/i.test(b?.party || "") ? b.party : null;
  await rpc(env, "voice_share", { p_owner: me.id, p_party: party, p_on: !!b?.on, p_person: num(b?.person), p_total: num(b?.total) });
  return json(await state(env, me));
});
