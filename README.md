# Pour Decisions

A bet list app for drink nights. Everyone picks their games, you take turns spinning the wheel to see what gets played next, and the app keeps score of who won and who drank.

Open `index.html` in any browser. No install or build step. Live at https://pour-decisions-sepia.vercel.app/ with sign-in and online backup. The original, without them, is at https://teprice92.github.io/pour-decisions/ once GitHub Pages is on (Settings → Pages → Deploy from a branch → `main` / root).

## How a night works

1. **Lineup**: add players and have each one pick 10 games (the number is adjustable). Shuffle the turn order if you like. Games you've played before show up in a library you can tap to fill in lists instead of typing.
2. **Spin**: the player whose turn it is spins the wheel. The default **Big wheel** is a Price is Right style drum where every game name runs the full width, so long titles fit. Switch to **Round wheel** under the wheel if you prefer the classic look. Choose whether the wheel holds everyone's remaining games or only the spinner's. Already played a game off the wheel? Tap **Log a game** (in the header, or next to the Spin button) at any time, even in the middle of a round. Pick the game, the winner, and the shots, and it's saved right away. The wheel, the round in progress, and whose turn it is stay exactly as they were.
   The same game can go on a list more than once, and **↺ Play again** in tonight's rounds puts a played game back on the wheel.
3. **Record**: pick the winner (or tie), set the shots on the line (¼, ½, ¾, 1, 1½, 2, 3, or any quarter amount), and fine-tune who drinks and how much. Turn on **Winner drinks half** to have the winner pour half of what's on the line. Hit **Pour it** and the shot glass fills up.
4. **Shots**: the shot board shows each player's glass, total shots, and wins. Penalty buttons add ¼, ½, or 1 shot at any time.
5. **History**: wrap up the night to save it. Pick **End night, same games & players** to go straight back to a full wheel with the same lineup, **keep crew** to keep the players and pick new games, or **new crew** to start over. The hall of fame tracks wins and shots across every night, matched by player name. **Game history** lists every game you've played, how many times, and who won it, and each past night shows its games in order with the winner.

## Games tab

A catalog of about 87,000 games across 27 consoles, including single-player one-offs as well as party games.

- **Complete libraries** for Atari 2600, NES, SNES, N64, GameCube, Wii, Wii U, Switch, Switch 2, Game Boy, Game Boy Color, Game Boy Advance, DS, Genesis, Dreamcast, PlayStation 1–5, Xbox, and Xbox 360. PS4 (about 14,000 games) and PS5 (about 9,100) come from the PlayStation Store's own title lists. The PS5 list is native PS5 games only, so play PS4 games on a PS5 from the PS4 list.
- **Xbox One** (about 3,000 games) comes from Wikipedia's list of Xbox One games, plus well-known games it was missing that were added by hand. Single-player games show 1 player, and well-known couch games show their player count.
- **Hand-made lists** of well-known games for Xbox Series X|S (about 150) and PC (about 200), with player counts. There's no Xbox Series or Steam game database this app can use, so these were entered by hand. They aren't every game, and the Games tab says so. Xbox One games also play on Series X|S.
- **Hand-picked party lists** for arcade and cards & party games. For anything missing, use **Not listed? Type any game**.
- **🎉 Party friendly only** narrows any console to the multiplayer, bet-friendly picks.
- **🇺🇸 US releases only** hides Japan-only and Europe-only games.
- **Players** filters by max player count (1 player, 2+, 3+, 4+), and each game shows its count where the data has one. Every 🎉 party pick has a count: the number who can play on one console, or an online count for online-only games like Among Us. Beyond those, counts come from the databases for Atari 2600, NES, SNES, N64, Game Boy, Game Boy Color, Game Boy Advance, Genesis, and Switch, from Wikipedia for single-player Xbox One games, and from the hand-made Xbox One, Xbox Series X|S, and PC lists.
- **Your own tags**: tap ⭐ on any game to favorite it, and 🎉 to mark it as a party game or unmark a built-in one. **⭐ Favorites only** shows just your favorites, which also sort to the top of every list. Tags are included in backups.
- **Show all** lists every matching game at once. **Show more** pages through 300 at a time.

