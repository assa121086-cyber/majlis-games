const CACHE = 'majlis-games-v11';
const ASSETS = ["./", "index.html", "styles.css", "app.js", "data.js", "config.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png", "icons/favicon.png", "images/category-fallback.svg", "categories/animals.jpg", "categories/arabic-lang.jpg", "categories/cars.jpg", "categories/dishes.jpg", "categories/europe-clubs.jpg", "categories/flags.jpg", "categories/football-stars.jpg", "categories/gaming.jpg", "categories/general-culture.jpg", "categories/geography.jpg", "categories/history.jpg", "categories/inventions.jpg", "categories/islamic.jpg", "categories/kids-cartoons.jpg", "categories/movies-series.jpg", "categories/poetry.jpg", "categories/proverbs.jpg", "categories/roshn-league.jpg", "categories/saudi-cities.jpg", "categories/saudi-nt.jpg", "categories/science.jpg", "categories/sports-logos.jpg", "categories/tech.jpg", "categories/world-cup.jpg"];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  e.respondWith(fetch(e.request).then(res => {
    const copy = res.clone();
    caches.open(CACHE).then(c => c.put(e.request, copy));
    return res;
  }).catch(() => caches.match(e.request)));
});
