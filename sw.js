const CACHE = 'majlis-games-v58';
// الأساسيات فقط عند التثبيت — صور التصنيفات (أكثر من 1MB) تُخزّن عند أول عرض،
// لا تُحمّل كلها عند أول فتح فتثقل البداية على الجوال.
const ASSETS = ["./", "index.html", "styles.css?v=58", "app.js?v=58", "data.js?v=58", "config.js?v=58",
  "manifest.webmanifest?v=58", "icons/icon-192.png?v=58", "icons/icon-512.png?v=58",
  "icons/apple-touch-icon.png?v=58", "icons/favicon.png?v=58", "images/category-fallback.svg",
  "avatars/panda.webp?v=58", "avatars/dino.webp?v=58", "avatars/cat.webp?v=58", "avatars/owl.webp?v=58", "avatars/fox.webp?v=58", "avatars/robot.webp?v=58", "avatars/star.webp?v=58", "avatars/octopus.webp?v=58", "avatars/boy-blue.webp?v=58", "avatars/boy-yellow.webp?v=58", "avatars/grandpa.webp?v=58", "avatars/grandma.webp?v=58", "avatars/gamer.webp?v=58", "avatars/girl-braids.webp?v=58", "avatars/woman-glasses.webp?v=58", "avatars/girl-gamer.webp?v=58",
  "icons/tab-lobby.webp?v=58", "icons/tab-games.webp?v=58", "icons/tab-standings.webp?v=58", "icons/tab-reactions.webp?v=58", "icons/tab-more.webp?v=58",
  "games/majority.webp?v=58", "games/out.webp?v=58", "games/photo.webp?v=58", "games/draw.webp?v=58", "games/who.webp?v=58", "games/truthlie.webp?v=58", "games/five.webp?v=58", "games/closest.webp?v=58", "games/forbidden.webp?v=58", "games/auction.webp?v=58", "games/emoji.webp?v=58", "games/letters.webp?v=58", "games/lettertrap.webp?v=58", "games/spotlie.webp?v=58", "games/hotpotato.webp?v=58", "games/hivemind.webp?v=58", "games/board.webp?v=58",
  "icons/cat-all.webp?v=58", "icons/cat-words.webp?v=58", "icons/cat-draw.webp?v=58", "icons/cat-questions.webp?v=58", "icons/cat-deception.webp?v=58", "icons/cat-speed.webp?v=58", "icons/cat-majlis.webp?v=58"];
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