A link ending in `#games=ps2` opens this tab on that console (the id is the file name in `catalog/`). The Games button in [Pixel Portal](https://github.com/teprice92/pixel-portal) uses it to open the console that's on.

Search across every console, tap **+ Add** to put a game on a player's list, or fill their empty slots at random. Each console's list loads the first time you open it. The installed app saves them all in the background so the catalog works offline.

The complete lists and player counts come from the [No-Intro](https://no-intro.org) and [Redump](http://redump.org) databases (via [libretro-database](https://github.com/libretro/libretro-database)) [titledb](https://github.com/blawar/titledb) for Switch and Switch 2, [PlayStation-Titles](https://github.com/andshrew/PlayStation-Titles) (PS Store title lists) for PS4 and PS5, and Wikipedia's list of Xbox One games (saved in `tools/sources/xbox_one_games.csv`) for Xbox One. A PS4 or PS5 game counts as a US release when it has a US store listing. The Switch 2 list covers the eShop data plus well-known releases it's missing, so it may lag behind brand-new games. Betas, demos, prototypes, regional duplicates, cheat discs (Action Replay, GameShark), magazine and demo discs, DLC packs, store-only extras (themes, avatars, soundtracks, art packs, bonuses), streaming and TV apps, and listings that were never on sale are removed, and ALL-CAPS store names are tidied. To refresh them, run `tools/build_catalog.py` on fresh copies of those files.

## Party features

- **Wild slices**: special slices on the wheel, such as Double or nothing, Everyone drinks, Spinner picks, Reverse, and Waterfall. In Settings you can choose how many show up each round (0 to 3), read what each one does, and switch individual ones on or off.
- **Side bets**: before you record a game, anyone can bet on who wins. Wrong guesses drink the stake, and right guesses hand it out.
- **Rivalries and grudge matches**: when someone keeps beating the same person, the app points it out. One tap makes the next game a grudge match where the loser drinks double.
- **Streaks**: three wins in a row puts you "on fire" 🔥. Whoever breaks a streak of 3 or more makes the streak holder drink a bonus.
- **Water rounds**: a 💧 reminder every few shots for each player. Set it in Settings.
- **Finale bracket**: under Shots → Finale bracket, the top players by tonight's wins play a knockout. The loser of each match drinks.
- **Night recap**: MVP, most shots, biggest upset, most played game, and a funny title for each player. Share it as an image or copy it as text. It also pops up when you wrap up a night.
- **Trophy case**: achievements that carry across every night, like Hat trick, Untouchable, Perfect night, Console warrior, and Champion. "How to earn each trophy" explains every one, and tapping a trophy shows what it takes.
- **Avatars and colors**: tap a player's circle in the Lineup to give them an emoji and a color. There's also a custom drawn husky avatar (black and white fur, blue eyes), which shows on the wheel next to that player's games.
- **TV mode**: a big-screen layout with the wheel and a live shot board. Use it on a laptop hooked to the TV, or mirror your phone.
- **Share the app**: **📤 Share** in the header (also in History when you're using the installed app) opens a card in your current theme with a QR code friends can scan across the table, a **Send to friends** button for your phone's share sheet, and **Copy link**. The invite message changes with the theme. It always links to the website, even from the installed app.
- **Live sync (several phones, one night)**: tap **📡 Sync** in the header, then **Start a shared night**, and send the code or invite link to the others. Phones that join see the same lineup, wheel, rounds, shots, lineups and house rules, and when someone records a game every phone shows the pour. Updates go through a free public relay and are encrypted with the code, so the relay can't read them. Photos, settings, themes and what's playing stay on each phone. Anyone can record: changes made at the same moment are combined, and rounds added while a phone was offline join in when it's back. If two phones change the very same thing, the later one counts, and the same wheel game recorded twice counts once. Phones reconnect by themselves, and when one phone ends the night the others save it to History too. With **Share past nights too** on (the default), the phones also merge their whole History, so Stats and past recaps match on both; deleting a night removes it on both. Untick it on a phone to keep its History to itself. With **Share music links too** on (also the default), each theme's Spotify and YouTube links get merged between the phones. Player nicknames (Lineup tab) are part of the night, so they sync too, and the announcer sometimes calls players by one of them.
- **Sit out**: someone leaving early, arriving late or taking a break? Tap **Sit out** on their card (Lineup or Shots). They're skipped for turns and drinks and their games leave the wheel, but their wins and shots stay. **Back in** returns them any time. Removing a player instead also removes their record for the night.
- **Screen stays on**: during a night the screen doesn't lock, until nobody has touched the phone for 10 minutes. TV mode keeps it on the whole time. Turn it off in Settings.
- **Take shots off**: each player's card on the Shots tab has **−¼ −½ −1** buttons under the penalty buttons. They take shots off right away, with no pour, and show up as "Shots taken off" in tonight's rounds. Totals can go below zero, for example to bank a shot.
- **Undo a shot**: on the Shots tab, **↩ Undo shot** on a player's card takes back their most recent shot (tap again to confirm). It works for games, penalties and wild slices.
- **End the night**: **🏁 End night** in the header (or **🏁 End the night** on the Shots tab) saves tonight to History, shows the recap, and starts the next night with the same games and players, the same crew, or a new crew.
- **"Previously on…"**: when you start a night, a recap card of the last night pops up and the announcer reads it: games and shots, the MVP, who drank the most, the game that kept coming up, and the all-time leader. Turn it off in Settings.
- **Player glasses and lines**: on the Lineup tab, open **Glass and announcer lines** on a player's card to give them their own painted shot glass (it follows them across themes) and their own win and drink lines for the announcer.
- **Moving backgrounds and sloshing drinks**: painted backgrounds drift slowly with floating motes, and the drink sloshes in the glass as it pours. Tilt your phone and the drinks stay level, sloshing if you tilt fast (iPhones ask for motion access on the first tap; **Tilt the drinks** in Settings turns it off). All of it stops if your phone asks for reduced motion, and **Moving backgrounds** can be turned off in Settings.
- **Sound stingers**: with an ElevenLabs key, tick **Sound stingers** in the ElevenLabs settings for short theme-style sound effects on wins, penalties, and big pours. Each theme makes its three once (about 120 credits each, counted against the phone's limit) and saves them.
- **Mini-games**: when the wheel lands on a game with mini-games, modes, or boards, the result card lists them. Tap one, or tap **🎲 Pick one** to let the app choose (the announcer calls it). The pick is saved with the round and shows in the round log. Built-in lists cover Wii Sports, Wii Sports Resort, Nintendo Switch Sports, Kinect Sports, Nintendo Land, Mario Party Superstars, Super Mario Party, Mario Kart (64, Wii, 8 Deluxe, World), Super Smash Bros., GoldenEye 007, Rocket League, and Halo. For any other game, tap **＋ Add mini-games** (or **Edit list**) and type them one per line; your list is remembered on that phone.
- **Player photos**: on the Lineup tab, tap a player's icon and choose **📷 Use a photo**. An **Adjust photo** step lets you zoom (slider, pinch, or mouse wheel), drag the photo into place, and rotate it inside a circle before **Use this photo**. Tap **✎ Adjust** next to a set photo to change the framing later: the original is kept on that phone, so you can zoom back out without losing quality (another synced phone can still adjust, but only within the saved circle). The circle is used everywhere the icon shows, including on the wheel and the shot board. It syncs with the night and carries into the next night; past nights keep the emoji instead, to save space. Picking an emoji or **Remove photo** takes it off.
- **Automatic backups**: every time a night starts or ends, a full backup is saved on the phone (the last 10 are kept). History → Backup lists them with **Restore** (adds back anything missing) and **⬇** to download one. Tick **Also download a backup file each time** to also save a file to Downloads/Files, which stays safe even if the browser clears the app's data. The app also asks the browser to keep its storage.
- **Edit any round**: on the Spin tab, every round in **Tonight's rounds** has **✎ Edit**. Change the game name, the winner, or who drank and how much, or delete the round. Edits fix the record only: nothing pours again and the turn order stays put. **Undo last** still works for the most recent round.
- **History filters**: above Game history, pick a **Game** and/or **Who won** to narrow the game table and the past nights to just those games. Open a night to see only its matching games. **Clear filters** resets both.
- **Send tonight to another phone**: History → Send tonight makes a link that opens the night on another phone. It's a copy, so the two phones don't stay in sync.
- **Everyone spins first**: switch **Spin mode** under the wheel to **Everyone spins first**. Each player spins in turn, and each spin goes into **This round's games** instead of being played right away. Those games come off the wheel. Then set the play order with ↑ and ↓ (or 🎲 shuffle it), put a game back with ✕, and tap **Play them in this order**. The games come up one after another and you record each one as usual. Tapped the wrong order? **↕ Wrong order? Change it** on the current game (or **↕ Change the order** under the lineup) puts that game back in the list so you can reorder what's left, then **Carry on in this order**. No spinning happens while you do it, and games already recorded stay put. When the lineup is done, everyone spins again. **Undo last** works inside a round too. The mode you pick stays on for the next nights, and it's saved to your account when you're signed in.
- **Choose who spins**: on the Spin tab, tap any player's name in the turn order to make them the next spinner. That way any player's game can go first, with two players or more. Turns carry on around the table from there.
- **Pick a game**: next to the spin button, **Pick a game** lists everything on the wheel, with a search box for long lists. Tap a game to play it without spinning. The player whose turn it is counts as the spinner.
- **Undo a wrong winner**: **Undo last** in Tonight's rounds puts a spun game straight back up with the same spinner, so you can record the right winner without spinning again.
- **House rules card**: the Spin tab has a 📜 House rules card. Tap **Edit** to write your own rules or add ideas like "Phones face down" and "Thumb master", and set what breaking each one costs (¼, ½, or 1). During the night, tap **Broke it** and then pick the player. It pours their penalty and logs it in tonight's rounds. Rules stay for every night until you change them.
- **Announcer**: the **🎙️ On/Off** button in the header mutes or unmutes it from any tab.
- **Announcer settings**: switch it on in History → Settings and the app calls out each spin, who drinks and how much, new trophies, and whose turn it is. It uses your browser's built-in voices, and you can pick one. Each theme changes the pitch and speed, so Mortal Kombat booms and Mario Kart squeaks.
- **ElevenLabs voices (optional)**: for lifelike announcer voices, paste your own ElevenLabs API key under History → Settings → ✨ ElevenLabs voices. Each theme gets a matching voice: a husky villain for Ganondorf and Akatsuki, a fierce warrior for Halo, a hyped announcer for Dragon Ball Z and the racing themes, a bright sassy voice for Wind Waker and Twilight Princess, and so on. You can also pick any voice for each theme. Your ElevenLabs voice library loads when you save the key, and you can add any voice by its ID under **Add more voices**. **Quality** picks the model: **v4** (the default and most expressive), v3, Multilingual v2, Turbo v2.5, or Flash v2.5 (fewest credits). On v4 and v3, each theme performs its lines with audio tags, like a deep dramatic voice for Ganondorf, mischievous for Midna, and shouting for Dragon Ball Z. They use about twice the credits of Flash or Turbo. To keep your credits safe:
- **Two announcers**: the GTA 6 theme has a Southern guy and a Latina who take turns, line by line, when one voice of each kind (Hank Turner or Boone, Lilith or Olivia) is in your ElevenLabs voices. Picking a voice for the theme by hand turns that off.
- **Shared voices**: on the hosted site, its owner can share their ElevenLabs voices with whole parties under **History → Settings → 🎁 Share your voices**, with a monthly limit for each friend and one for everyone together. Friends just sign in. The key stays on the server, and a line someone has already heard costs nothing again.
  - The key is saved only on that phone, in its own storage. It's never synced, backed up, or put in a shared link.
  - Make the key on elevenlabs.io with only Text to Speech allowed and a credit limit on the key.
  - Set a monthly character limit for the phone. Past it, the phone's own voice takes over.
  - Every spoken line is saved on the phone, so a repeated line costs nothing.
  - Offline, or if the key stops working, the phone's own voice takes over automatically.
- **Game controllers**: plug in or pair an Xbox, PlayStation, or Switch Pro controller and press a button. A spins (or presses the highlighted button), B backs out, the D-pad or left stick moves between buttons, LB/RB switch tabs, X logs a game, Y opens Chaos roll, Start spins, and View/Select toggles TV mode. Controllers that support rumble shake on spins, pours, and trophies.
- **Vibration**: Android phones buzz on each wheel tick, when the wheel lands, during pours, and for trophies. iPhones don't allow websites to vibrate. You can turn it off in Settings.
- **Confetti and trophy celebrations**: winners get a burst of confetti in the theme's own shapes, like PlayStation face buttons, card suits, Zelda triangles, sakura petals, Minecraft pixels, bats, and beer mugs. New trophies and the finale champion get a full-screen card named for the theme ("Achievement unlocked", "Flawless victory", "Mission passed! Respect +"), with a fanfare. You can turn confetti off in Settings, and it's skipped if your device asks for reduced motion.
- **Theme sound packs**: many themes have their own sounds, like the Zelda secret jingle, the Mario coin, a lightsaber hum, and the Metal Gear alert.

## Stats and bragging rights

The **Stats** tab starts with **Tonight's scoreboard**. It shows games played, shots poured, shots per game, ties, penalty shots, and how long you've been playing. A table lists each player's wins, games played, win rate, shots, penalty shots, best win streak, and side bets won. Highlights call out the leader, who's poured the most, the best streak, the biggest single pour, the most played game, and tonight's rivalry. Wins tonight and Shots tonight bar charts sit below it. **Tonight by game** lists each game you've played with every player's win–loss record in it.

Under that, the all-time stats add up every night saved in History, plus tonight's:

- **Shots per night** for each player as a line chart (hover or tap for the numbers), and **all-time wins** as bars. Every chart has a **Table** button.
- **Player cards**: nights, games, wins, win rate, total shots, and shots per night. Each card also shows the player's **nemesis** (who beats them most), their **favorite victim**, their best and toughest games, and their win rate by console.
- **Game rankings**: every game has its own rating. Everyone starts at 1000, and beating someone takes points from them, more if they were rated higher. Pick a game to see its leaderboard, and **Champions by game** shows who's on top of each one.
- **Round photos**: tap **📷 Photo** on any recorded round to attach a picture. Photos show in the round log, the night recap, and History. They're shrunk and stored in this browser (IndexedDB), and they aren't included in backups or send-a-night links.

## Settings

Under **History → Settings** you can set the default shots on the line, whether the winner drinks half by default, the number of wild slices, the side bet stake, the streak-breaker bonus, and how often water rounds come up.

## Chaos roll

The **Chaos roll** button in the header opens a random number picker you can use any time for alterations, tiebreaks, or punishments. Set a min and max and roll it as a wheel, a coin, or a die.

## Themes

Xbox, PlayStation, Metal Gear, Card night, Nintendo, Castlevania, Zelda, Halo, Pokémon, Synthwave, Street Fighter, Minecraft, Fallout, Mario Kart, Mortal Kombat, Skyrim, GTA, Among Us, Dive Bar, Star Wars, Sakura, Cruise, Pride, Wedding, Policenauts, Naruto, Akatsuki, Kitsune, Formula One, McLaren Papaya, Ganondorf, Temple of Time, Ocarina, Majora's Mask, Wind Waker, Twilight Princess, Dark Hyrule, Dragon Ball Z, Spider-Man, GTA 6, 007, and Lord of the Rings. Each one changes the colors, fonts, wheel, liquid in the shot glass, and the lines the app says to you. Every built-in theme also has its own painted background, shot glass, and logo, made with Higgsfield, in `img/themes/`, `img/glass/` and `img/logo/`. The liquid still pours and fills inside each painted glass. Themes you build get the same art: in the theme builder's **Painted art** section, pick any theme's background, shot glass and logo (a new theme starts with the art of the theme it copies), or use your own photo for the background. Your photo stays on that phone. Each phone downloads a theme's picture (about 50 KB) the first time it opens that theme.

**Build your own theme:** pick **＋ Build your own…** in the theme menu, or **History → Your themes → Build a theme**. Start from any built-in theme or tap **🎲 Surprise me**, then choose the background, card, text, button, and drink colors, the six wheel slice colors, a background pattern, the corner roundness, heading and body fonts, ALL CAPS headings, the spin button word, what the app says when the wheel lands, your own pour lines, and which built-in theme's music and sounds to borrow. The whole app shows your changes as you make them. Cancel puts everything back. It warns you if text would be hard to read. Your themes appear under "Your themes" in the theme menu, and you can edit or delete them from History. They're saved in this browser and included in backups.

## Music

Tap **♪ Music** in the header to turn on background music. Each theme has its own original loop in its style: chiptune for the Nintendo themes, gothic for Castlevania, slow synth pads for Halo and Skyrim, a 90s city-pop groove for Policenauts, a fast taiko-style beat in a Japanese scale for Naruto, a slow, ominous loop for Akatsuki, a soft shrine loop for Kitsune, a driving race-day synth for Formula One and an upbeat one for McLaren Papaya, a slow pipe-organ dirge for Ganondorf, a hushed choir for Temple of Time, an ocarina waltz for Ocarina, a frantic final-night loop for Majora's Mask (ending the night there shows "Dawn of the Final Day"), a sea shanty for Wind Waker, an eerie Twilight loop for Twilight Princess, a moody nighttime overworld for Dark Hyrule, a fast anime-rock loop for Dragon Ball Z, and so on. The loops are generated in the browser, so they work offline and there's nothing to download. Set the volume under History → Settings.

**Your own music:** under History → Settings → *Your own music*, paste a Spotify, YouTube, or YouTube Music link (song, album, or playlist) for any theme, or for all themes. That theme then plays it in a small player in the corner instead of the built-in loop. A theme can hold several links (give each a name when you add it, or tap a saved link's name to rename it later; names sync too): pick which one plays, reorder them with ▲ ▼, and tick **Play them in this order** to move to the next one after each game. The ⏭ button on the player skips to the theme's next link. Links are saved on this phone and shared with live-synced phones when **Share music links too** is on; the choice of which plays and the order stay per phone. Everything loops: YouTube songs and playlists repeat, and Spotify links start over from the top when they finish. Spotify plays 30-second previews unless you're logged in to Spotify in that browser, and phones usually need one tap on play inside the player. The players only work on the hosted site, not in the Claude preview. Music gets quieter during pours and pauses when the app is in the background.

## Saving

Everything is saved automatically in the browser you use (localStorage). Use **History → Backup** to copy or download a backup and restore it on another device. A backup holds every night, your tags, themes, mini-game lists and music links. On a phone with no nights of its own, it also brings your house rules and game settings. Photos and the ElevenLabs key stay on the phone. If a phone runs out of storage, the app warns you instead of losing the night quietly.

### Online backup

When the app is hosted on Vercel with a database, **History → ☁️ Online backup** lets you sign in with Google. Every past night is then saved to your account and shows up on any phone you sign in on, even if the phones are never on at the same time. Nights deleted on one phone are deleted on the others, and **Deleted nights** brings them back. You don't need an account to play, and it all still works offline. On GitHub Pages the panel doesn't appear. Setup is in [docs/hosting.md](docs/hosting.md).

Your settings are saved to your account too: game settings, house rules for nights outside a party, favorites and party tags, custom themes, mini-game lists and music links. Changes made on two phones are combined. The theme, wheel style, music and sound switches are copied to a new phone once, and after that each phone keeps its own. The ElevenLabs key, photos, tilt, the browser voice, live sync and backup-file switches stay on each phone.

### Parties

A party is a group you play with. Signed-in members share its past nights, stats, trophies and house rules, and nobody else sees them. You can be in several.

- **Play live:** when a night that's set to a party starts, it goes live by itself. Members who open the app are offered **Join tonight's game**, with no code to type. Changes go through the site's database, so phones don't have to be on at the same time, and changes made offline are combined later. Friends without an account can join with the code under **📡 Sync**. When someone ends the night, it's saved in everyone's History.
- **Make one** under **History → ☁️ Online backup → ＋ New party** or on the Lineup tab, then **Send an invite**. Anyone with the link can join after signing in. The party's owner can tap **New invite link** to cancel the old one; members stay.
- **Add past nights:** tick who's in the party and the app picks the nights they played. Check the list before adding. A night two members both have is only counted once.
- **Tonight:** choose **Party tonight** on the Lineup tab. The party's house rules come in, and its last crew too if the lineup is empty. The night is saved to that party when it ends. Friends without an account can still join a night with a live sync code.
- **Which player are you?** Tick every name you've played under, and those stats are added together.
- **Nights from**, on Stats and History, picks which party you're looking at.
- Any member can move or delete a party's nights, and deleted ones can be brought back. Live sync only passes on past nights from tonight's party.

## Install on your phone

Pour Decisions is a progressive web app, so you can install it from the live site and it works offline.

- **iPhone (Safari):** open the site, tap Share, then **Add to Home Screen**.
- **Android (Chrome):** open the site and tap **Install app** in History → Phone app, or use the browser menu's **Install app**.

When you're online, the app always loads the newest version from the site. Offline, it opens the last version it saved, with all themes and fonts.

On iPhone, the home screen app keeps its own saved data, separate from Safari. To bring nights you tracked in Safari over to the app, use **History → Backup → Copy backup** in Safari, then **Restore** in the app.

When you change the list of app files (new icons and so on), bump `VERSION` in `sw.js`. When you rebuild `catalog/*.json`, bump `CATALOG_REV` in both `index.html` and `sw.js` so phones fetch the new lists instead of a saved copy. Changes to `index.html` don't need a bump.

## Tests

The app needs no build step, but there are browser tests in `tests/` (Node 20 or newer):

```
cd tests && npm install && npm run setup && npm test
```

`sh supabase/tests/run.sh` checks the database rules on a local Postgres.

They cover online backup, recording and scoring, sitting out, links and backups, every tab on phone and desktop, offline use, and live sync between two phones through a relay that runs on your computer. `npm run fuzz` has three synced phones do random things at once and checks they end up the same. `npm run fuzz -- 25 db` does that through the database on a bad connection. Set `PD_CHROME` to use a Chromium you already have.
