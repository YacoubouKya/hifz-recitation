// Service worker : garde l'application et le texte du Coran en cache pour un
// usage hors connexion. Le modele de reconnaissance est mis en cache
// separement par transformers.js.
const CACHE = "hifz-v4";
const SHELL = [
  "./",
  "index.html",
  "css/style.css",
  "js/app.js",
  "js/matcher.js",
  "js/audio.js",
  "js/asr.js",
  "js/asr-worker.js",
  "js/feedback.js",
  "js/storage.js",
  "js/quran.js",
  "data/quran-hafs.json",
  "fonts/ScheherazadeNew-Regular.woff2",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      // On ne supprime que les anciennes versions de l'application, jamais le
      // cache du modele ("transformers-cache"), sinon il serait retelecharge.
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("hifz-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Reseau d'abord (en revalidant le cache HTTP) pour avoir la derniere
// version, cache si hors connexion.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: "no-cache" })
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request)),
  );
});
