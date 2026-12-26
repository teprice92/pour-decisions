import { supabaseEnv } from "./_env.mjs";
// Tells the page which database to use. Without settings the page works as before, with nothing online.
export function GET() {
  const { url, key, error } = supabaseEnv();
  return Response.json(error ? { off: error } : { url, key }, { headers: { "cache-control": "no-store" } });
}
