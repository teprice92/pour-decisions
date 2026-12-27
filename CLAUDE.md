# Pour Decisions

A bet-list drinking-night app. It's a single page (`index.html`) with a service worker (`sw.js`), and it's hosted on GitHub Pages from `main`. Everything is saved in the browser's localStorage. There is no build step for the app itself.

## Layout

- `index.html` holds all the HTML, CSS, and JS. The code between `<!--ARTIFACT-START-->` and `<!--ARTIFACT-END-->` is also published as the Claude preview, so keep the manifest and service-worker registration outside those markers.
- `sw.js` is the offline cache. Pages load network-first, and everything else (including `catalog/*.json`) is stale-while-revalidate.
- `catalog/<console>.json` holds the complete game list for each console that has one.
- `tools/build_catalog.py` rebuilds those lists from the source databases.
- `img/themes/<theme>.webp` are painted theme backgrounds (generated with Higgsfield, 688×1024 WebP around 50 KB each), shown on the fixed `#themeArt` layer behind a tint mixed from the theme's `--bg` (`html[data-skin="…"] #themeArt`). A new theme gets a picture by adding its file and one `#themeArt` rule. Each theme also has a painted shot glass (`img/glass/<theme>.webp`, transparent) and logo (`img/logo/<theme>.webp`). The liquid fills the glass's traced inside: `GLASS_ART` in `index.html` holds each glass's outline path and fill range, made by `proc_art`-style tracing of the image's alpha (rim to the top of the solid base). Regenerate that entry whenever a glass picture changes. Custom themes borrow painted art from a built-in theme (`pic`, `glassArt`, `logo` on each custom theme, defaulting to its `base`; `"none"` keeps the drawn look). `pic: "upload"` uses the owner's own photo, stored in the photo IndexedDB under `themebg_<id>` and added as a CSS rule once read, so it stays on that phone. Prompts avoid characters, logos and text. Publish them with the Claude preview as `files`.
- `CATALOG` in `index.html` lists every console. Each entry has the hand-picked party games (`party`), their player counts (`pp`), party picks that weren't released in the US (`nonus`), the full-list size (`full`), and whether the full list has player counts (`pl`).

- `api/*.mjs` are Vercel functions: `config` hands the page the Supabase URL and publishable key (never a secret one), `keepalive` is the daily cron. Vercel serves the folder as it is, with no build (`vercel.json`). GitHub Pages has no `/api`, so everything that needs it stays hidden there.
- `supabase/migrations/*.sql` is the database, run by hand in Supabase in order. Never edit one that has been run; add a new file. Phones can only read rows of parties they're in, and all writes go through functions that check membership. `sh supabase/tests/run.sh` checks the rules on a local Postgres; run it after any change there.
- `vendor/` holds the Supabase library, loaded only when someone signs in or joins a night by a database code. `docs/hosting.md` is the setup guide.

## Game catalog rules

Follow every rule here whenever you add or change games, consoles, or catalog data.

### Sources

