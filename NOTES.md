# Signed-in widget and multi-device writing

Branch `multi-device-write`, from `main` 4ff53c1. **Nothing is merged, deployed or applied to a database.**

- **Part 1** lets a widget sign in with Google, find tonight's live night by itself, and show its scoreboard. Read-only.
- **Part 2** lets signed-in devices record results and links accounts to players. Built and tested, but off.

**The widget can't find a night until the deployed app announces it.** That takes a small change in the deployed branch (step 2 under Ship steps). Until then, `tonight()` answers `none`.

## Files (all new)

| File | What it is |
|---|---|
| `widget/pour-night.mjs` | Pure logic: codes and encryption, scoreboard, tonight's pick, folding events into a night |
| `widget/pour-auth.mjs` | Google sign-in (PKCE), session refresh, and the only path to the database, with an allowlist per module |
| `widget/pour-widget-client.mjs` | The read-only client (v1) |
| `widget/pour-widget-write.mjs` | The writer (Part 2), off by default |
| `widget/pour-app-bridge.mjs` | The app's half: announces nights, folds events in, grants writing. Not wired in |
| `supabase/migrations/20261227000100_pour_widget_read.sql` | Part 1 tables, policies and functions. **Not applied** |
| `supabase/migrations/20261227000200_pour_widget_write.sql` | Part 2 tables and functions. **Not applied** |
| `tests/` | Node tests, no dependencies |

`index.html`, `sw.js` and everything else are unchanged, so localStorage, the MQTT relay and live codes work as before.

## Part 1: signed-in read

1. The widget gets `{url, key}` from `/api/config`. That endpoint sends no CORS header, so fetch it from the Space's server action, not the page.
2. `beginSignIn(redirectUrl)` returns a Google sign-in URL to open in a real browser tab. `completeSignIn(callbackUrl)` finishes it. The widget gets its own session, so signing it out leaves phones signed in.
3. `tonight()`, about every 15 seconds:
   - registers the widget as a device, once per sign-in
   - lists the account's live nights (`pd_my_live_nights`)
   - takes the most recently active one that hasn't ended and was active in the last 18 hours. A started night beats one still in the lineup
   - calls the existing `live_get`, decrypts the night in the widget, and works out the scoreboard

`parties()` lists the account's parties.

The board holds: players (shots, wins, which one is you), rounds played, whose turn, the game in play, the last result, and status. Shots and wins are checked against `totals()` in `index.html`. **Put names on screen as text, never as HTML.** On an `offline` error, keep the last board and its `checkedAt`.

**Read-only is enforced in code.** The client can call five functions only: `pd_register_device`, `pd_my_parties`, `pd_my_live_nights`, `pd_events_since`, `live_get`. `live_save`, `live_extra` and `live_open` are refused for every module, the writer included. Its one database write is its own device row.

**Privacy trade-off to approve:** a live night's code is also its encryption key. To find nights without typing a code, the code has to be stored in the database (`pd_live_links.code`). Only accounts in that night can read it through the API, but anyone with admin access to the Supabase project could decrypt live nights.

## Part 2: writing and linked users

**Who is who**
- Account: the Supabase user.
- Device: one row per sign-in (`pd_devices`). A different sign-in can't act as it.
- Night membership (`pd_live_members`): publishing a night with its code adds the account. The first to publish is the owner.
- Player: `pd_player_links` says "in this night, I'm this player", one account per player. Player ids change every night, so `pd_player_aliases` also remembers the name and matches it next time. You can only link yourself.

**Writes don't overwrite each other.** Saving a whole night means the last save wins and the other is lost. Instead:
- Each change is one encrypted event added to a log (`pd_live_events`). There are three kinds: log a game, record the result of the game in play, and edit a round.
- A write says which event number it last saw. If someone else wrote first, the server answers `stale`; the client reads the new events, checks the change still makes sense, and tries again.
- Two different games logged at once both count. The same spin recorded twice, or the same round edited twice, gives the second person a `conflict`.
- Each write has an idempotency key, so a retry after a dropped connection never counts twice. Errors carry `key`; pass it back to retry later.
- A saved night carries `evSeq`, the last event folded into it. If a phone saves an older copy, the missing events are folded back in.

`live_get`'s own revision numbers aren't used: how the deployed `live_save` handles them is unknown, and the log doesn't depend on it.

