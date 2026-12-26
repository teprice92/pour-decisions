// Supabase settings, under any of the names Supabase and its Vercel integration use.
const pick = (...names) => names.map((n) => process.env[n]).find(Boolean) || "";
// The publishable (anon) key is made to be public. A secret key would open the whole database, so it's never sent out.
function isPublic(key) {
  if (key.startsWith("sb_publishable_")) return true;
  try { return JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString()).role === "anon"; } catch { return false; }
}
export function supabaseEnv() {
  const url = pick("SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL").trim().replace(/\/+$/, "");
  const key = pick("SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY").trim();
  if (!url || !key) return { error: "SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY aren't both set" };
  if (!isPublic(key)) return { error: "SUPABASE_PUBLISHABLE_KEY isn't a publishable key" };
  return { url, key };
}