- **Complete lists come from real databases, never from memory.** Use No-Intro and Redump DATs from `libretro/libretro-database` (`metadat/no-intro`, `metadat/redump`, `dat/` for Wii U), player counts from `metadat/maxusers`, `blawar/titledb` `US.en.json` for Switch and Switch 2, and `andshrew/PlayStation-Titles` `PS4_Titles.tsv` / `PS5_Titles.tsv` for PS4 and PS5 (put them in `<dats-dir>/psstore/`). `raw.githubusercontent.com` and `git clone` from GitHub work from cloud sessions. Wikipedia, Wikidata, the Microsoft and PlayStation stores, Steam's API, and LaunchBox do not. A source the user exports and uploads (like the Xbox One CSV) goes in `tools/sources/`.
- **Hand additions are allowed only for well-known, already released games** that a database is missing, such as `S2_EXTRA` for Switch 2. Only add a game you're confident is out, and leave out announced or unconfirmed titles. Say in your summary that hand additions come from knowledge, not a database.
- Xbox One comes from `tools/sources/xbox_one_games.csv`, an export of Wikipedia's list of Xbox One games the user provided (Wikipedia isn't reachable from cloud sessions), merged with the `xone` entries in `tools/hand_lists.json` for well-known games it misses (`wiki: 1` in `CATALOG`, which shows a "may still be missing a few" note). Only rows with a past North American release date are kept. "Single-player only" from Wikipedia sets 1 player, a hand-entered couch count wins, and bad Wikipedia names are fixed in `XB_FIX`. To refresh it, replace the CSV with a new export in the same columns.
- Xbox Series X|S and PC have no reachable database, so they use hand-made lists in `tools/hand_lists.json` (`hand: 1` in `CATALOG`). Only add well-known games you're confident are out on that platform, give a player count only when you're sure of the couch count (0 otherwise), and keep the Games tab note that says the list isn't every game. If a real source becomes reachable, switch the console to it. Arcade and Cards & party stay hand-picked party lists only. Don't present any hand-made list as complete.
- PS Store data: rows with no region or region `IP` were never on sale and are skipped. `UP`/`UB` rows mark a US release. Store names lose ™/®, edition and platform tags (`PS_EDITION`), and region tags (`PS_REGION`). Apps, themes, soundtracks, bonuses and test builds are dropped by `PS_APPS`, and odd store spellings are fixed in `PS_FIX`. The PS5 list is native PS5 titles only.

### Entry format and cleanup (all in `tools/build_catalog.py`)

- Each entry is `[title, released_in_us (1/0), max_players (0 = unknown)]`, sorted case-insensitively.
- Remove betas, protos, demos, samples, kiosk, debug, unlicensed, pirate, aftermarket, and hacks (`SKIP` for tags in parentheses, `BAD` for name patterns).
- Remove anything that isn't a game (`JUNK`): cheat devices (Action Replay, GameShark, Xploder, CodeBreaker cheat discs, "Cheats"), magazine, demo, movie, and sampler discs, firmware and updates, DLC, map, track, and song packs, season passes, test suites, streaming and video apps (Netflix, Amazon Video, Hulu, YouTube), and closed or open betas. Atari's real game "Codebreaker" must survive.
- Tidy names (`clean`, `polish`): drop region, revision, and disc tags, turn "Title, The" into "The Title", and turn `" - "` subtitles into `": "`. For No-Intro alternate titles joined with `" ~ "`, keep only the first name. Title-case ALL-CAPS store names but keep real acronyms and Roman numerals (`ACRONYM`: FIFA, NBA, NFL, II, HD, LEGO, and so on).
- Dedupe by the normalized key: lowercase, accents removed, `&` turned into "and", and only a–z and 0–9 kept. The JS `catKey` must use the same normalization. When merging variants, the game counts as US if any variant was US, and the max player count wins. Player counts are matched through the same cleaned name.
- Switch vs Switch 2: titledb entries with title IDs starting `04`, and anything named "Nintendo Switch 2 Edition", go to `switch2` only. Strip the "Nintendo Switch 2 Edition" suffix from the name. Skip Upgrade Packs, Friend's Passes, demos, and anything that isn't a base title (ID must end in `000`).

### Party picks (`CATALOG` in `index.html`)

- Every party pick needs a player count in `pp`. Use the database count when it exists, otherwise the couch count (players on one console). Use `"No"` strings such as `"15o"` for online-only games. Leave a game out rather than guess wildly.
- Use the game's US title so the US filter and player counts match, for example Jet Grind Radio rather than Jet Set Radio. Recompute `nonus` from the full list after any change, and only list picks that truly had no US release (SingStar on PS2, for example).
- Keep `full` in sync with each JSON file's length after a rebuild.

### Shipping a catalog change

