import { supabaseEnv } from "./_env.mjs";
// Run once a day by the cron in vercel.json, so Supabase doesn't pause a free project in a quiet week.
export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) return new Response("no", { status: 401 });
  const { url, key, error } = supabaseEnv();
  if (error) return Response.json({ ok: false, error }, { status: 503 });
  const r = await fetch(`${url}/rest/v1/rpc/ping`, { method: "POST", headers: { apikey: key, "content-type": "application/json" }, body: "{}" }).catch(() => null);
  return Response.json({ ok: !!r?.ok }, { status: r?.ok ? 200 : 502 });
}
