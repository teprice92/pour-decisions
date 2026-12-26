# Hosting on Vercel with a database

You need free accounts on Vercel, Supabase and Google Cloud. Menu names may differ slightly from what's written here.

## 1. Database (supabase.com)

1. Create a new project. Pick a region near you and save the database password somewhere safe. The app doesn't need it.
2. Open **SQL Editor**, paste all of [`supabase/migrations/0001_history.sql`](../supabase/migrations/0001_history.sql), and tap **Run**. Run it only once.
3. In the project's API settings, copy the **Project URL** and the **publishable** key (starts with `sb_publishable_`). Never use the secret key here.

## 2. Site (vercel.com)

1. **Add New → Project**, then import the `pour-decisions` repository. Leave the build settings alone.
2. Under **Environment Variables**, add these for both Production and Preview:
   - `SUPABASE_URL`: the Project URL
   - `SUPABASE_PUBLISHABLE_KEY`: the publishable key
   - `CRON_SECRET`: any long random text
3. Deploy. If you add or change variables later, redeploy so they take effect.
4. Open `/api/config` on the site. It should show your URL and publishable key. If it says `off`, it also says what's missing.

The version on `main` is the live site. Other branches get their own test address, listed under **Deployments**.

## 3. Google sign-in

1. In Supabase, open **Authentication → Sign In / Providers → Google** and copy the **Callback URL**.
2. In [Google Cloud](https://console.cloud.google.com), create a project and set up the OAuth consent screen (External). While it's in testing mode only the test users you list can sign in, so publish it before friends use it.
3. Create an **OAuth client ID** of type **Web application**, with the Supabase callback URL as an **Authorized redirect URI**.
4. Paste the client ID and secret into Supabase's Google page and turn the provider on.
5. In Supabase, open **Authentication → URL Configuration**. Set **Site URL** to your Vercel address, and add that address followed by `/**` under **Redirect URLs**. Add each test address you want to sign in on the same way.

## Check it

Open the site, go to **History → ☁️ Online backup** and sign in. It should count your past nights as saved online, and they should appear under **Table Editor → nights** in Supabase.

The new address starts with empty storage, because browsers keep each site's data apart. To bring nights over for now, use **History → Backup → Copy backup** on the old site and **Restore** on the new one.