1. Run `python3 -I tools/build_catalog.py <dats-dir> catalog` on fresh source files, then review the printed per-console counts.
2. **Bump `CATALOG_REV` in both `index.html` and `sw.js`**, and bump `VERSION` in `sw.js`. Without this, phones keep their old saved lists, which is how the US filter once stopped working. If you add a new console file, add it to `CATALOG_FILES` in `sw.js`.
3. Update `CATALOG` (`full`, `pp`, `nonus`, renamed picks) and the README's catalog section.

### Checks to run before pushing

Serve the folder with `python3 -m http.server` (a service worker needs http, not `file://`) and check these with Playwright:

- Search each changed console for junk ("action replay", "demo", "magazine", "netflix", "beta", "~"). It should find nothing.
- Spot-check that famous titles exist with the right US flag and player count (for example GoldenEye 007 on N64 = US, 4 players).
- Every party pick shows a 👥 count (party filter, Show all, no row without "👥").
- The US-only filter changes the count on every console with a full list, including the default All-consoles party view.
- The Players filter and Show all work, and Switch's ~19k rows render quickly.
- Upgrade path: install the previous commit, let the service worker cache it, deploy the new files, reload, and confirm the new data is used.
- Offline: after caching, go offline and confirm a console's list still loads.
- No page errors, and no horizontal scroll at a 390px width.