**Limits**
- Phones only show widget writes once the app calls the bridge's `pull()`. Without it, only the new clients see them, and they never reach History.
- Two phones saving through `live_save` at the same moment behave as they do today. The log protects events, not those saves.
- The writer doesn't add side bets or streak bonuses, because those settings are kept per phone.
- Removing an account from a night isn't built. A code can't be un-shared either.

## Turning writing on

All of these are needed; any one missing means no writes:
1. Apply the second migration, then run this in the SQL editor: `update public.pd_write_config set enabled = true;`
2. In the app, signed in as the night's owner, allow one device for one night: `bridge.devices(linkId)`, then `bridge.allowWrite(linkId, deviceId, hours)`. It lasts 18 hours by default, 48 at most. Only a session registered as an app can do this, so a widget can't allow itself.
3. Create the writer with `createPourWriter({ auth, client, enabled: true })`.

To stop one device, call `bridge.stopWrite(linkId, deviceId)`. To stop all writing, set `enabled = false`. Signing in again or ending the night also ends that access.

## Assumptions about the deployed app (not inspected)

- `live_get(p_room, p_rev, p_xrev)` with zeros returns the current night, and `null` for an empty room. The body is taken from a plain string or a field named `body`, `state`, `p_body`, `data`, `night` or `live_get`. Anything else gives a `live_shape` error naming the fields, and `liveBody()` is the one place to fix.
- The decrypted body is `{night, ...}` or the night itself, in the shape `main` uses.
- Room and key derivation match the plan. On `main` the same derivation is checked by a test; 8-character database rooms aren't.
- Signed-in users can call `live_get`.
- Access tokens carry `session_id` (standard in Supabase).
- The party table is unknown, so the app publishes its list through `pd_publish_parties`.
- The app keeps fields it doesn't know, such as `evSeq`, when it saves a night. `main` does.
- No existing table or function is named `pd_...`. If one is, the migration stops and changes nothing.

## Tests

```
node --test tests/*.test.mjs
```

27 tests, no dependencies. To also run the real migration files on an in-process Postgres (43 tests), install PGlite outside the repo and point to it:

```
PGLITE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node --test tests/*.test.mjs
```

Not covered: a real Supabase project, real Google sign-in, a real live night, and truly simultaneous database connections (PGlite has one, so the row lock is in place but not tested under contention).

## Ship steps (each needs Taylor's OK)

1. **Reconcile the branches first.** Vercel serves 652479d from `claude/festive-archimedes-sc82gm`, 10 commits ahead of `main`. This branch is off `main`, so deploying it as is would remove sign-in, parties and database live nights. Bring these new files onto the deployed branch instead; they shouldn't conflict unless it has files at the same paths. That branch's content was flagged by an execution-risk check, so clear that up before anyone runs it.
2. **Wire in the bridge** there, signed in: `publish(S.night, code, party)` after each live save, `publishParties(list)` when parties load, and `end()` when a night ends. Keep a random UUID as `deviceId` in its own localStorage key. For Part 2, also call `pull()` on refresh and before ending a night. Bump `VERSION` in `sw.js`.
3. **Compare the assumptions** above with the real schema, then apply the first migration, ideally to a Supabase branch or test project first. `supabase db push` applies both files; the second is safe to apply, since writing stays off.
4. **Allow the widget's redirect URL:** Supabase, Authentication, URL Configuration, Redirect URLs. Add the exact address. Google's own settings don't change.
5. **Deploy** to a Vercel preview, then production.
6. **Tap test:** sign in with Google on the widget, start a throwaway live night on a signed-in phone, and check that the widget finds it and the scores match. Then try offline, ending the night, and signing out.
7. **Later, for writing:** follow "Turning writing on" for one throwaway night with two devices.

---

## Reconciliation onto the Vercel branch (widget-bridge worktree, Dec 27, 2026)

