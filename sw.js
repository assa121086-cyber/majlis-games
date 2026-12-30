const CACHE = 'majlis-games-v70';
// الأساسيات فقط عند التثبيت — صور التصنيفات (أكثر من 1MB) تُخزّن عند أول عرض،
// لا تُحمّل كلها عند أول فتح فتثقل البداية على الجوال.
const ASSETS = ["./", "index.html", "styles.css?v=70", "app.js?v=70", "data.js?v=70", "config.js?v=70",
  "manifest.webmanifest?v=70", "icons/icon-192.png?v=70", "icons/icon-512.png?v=70",
  "icons/apple-touch-icon.png?v=70", "icons/favicon.png?v=70", "images/category-fallback.svg",
  "avatars/panda.webp?v=70", "avatars/dino.webp?v=70", "avatars/cat.webp?v=70", "avatars/owl.webp?v=70", "avatars/fox.webp?v=70", "avatars/robot.webp?v=70", "avatars/star.webp?v=70", "avatars/octopus.webp?v=70", "avatars/boy-blue.webp?v=70", "avatars/boy-yellow.webp?v=70", "avatars/grandpa.webp?v=70", "avatars/grandma.webp?v=70", "avatars/gamer.webp?v=70", "avatars/girl-braids.webp?v=70", "avatars/woman-glasses.webp?v=70", "avatars/girl-gamer.webp?v=70",
  "icons/tab-lobby.webp?v=70", "icons/tab-games.webp?v=70", "icons/tab-standings.webp?v=70", "icons/tab-reactions.webp?v=70", "icons/tab-more.webp?v=70",
  "games/majority.webp?v=70", "games/out.webp?v=70", "games/photo.webp?v=70", "games/draw.webp?v=70", "games/who.webp?v=70", "games/truthlie.webp?v=70", "games/five.webp?v=70", "games/closest.webp?v=70", "games/forbidden.webp?v=70", "games/auction.webp?v=70", "games/emoji.webp?v=70", "games/letters.webp?v=70", "games/lettertrap.webp?v=70", "games/spotlie.webp?v=70", "games/hotpotato.webp?v=70", "games/hivemind.webp?v=70", "games/board.webp?v=70",
  "icons/cat-all.webp?v=70", "icons/cat-words.webp?v=70", "icons/cat-draw.webp?v=70", "icons/cat-questions.webp?v=70", "icons/cat-deception.webp?v=70", "icons/cat-speed.webp?v=70", "icons/cat-majlis.webp?v=70"];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
// سباق مهلة: شبكة سريعة = نسخة جديدة فورًا، شبكة بطيئة = كاش فوري والتحديث بالخلفية.
// قبلها كان كل فتح ينتظر الشبكة كاملة حتى مع وجود كاش.
function raceFetch(request, timeoutMs) {
  return caches.open(CACHE).then(cache => cache.match(request).then(cached => {
    const network = fetch(request).then(res => {
      if (res && res.ok) cache.put(request, res.clone());
      return res;
    });
    if (!cached) return network;
    return Promise.race([
      network.catch(() => cached),
      new Promise(resolve => setTimeout(() => resolve(cached), timeoutMs)),
    ]);
  }));
}
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  const url = new URL(e.request.url);
  if (url.pathname.startsWith('/auth/callback')) return; // لا كاش لروابط التأكيد
  const isImage = /\.(jpg|png|svg|ico|webp)$/i.test(url.pathname);
  if (isImage) { // صور: كاش أولًا، والشبكة تحدّث بالخلفية
    e.respondWith(caches.open(CACHE).then(cache => cache.match(e.request).then(cached => {
      const network = fetch(e.request).then(res => {
        if (res && res.ok) cache.put(e.request, res.clone());
        return res;
      }).catch(() => cached);
      // fallback فوري: صورة تصنيف مفقودة/شبكة مقطوعة لا تترك فراغًا مكسورًا
      return cached || network.then(r => (r && r.ok) ? r : caches.match('images/category-fallback.svg')).catch(() => caches.match('images/category-fallback.svg'));
    })));
    return;
  }
  // الأساسية (index/app/config/data/styles): Network-First بمهلة سباق —
  // شبكة سريعة تجلب الجديد، وبطيئة لا تحبس الفتح فيُعرض الكاش ويُحدّث بالخلفية.
  e.respondWith(raceFetch(e.request, e.request.mode === 'navigate' ? 2500 : 700)
    .catch(() => caches.match(e.request).then(r => r ||
      (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