Run `cd tests && npm test` before every push (see the README's Tests section), and `npm run fuzz` plus `npm run fuzz -- 25 db` after any change to live sync. When you fix a bug, add a test that fails without the fix.

## Other conventions

- Anything that arrives from outside the phone (night links, sync, backups) must go through `cleanNight` / `cleanRules` before it's used, because ids, colors, emoji and numbers are put into the HTML unescaped. If you add a field that is shown without `esc()`, add it to `ID_KEYS`, `NUM_KEYS` or its own check there.
- Players sitting out have `p.out`. Use `inPlay()` for anything about who plays, drinks or wins now, `turnIndex()` / `spinner()` for whose turn it is (never `n.turn % length`), and `n.players` for records, stats and logging past games.
- In a result form, `d.man` ("in"/"out") marks a drinker ticked by hand, so it survives a change of winner or amount. Change drinkers through `tickDrinker`, `stepDrinker`, `levelDrinks` and `applyWinnerRule`.

- Saved state (`S`) must stay backward compatible. Old saves can be missing newer fields, so default them when reading.
- Avoid full re-renders on `change` or `blur` while someone may be tapping, because they swallow the next tap. Update text in place on `input` instead.
- When killing the local test server, use `pkill -f "[h]ttp.server 8765"` in its own command. A plain pattern also matches the shell running it and kills it.
- Live sync sends `S.night` and `S.houseRules` as one encrypted, retained MQTT message per change (see the "Live sync" section in `index.html`). Each message has an `id` and the `parent` it was built on; messages that crossed are three-way merged (`mergeShared`), lists by item `id`, so anything new in a list on the night needs an `id`. `Sync.canon` is the agreed night and must never be the same object as `S.night`, which is edited in place. Past nights (`S.archive`) sync separately as a gzipped, encrypted, retained `<topic>/history` message that each phone merges by night id (the copy with more rounds wins). Deletes leave the id in `S.archiveGone` so they spread too, and `S.syncHistory` (per phone, on by default) turns it off. Theme music links (`S.themeMusic`, a list per theme; old saves hold a single link object, so read it through `tmList`) sync the same way on `<topic>/music`, with removals in `S.musicGone` and `S.syncMusic` as the per-phone switch. Which link plays (`S.tmPick`), the order and the play-in-order setting (`S.tmRotate`) stay per phone. Anything new that belongs to the shared night should live on `S.night` so it syncs. Per-phone things (settings, themes, music, photos) stay outside it. To test sync, run a local relay (`aedes` and `websocket-stream` over ws) and set `localStorage` `pd.syncRelay` to `ws://localhost:<port>` and `pd.mqttSrc` to a local copy of `mqtt.min.js`.
- The ElevenLabs API key lives in `localStorage` `pd.elevenKey` and its settings in `pd.elevenCfg`. Both stay outside `S`, so they're never synced, backed up, or shared. Keep it that way. Spoken lines are cached in Cache Storage `pd-voice`, which `sw.js` must not delete on activate. ElevenLabs sound stingers (`stinger()`, off unless `pd.elevenCfg.sfx`) are cached there too as `sfx|<theme>|<event>` and count `STING_COST` against the monthly limit. Per-player extras (`p.glass`, `p.winLine`, `p.drinkLine`, `p.nicks`, and `p.pic`, a 160px JPEG data URL checked by `picOK`) live on the night's players so they sync. The phone that picked the photo keeps its original (1000px) in the photo IndexedDB under `p.picSrc` with the framing in `p.picCrop`, so **✎ Adjust** can re-frame it; a phone without that original re-frames the circle itself and clears both. Archived nights drop `p.pic`, `p.picSrc` and `p.picCrop` (`dropPics`) so storage doesn't grow; the crew carries them into the next night. Mini-game lists: `SUB_BUILTIN` in `index.html` (from knowledge, so only well-known, released games with lists you're sure of; matched by `catKey` of the title) and the owner's own lists in `S.subGames[catKey]` (per phone, override the built-in). The chosen one is `n.pending.sub`, then `round.sub`.
- Online backup (`Cloud` / `cloudSync` in `index.html`): `S.archive` stays the copy the app uses, and `cloudSync` evens it out with the `nights` table by night id. `pd.cloud` (outside `S`) keeps each night's last agreed `[rev, fingerprint]`. A night missing from a phone is fetched again; only ids in `S.archiveGone` count as deleted, and deleting only sets `deleted_at`. The sign-in session is in `pd.auth`; never sync, back up or share it. Nights from the database go through `cleanNight`. `sw.js` must never cache `/api/`.
- Live sync has two routes under the same merge code: the MQTT relay (7-character codes, for anyone not signed in) and the database (`Live` in `index.html`, the `live` table in 0003, 8-character codes ending in 4). A database save carries the rev it was built on; if it's refused, the newer night comes back and is merged. Realtime only says that something changed, so everything must also work by polling. `S.sync` is `{ code, crew, party }`; `crew` marks a party's room, which opens itself (`liveAuto`), is offered to members (`liveLook`), and is let go when the night ends (the ended night is sent as it is, and `liveEnd` files it on the other phones). `tests/fakedb.mjs` is the stand-in database for the tests.
- Settings saved to the account: `prefsSync` in `index.html` and the `settings` table (0002). `PREFS` are the same on every phone; `STARTERS` (theme, sound) only fill in a phone still on the default. A new setting in `S` that should follow the person goes in one of them with its default and a check in `cleanPref`. Never add `pd.elevenKey`, `pd.elevenCfg`, `pd.auth` or per-phone things like tilt.
- Parties: a night's party is its `party` id, on `S.night` too, and `partyOf(night)` is "" for nights in no party or one this person isn't in. Anything that reads past nights for stats must go through `nightsIn(key)`, `nightsForStats()` (the picked view) or `nightsTonight()` (tonight's party only), never `S.archive` directly, so parties don't mix and claimed names (`claimedNight`) add up. In the database every night is in one party; each person has a `personal` one for the rest. Live sync's history message only sends tonight's party's nights (`histShare`). House rules are kept per party (`S.partyRules`, swapped in `setNightParty`, synced by `partyRulesSync`). `Parties` is empty when signed out, and then everything must work as if parties didn't exist.
- Automatic backups: `backupOnStart()` runs when a night starts or ends, saving `backupJSON()` in the photo IndexedDB as `backup_<ts>` (last `AUTO_KEEP` kept, skipped when nothing changed via `S.backupSig`), and downloading a file first when `S.backupFile` is on (it must stay in the tap's call stack). Restores go through `importBackup`, which only adds.
- Commits go to `main` (GitHub Pages serves it) and end with the session's attribution lines.
