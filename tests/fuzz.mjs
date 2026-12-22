// Three phones on one night doing random things at the same time. Not part of `npm test`; run it after changing live sync:
//   npm run fuzz            (25 seconds)     npm run fuzz -- 60
// Every phone must end up with the same night, no penalty may be lost, and the relay must go quiet afterwards.
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { ROOT, serve, launch, open, saved, night, state, until } from "./helpers.mjs";

const secs = +process.argv[2] || 25;
const require = createRequire(import.meta.url), Aedes = require("aedes"), ws = require("websocket-stream");
const broker = new Aedes(), relay = http.createServer(); ws.createServer({ server: relay }, broker.handle);
await new Promise((r) => relay.listen(0, "127.0.0.1", r));
let sent = 0; broker.on("publish", (x) => { if (/\/state$/.test(x.topic)) sent++; });
const web = await serve({ "/__mqtt.js": path.join(ROOT, "tests/node_modules/mqtt/dist/mqtt.min.js") }), browser = await launch();
const phone = (s) => open(browser, web.url, s, { local: { "pd.syncRelay": `ws://localhost:${relay.address().port}`, "pd.mqttSrc": "/__mqtt.js" } });

const host = await phone(state(night(), { tab: "scores" }));
await host.click("#syncBtn"); await host.click("#syncStartBtn"); await host.waitForSelector(".sync-code");
const code = (await saved(host)).sync.code; await host.click("#closeSheet");
const phones = [host];
for (const id of ["m1", "m2"]) {
  const p = await phone(state(night({ id, started: null, sample: true })));
  await p.click("#syncBtn"); await p.fill("#syncCode", code); await p.click("#syncJoinBtn");
  await until(async () => (await saved(p)).night.id === "night1", "everyone to join"); phones.push(p);
}
const end = Date.now() + secs * 1000; let actions = 0, penalties = 0;
await Promise.all(phones.map(async (p, i) => {
  while (Date.now() < end) {
    actions++;
    const added = await p.evaluate(([r, me]) => {
      const tap = (s) => { const el = document.querySelector(s); if (el) el.click(); return el ? 1 : 0; };
      tap("#tab-scores");
      if (r < 0.6) return tap(`[data-pen="0.25"][data-pid=${me}]`);
      if (r < 0.7) { tap(`[data-sit=${me}]`); return 0; }
      tap("#tab-spin");
      if (r < 0.85) tap("#skipTurn"); else if (r < 0.95) tap("#spinBar [data-spin]"); else { tap("label:has(input[name=winner])"); tap("#recordBtn"); }
      return 0;
    }, [Math.random(), "abc"[i]]);
    penalties += added; // not `+= await`: the three loops would overwrite each other's count
    await p.waitForTimeout(50 + Math.random() * 500);
  }
}));
await host.waitForTimeout(6000); const before = sent; await host.waitForTimeout(3000);
const nights = await Promise.all(phones.map(async (p) => (await saved(p)).night));
const views = nights.map((n) => JSON.stringify([n.rounds.map((r) => r.id).sort(), n.turn, n.pending, n.players.map((x) => !!x.out), n.wild || null]));
const kept = nights[0].rounds.filter((r) => r.note === "Penalty").length, errors = phones.flatMap((p) => p.errors);
const ok = new Set(views).size === 1 && kept === penalties && sent === before && !errors.length;
console.log({ ok, actions, same: new Set(views).size === 1, penalties, kept, messages: sent, quiet: sent === before, errors });
if (new Set(views).size > 1) views.forEach((v) => console.log("…" + v.slice(-240)));
process.exit(ok ? 0 : 1);
