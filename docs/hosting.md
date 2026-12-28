# Hosting on Vercel with a database

You need free accounts on Vercel and Google Cloud. The database (Supabase) is created from inside Vercel, which fills in its settings for you. Menu names may differ slightly from what's written here.

## 1. Site (vercel.com)

1. **Add New → Project**, then import the `pour-decisions` repository. Leave the build settings alone and deploy.

2. Vercel publishes `main` unless told otherwise, and `main` is the original app on GitHub Pages, without sign-in. Open **Settings → Environments → Production → Branch Tracking**, change the branch to `claude/festive-archimedes-sc82gm`, and save. GitHub Pages keeps publishing `main`, so the original site isn't affected.
3. Changing the branch doesn't publish it by itself. Use **Create Deployment** in the menu on the **Deployments** page and enter the same branch name. After that, every push to the branch goes live on the Vercel site.

## 2. Database (still in Vercel)

1. In the project, open **Storage**, choose **Supabase**, and create a database on the free plan in a region near you. If it asks, connect it to this project for both Production and Preview.
2. Open the new database in Supabase from there. In **SQL Editor**, paste all of [`supabase/migrations/0001_history.sql`](../supabase/migrations/0001_history.sql) and tap **Run**. Run it only once. Then do the same with every later file in that folder, in order: [`0002_settings.sql`](../supabase/migrations/0002_settings.sql) saves each person's settings, and [`0003_live.sql`](../supabase/migrations/0003_live.sql) lets a party play live on several phones, [`0004_voices.sql`](../supabase/migrations/0004_voices.sql) is for sharing voices (below), and [`0005_invite.sql`](../supabase/migrations/0005_invite.sql) lets a party's owner make a new invite link, and [`0006_voice_share_fix.sql`](../supabase/migrations/0006_voice_share_fix.sql) fixes a mistake in 0004. If you set the site up before a file was added, run just the new one.
3. Back in Vercel, go to **Deployments** and redeploy the latest production deployment, so it picks up the new settings.
4. Open `/api/config` on that address. It should show a URL and a publishable key. If it says `off`, it also says what's missing. In that case add `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` yourself under **Settings → Environment Variables**, with the values from Supabase's API settings, then redeploy. Never use the secret key for these.

## 3. Google sign-in

1. In Supabase, open **Authentication → Sign In / Providers → Google** and copy the **Callback URL**.
2. In [Google Cloud](https://console.cloud.google.com), create a project and set up the OAuth consent screen (External). While it's in testing mode only the test users you list can sign in, so publish it before friends use it.
3. Create an **OAuth client ID** of type **Web application**, with the Supabase callback URL as an **Authorized redirect URI**.
4. Paste the client ID and secret into Supabase's Google page and turn the provider on.
5. In Supabase, open **Authentication → URL Configuration**. Set **Site URL** to your main Vercel address (under **Domains**, not the long one of a single deployment), and add that address followed by `/**` under **Redirect URLs**. Add each test address you want to sign in on the same way.

## 4. Shared ElevenLabs voices (optional)

Members of the parties you choose can then use your voices, without ever seeing your key.

1. Run [`0004_voices.sql`](../supabase/migrations/0004_voices.sql) in Supabase's SQL Editor, and [`0006_voice_share_fix.sql`](../supabase/migrations/0006_voice_share_fix.sql) after 0005.
2. On elevenlabs.io, make a new API key with only **Text to Speech**, **Sound Effects** and **Voices: read**, and a **credit limit**.
3. In Vercel, under **Settings → Environment Variables**, add these for Production, marked as sensitive:
   - `ELEVENLABS_API_KEY`: that key.
   - `VOICE_OWNER_EMAIL`: the Google address you sign in to the app with. Only this account can choose who gets the voices.
   - Check that `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY` is there too. If not, add `SUPABASE_SECRET_KEY` with the secret key from Supabase's API key settings. The server uses it to count usage; it's never sent to a phone.
4. Redeploy the latest production deployment.
5. In the app, sign in and go to **History → Settings → 🎁 Share your voices**. Tick the parties and set the limits.

## Check it

Open the site, go to **History → ☁️ Online backup** and sign in. It should count your past nights as saved online, and they should appear under **Table Editor → nights** in Supabase.

The new address starts with empty storage, because browsers keep each site's data apart. To bring nights over for now, use **History → Backup → Copy backup** on the old site and **Restore** on the new one.