Taylor cleared processing this branch explicitly ("Proceed anyway — edit and test in that
worktree") after the execution-risk flag was explained. Branches stay separate by design:
GitHub Pages publishes `main`, Vercel publishes `claude/festive-archimedes-sc82gm`. Nothing
here merges them, and nothing is pushed, PR'd, merged, or deployed.

### What is in place now

- Copied in, new files only: `widget/*.mjs` (5), both widget migrations, widget tests
  (renamed `tests/widget-client.test.mjs`, `tests/widget-night.test.mjs`,
  `tests/helpers/widget-*.mjs` — the festive branch already has `tests/night.test.mjs`).
- Bridge wired in `index.html` (search "Widget bridge"): `bridgePublish()` after every
  successful live save, room open, and join; `bridgePublishParties()` when the party list
  loads/changes; `bridgeEnd()` when a night ends here, another phone ends it, or a closing
  save lands; `bridgePull()` on live refresh (throttled 15 s) and once, bounded to 2 s,
  before `endNight()` runs. Device id is a random UUID in its own `pd.widgetDevice`
  localStorage key. Every bridge call is silent on failure, so before the widget migration
  is applied the app behaves exactly as today.
- `sw.js` VERSION v18 → v19; bridge modules added to the shell cache list.
- Client adapted to the real schema: parties from deployed `my_parties()`; tonight's party
  room read directly from `public.live` (party_id, code, playing, updated_at) like the app's
  own `liveLook()`, via an allowlisted table-read in `pour-auth.mjs` (`selectFor(["live"])`).
  `tonight()` merges party rooms with pd links by room (link id/events/player claim kept,
  freshest activity wins) and tolerates either side failing — party auto-pickup works
  **before** migration 1 is applied; personal nights and the event log need it.
- Read-only still enforced: `live_save`/`live_extra`/`live_open` refused for every module;
  write still off by default (three switches, see "Turning writing on").
- Parity fix found by the tests against this branch: `advanceTurn()`/`turnIndex()` here skip
  players who are `out`; `pour-night.mjs` fold + scoreboard turn now do the same.

### Which path covers which night

| Night | Found by widget via | Needs migration 1? |
|---|---|---|
| Party night (started) | `public.live` row (code stored, members-only RLS) | No |
| Personal live night (code shared by hand) | bridge `publish()` → `pd_live_links` | Yes |
| Widget-written events (Part 2) | `pd_live_events` + bridge `pull()` in the app | Yes (+ migration 2 + grants) |

### Tests

- Widget tests: `node --test tests/widget-client.test.mjs tests/widget-night.test.mjs`
  → **28/28 pass** (includes a new party-night-through-`public.live` test: found with no
  publish and no pd link, party name resolved, stranger sees nothing). The pg/PGlite suite
  is skipped unless `PGLITE` is set; its stub now models `public.live` + `my_parties()` and
  runs only the `2026*` widget migrations.
- Festive browser tests (cloud/layout/night/sync, Playwright, after `npm ci` in `tests/`
  + `npx playwright install chromium`): **77/77 pass** — the bridge wiring breaks nothing.
  Combined with the widget tests, `node --test tests/*.test.mjs` is 105 tests, all passing
  (pg suite skipped without PGLITE).

### Still needs Taylor (in order)

1. **Apply migration 1** (personal nights + device registry; party auto-pickup does not
   wait for this): Supabase dashboard → SQL Editor → New query → paste
   `supabase/migrations/20261227000100_pour_widget_read.sql` → Run. Ideally on a
   Supabase branch/test project first. Migration 2
   (`20261227000200_pour_widget_write.sql`) is safe to apply at the same time; writing
   stays off until all three switches in "Turning writing on" are flipped.
   Note: the Supabase project is the one linked from Vercel Storage; do not run these
   against a different project.
2. **Hub redirect URL** (only if the Hub is changed from paste-back to a direct redirect):
   Supabase → Authentication → URL Configuration → Redirect URLs → add the Hub's exact
   address. Site URL stays `https://pour-decisions-sepia.vercel.app/` (docs/hosting.md
   step 3.5). The current Hub paste-back flow needs no change here.
3. **Deploy**: push this branch/worktree to `claude/festive-archimedes-sc82gm` only on
   Taylor's word → Vercel preview first, check `/api/config` and a signed-in party night,
   then production. GitHub Pages/`main` untouched. Phones pick up sw.js v19 on next load.
4. **Tap-test auto-pickup**: link Google in the Pour Decisions Hub; on a signed-in phone
   start a throwaway party live night (live sync itself already proven Dec 26–27); confirm
   the Hub finds it with no code pasted and scores match; record a round on the phone and
   watch the Hub refresh (~15 s); end the night and confirm the Hub clears; sign the Hub
   out and confirm phones stay signed in.
5. **Later, writing**: follow "Turning writing on" for one throwaway night, two devices.

### Privacy note, updated

Storing the live code (= encryption key) server-side already happens for party rooms in
the deployed design (`public.live.code`, members-only). Migration 1 extends the same
trade-off to personal nights in `pd_live_links.code`. Only night members read it via the
API; Supabase project admins could decrypt those nights.
