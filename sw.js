// Pour Decisions service worker.
// The page is network-first: online, you always get the latest version from the site;
// offline (or on a slow connection), the last saved copy opens instead.
// Bump VERSION with every change to the app, together with #appVersion in the footer of index.html.
const VERSION = "v22";
const CATALOG_REV = 7; // matches CATALOG_REV in index.html
const SHELL = `pd-shell-${VERSION}`;
const FONTS = "pd-fonts";
// "pd-voice" holds spoken ElevenLabs lines; the page manages it and it survives updates
const SHELL_FILES = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png",
  "./widget/pour-app-bridge.mjs",
  "./widget/pour-night.mjs",
];
const NETWORK_TIMEOUT_MS = 3500;
// complete game lists for the Games tab; saved in the background after install
const CATALOG_FILES = ["./catalog/atari.json", "./catalog/dreamcast.json", "./catalog/gb.json", "./catalog/gba.json", "./catalog/gbc.json", "./catalog/gc.json", "./catalog/genesis.json", "./catalog/n64.json", "./catalog/nds.json", "./catalog/nes.json", "./catalog/ps1.json", "./catalog/ps2.json", "./catalog/pc.json", "./catalog/ps3.json", "./catalog/ps4.json", "./catalog/ps5.json", "./catalog/snes.json", "./catalog/switch.json", "./catalog/switch2.json", "./catalog/wii.json", "./catalog/wiiu.json", "./catalog/x360.json", "./catalog/xbox.json", "./catalog/xone.json", "./catalog/xsx.json"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== FONTS && k !== "pd-voice").map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
      .then(() => { cacheThemeFonts(); cacheCatalog(); }) // in the background; don't hold up activation
  );
});

async function cacheCatalog() {
  const cache = await caches.open(SHELL);
  for (const file of CATALOG_FILES) {
    const f = `${file}?v=${CATALOG_REV}`;
    if (await cache.match(f)) continue;
    // cache: "reload" skips the browser's HTTP cache so a just-updated list isn't saved stale
    try { const r = await fetch(f, { cache: "reload" }); if (r.ok) await cache.put(f, r); } catch { /* offline; saved when opened later */ }
  }
}

// Save every theme's fonts (latin subset) so all themes look right offline,
// not just the ones already opened. The font list is read from the page itself.
async function cacheThemeFonts() {
  try {
    const cache = await caches.open(FONTS);
    const page = await (await caches.open(SHELL)).match("./index.html");
    if (!page) return;
    const href = ((await page.text()).match(/href="(https:\/\/fonts\.googleapis\.com\/css2[^"]+)"/) || [])[1];
    if (!href) return;
    const cssUrl = href.replace(/&amp;/g, "&");
    const res = await fetch(cssUrl);
    if (!res.ok) return;
    await cache.put(cssUrl, res.clone());
    const css = await res.text();
    const files = [...css.matchAll(/\/\* latin \*\/[^}]*?url\((https:[^)]+)\)/g)].map((m) => m[1]);
    for (const f of files) {
      if (!(await cache.match(f))) {
        try { const r = await fetch(f, { mode: "cors" }); if (r.ok) await cache.put(f, r); } catch { /* try again next time */ }
      }
    }
  } catch { /* offline right now; fonts still get saved as they're used */ }
}

// Network first, falling back to the cache. A slow network falls back after a timeout,
// while the fetch keeps going in the background and refreshes the cache for next time.
function networkFirst(request, cacheKey) {
  return caches.open(SHELL).then((cache) => {
    const fromNetwork = fetch(request, { cache: "no-cache" }).then((res) => {
      if (res.ok) cache.put(cacheKey || request, res.clone());
      return res;
    });
    const fallback = () => cache.match(cacheKey || request).then((hit) => hit || fromNetwork);
    const timer = new Promise((resolve) => setTimeout(resolve, NETWORK_TIMEOUT_MS)).then(() => cache.match(cacheKey || request));
    return Promise.race([fromNetwork.catch(fallback), timer.then((hit) => hit || fromNetwork)]).catch(fallback);
  });
}

// Serve from cache right away and refresh it in the background.
function staleWhileRevalidate(request, cacheName) {
  return caches.open(cacheName).then((cache) =>
    cache.match(request).then((hit) => {
      const update = fetch(request).then((res) => {
        if (res.ok || res.type === "opaque") cache.put(request, res.clone());
        return res;
      }).catch(() => hit);
      return hit || update;
    })
  );
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    event.respondWith(staleWhileRevalidate(req, FONTS));
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes("/api/")) return; // server answers are never saved

  const scopePath = new URL(self.registration.scope).pathname;
  const isPage = req.mode === "navigate" || url.pathname === scopePath || url.pathname.endsWith("/index.html");
  if (isPage) {
    event.respondWith(networkFirst(req, "./index.html"));
  } else {
    event.respondWith(staleWhileRevalidate(req, SHELL));
  }
});
