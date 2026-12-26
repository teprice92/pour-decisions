// Shared by the test files: a static server for the app, a browser, and ready-made nights.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { chromium } from "playwright";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".webp": "image/webp", ".png": "image/png", ".webmanifest": "application/manifest+json" };
export async function serve(extra = {}) {
  const server = http.createServer(async (req, res) => {
    const p = decodeURIComponent(req.url.split("?")[0]);
    try {
      const file = extra[p] || path.join(ROOT, path.normalize(p === "/" ? "/index.html" : p));
      const body = await readFile(file);
      res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-cache" }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://localhost:${server.address().port}/`, close: () => { server.closeAllConnections(); server.close(); } };
}
// PD_CHROME points at a Chromium to use instead of the one Playwright downloads
export const launch = () => chromium.launch(process.env.PD_CHROME ? { executablePath: process.env.PD_CHROME } : {});

const GAMES = ["Halo 3", "Tekken 3", "Mario Kart 64", "GoldenEye 007", "Wii Sports"];
export function night(over = {}) {
  const players = [["a", "Ann"], ["b", "Bo"], ["c", "Cy"]].map(([id, name]) => ({ id, name, games: GAMES.map((g, i) => ({ id: `${id}g${i}`, title: `${g} ${name}` })) }));
  return { id: "night1", created: Date.now() - 6e6, started: Date.now() - 6e6, sample: false, perPlayer: 5, pool: "all", turn: 0, players, rounds: [], rolls: [], pending: null, ...over };
}
export const state = (n, over = {}) => ({ skin: "xbox", tab: "spin", sound: false, defaultShots: 1, winnerHalf: false, wildSlices: 0, betStake: 0.5, waterEvery: 0, streakBonus: 0.5, prevOn: false, confetti: false, night: n, archive: [], ...over });
export const game = (id, gid, title, winner, drinks) => ({ id, ts: Date.now() - 5e6, gameId: gid, title, by: "a", spunBy: "a", winner, drinks, skin: "xbox" });

// opens the app with a saved state; page.errors collects anything it throws
// setup(context) runs before the page loads, for example to stand in for a server
export async function open(browser, url, saved, { local = {}, setup, ...ctx } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", reducedMotion: "reduce", ...ctx });
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  if (setup) await setup(context);
  const page = await context.newPage(); page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  await page.addInitScript(([s, l]) => {
    if (location.protocol === "about:") return;
    if (s && !localStorage.getItem("pourDecisions.v1")) localStorage.setItem("pourDecisions.v1", s);
    Object.entries(l).forEach(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, v); });
  }, [saved ? JSON.stringify(saved) : "", local]);
  await page.goto(url);
  await page.waitForSelector("#view-setup:not([hidden]), #view-spin:not([hidden]), #view-scores:not([hidden]), #view-stats:not([hidden]), #view-games:not([hidden]), #view-history:not([hidden])");
  return page;
}
export const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("pourDecisions.v1")));
export async function until(fn, what, ms = 12000) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { last = await fn(); if (last) return last; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error("Timed out waiting for: " + what);
}
export const winner = (page, id) => page.click(`label:has(input[name=winner][value=${id}])`);
export const closePour = (page) => page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
export const shots = (s) => { const t = {}; s.night.rounds.forEach((r) => r.drinks.forEach((d) => (t[d.pid] = (t[d.pid] || 0) + d.amt))); return t; };
